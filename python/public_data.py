"""Ingest real public payments: City of Chicago "Payments" open dataset.

Source: https://data.cityofchicago.org (Socrata dataset s4vu-giwb), all
vendor payments made by the City of Chicago, in USD. FinFlow loads the
calendar years in config.PUBLIC_YEARS.

    python python/public_data.py              # fetch (cached) + load
    python python/public_data.py --refresh    # re-download from the API
    python python/public_data.py --sample     # load the committed sample only
    python python/public_data.py --make-sample  # rebuild the committed sample

Downloads are cached as CSV in data/raw/public/ (git-ignored). The sample in
data/sample/ is committed so tests and CI never need the network.
"""

from __future__ import annotations

import argparse
import re
import time

import config as C
import httpx
import pandas as pd
from db import get_engine

PAGE_SIZE = 50_000
COLUMNS = [
    "payment_id",
    "voucher_number",
    "amount",
    "check_date",
    "department_name",
    "contract_number",
    "is_direct_voucher",
    "vendor_name",
    "vendor_key",
]

# Legal-form suffixes stripped when normalizing vendor names, so that
# "ACME, INC." and "ACME INC" resolve to the same vendor key.
_SUFFIXES = re.compile(
    r"\b(INCORPORATED|INC|LLC|L L C|LLP|LTD|LIMITED|CORPORATION|CORP|CO|COMPANY|PC|PLLC|NFP)\b"
)


def normalize_vendor(name: str) -> str:
    s = (name or "").upper().replace("&", " AND ")
    s = re.sub(r"[^A-Z0-9 ]+", " ", s)
    s = _SUFFIXES.sub(" ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s or (name or "").upper().strip()


def cache_path(year: int):
    return C.PUBLIC_DIR / f"chicago_payments_{year}.csv"


def fetch_year(year: int, client: httpx.Client) -> pd.DataFrame:
    """Page through one calendar year of payments (ordered by row id)."""
    frames, offset = [], 0
    while True:
        params = {
            "$select": ":id,voucher_number,amount,check_date,department_name,contract_number,vendor_name",
            "$where": f"check_date like '%/{year}'",
            "$order": ":id",
            "$limit": PAGE_SIZE,
            "$offset": offset,
        }
        for attempt in range(4):
            try:
                resp = client.get(C.CHICAGO_PAYMENTS_URL, params=params)
                resp.raise_for_status()
                break
            except httpx.HTTPError:
                if attempt == 3:
                    raise
                time.sleep(2**attempt)
        page = resp.json()
        if not page:
            break
        frames.append(pd.DataFrame(page))
        print(f"  {year}: fetched {offset + len(page):,} rows")
        if len(page) < PAGE_SIZE:
            break
        offset += PAGE_SIZE
    df = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    return df.rename(columns={":id": "payment_id"})


def fetch(years: list[int], refresh: bool = False) -> list:
    paths = []
    with httpx.Client(timeout=120) as client:
        for year in years:
            path = cache_path(year)
            if path.exists() and not refresh:
                print(f"  {year}: using cache {path.relative_to(C.BASE_DIR)}")
            else:
                fetch_year(year, client).to_csv(path, index=False)
            paths.append(path)
    return paths


def prepare(raw: pd.DataFrame) -> pd.DataFrame:
    """Clean raw Socrata rows into the public_payments shape."""
    df = raw.copy()
    df["amount"] = pd.to_numeric(df["amount"], errors="coerce")
    df["check_date"] = pd.to_datetime(df["check_date"], format="%m/%d/%Y", errors="coerce")
    df = df.dropna(subset=["payment_id", "amount", "check_date", "vendor_name"])
    df["vendor_name"] = df["vendor_name"].str.strip()
    df["vendor_key"] = df["vendor_name"].map(normalize_vendor)
    df["is_direct_voucher"] = df["contract_number"].eq("DV")
    df["check_date"] = df["check_date"].dt.date
    return df.drop_duplicates("payment_id")[COLUMNS].reset_index(drop=True)


def read_frames(sample: bool = False) -> pd.DataFrame:
    if sample:
        return prepare(pd.read_csv(C.PUBLIC_SAMPLE_CSV, dtype=str))
    paths = [cache_path(y) for y in C.PUBLIC_YEARS if cache_path(y).exists()]
    if not paths:
        raise SystemExit("No cached public data. Run without --sample to download it.")
    return prepare(pd.concat([pd.read_csv(p, dtype=str) for p in paths], ignore_index=True))


def load(df: pd.DataFrame) -> int:
    """Replace the pipeline's payments with df using COPY (fast for ~250K rows)."""
    # NaN must reach COPY as NULL, not as the string "nan".
    rows = df.astype(object).where(df.notna(), None)
    engine = get_engine()
    raw = engine.raw_connection()
    try:
        with raw.cursor() as cur:
            cur.execute("DELETE FROM public_payments WHERE workspace_id = current_workspace()")
            with cur.copy(f"COPY public_payments ({', '.join(COLUMNS)}) FROM STDIN") as copy:
                for row in rows.itertuples(index=False, name=None):
                    copy.write_row(row)
        raw.commit()
    finally:
        raw.close()
    return len(df)


def make_sample(per_rule: int = 12, n_background: int = 60, seed: int = 7) -> None:
    """Build the committed offline sample from the full download.

    Keeps complete payment histories (contract and direct-voucher payments) for
    a few vendors behind each audit rule's real findings, plus a random set of
    ordinary vendors as background, so every rule fires on genuine data offline.
    """
    import spend_audit

    df = read_frames()
    findings = spend_audit.audit(df)
    chosen: set[str] = set()
    for _, group in findings.groupby("rule_id"):
        vendors = group["vendor_key"].drop_duplicates()
        chosen |= set(vendors.sample(min(per_rule, len(vendors)), random_state=seed))
    counts = df.groupby("vendor_key").size()
    pool = counts[(counts >= 15) & (counts <= 400)].index.difference(sorted(chosen)).to_series()
    chosen |= set(pool.sample(min(n_background, len(pool)), random_state=seed))

    out = df[df["vendor_key"].isin(chosen)].drop(columns=["vendor_key", "is_direct_voucher"])
    out["check_date"] = pd.to_datetime(out["check_date"]).dt.strftime("%m/%d/%Y")
    out = out.sort_values(["vendor_name", "check_date", "payment_id"])
    C.PUBLIC_SAMPLE_CSV.parent.mkdir(parents=True, exist_ok=True)
    out.to_csv(C.PUBLIC_SAMPLE_CSV, index=False)
    print(f"Wrote {len(out):,} rows for {len(chosen)} vendors to {C.PUBLIC_SAMPLE_CSV}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--refresh", action="store_true", help="re-download even if cached")
    ap.add_argument("--sample", action="store_true", help="load the committed offline sample")
    ap.add_argument("--make-sample", action="store_true", help="rebuild the committed sample")
    args = ap.parse_args()

    if args.make_sample:
        make_sample()
        return
    import migrate

    migrate.run()
    if not args.sample:
        print("Fetching City of Chicago payments ...")
        fetch(C.PUBLIC_YEARS, refresh=args.refresh)
    df = read_frames(sample=args.sample)
    print(f"Loaded {load(df):,} public payments into public_payments")


if __name__ == "__main__":
    main()
