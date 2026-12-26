"""Spend audit on real public payments (SA1-SA6).

Explainable duplicate-payment and spend-integrity rules run over the
public_payments table. Each hit becomes one row in audit_findings with an
estimated USD exposure and a plain-language reason. Thresholds live in
config.SPEND_AUDIT; they are review heuristics, not policy limits.

    python python/spend_audit.py
"""

from __future__ import annotations

import hashlib

import config as C
import numpy as np
import pandas as pd
from sqlalchemy import text

RULES = {
    "SA1": "Exact duplicate payment",
    "SA2": "Near-duplicate payment",
    "SA3": "Split payment",
    "SA4": "Vendor amount outlier",
    "SA5": "Unmatched reversal",
    "SA6": "Placeholder amount",
}

FINDING_COLUMNS = [
    "finding_key",
    "rule_id",
    "rule_name",
    "severity",
    "vendor_name",
    "vendor_key",
    "department_name",
    "contract_number",
    "exposure",
    "payment_count",
    "payment_ids",
    "first_date",
    "last_date",
    "reason",
    "recommended_action",
]


def _key(rule: str, ids) -> str:
    digest = hashlib.sha1("|".join(sorted(map(str, ids))).encode()).hexdigest()[:20]
    return f"{rule}-{digest}"


def _severity(exposure: float, high: float, medium: float) -> str:
    if exposure >= high:
        return "HIGH"
    if exposure >= medium:
        return "MEDIUM"
    return "LOW"


def _usd(x: float) -> str:
    return f"${x:,.2f}"


def _finding(rule, rows: pd.DataFrame, exposure, severity, reason, action, **extra) -> dict:
    first = rows.iloc[0]
    ids = rows["payment_id"].tolist()
    depts = rows["department_name"].dropna().unique()
    return {
        "finding_key": _key(rule, ids),
        "rule_id": rule,
        "rule_name": RULES[rule],
        "severity": severity,
        "vendor_name": first["vendor_name"],
        "vendor_key": first["vendor_key"],
        "department_name": extra.get("department_name", depts[0] if len(depts) else None),
        "contract_number": first["contract_number"],
        "exposure": round(float(exposure), 2),
        "payment_count": len(ids),
        "payment_ids": ids,
        "first_date": rows["check_date"].min(),
        "last_date": rows["check_date"].max(),
        "reason": reason,
        "recommended_action": action,
    }


def _prep(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    out["check_date"] = pd.to_datetime(out["check_date"])
    out["amount"] = out["amount"].astype(float)
    # Missing voucher numbers are treated as distinct documents.
    out["voucher"] = out["voucher_number"].fillna(out["payment_id"])
    out["contract"] = out["contract_number"].fillna("")
    return out


def _purchases(df: pd.DataFrame, cfg: dict) -> pd.DataFrame:
    """Payments subject to the purchase rules (SA1-SA4): everything except
    statutory pension/annuity fund contributions."""
    statutory = df["vendor_key"].str.contains(cfg["statutory_payee_pattern"], regex=True)
    return df[~statutory]


def exact_duplicates(df: pd.DataFrame, cfg: dict) -> list[dict]:
    """SA1: same vendor, contract, amount and date on 2+ distinct vouchers."""
    pos = df[df["amount"] >= cfg["duplicate_min_amount"]]
    keys = ["vendor_key", "contract", "amount", "check_date"]
    n = pos.groupby(keys)["voucher"].transform("nunique")
    out = []
    for _, g in pos[n >= 2].groupby(keys, sort=False):
        g = g.drop_duplicates("voucher")
        amount, k = g["amount"].iloc[0], len(g)
        exposure = (k - 1) * amount
        out.append(
            _finding(
                "SA1",
                g,
                exposure,
                _severity(exposure, 50_000, 5_000),
                f"{k} distinct vouchers paid {_usd(amount)} each to the same vendor on the same "
                f"contract on {g['check_date'].iloc[0]:%d %b %Y}.",
                "Confirm each voucher maps to a separate invoice or installment; "
                "request recovery of any duplicate.",
            )
        )
    return out


def near_duplicates(df: pd.DataFrame, cfg: dict) -> list[dict]:
    """SA2: same vendor, contract and amount on different dates within the window."""
    window = cfg["near_duplicate_window_days"]
    pos = df[df["amount"] >= cfg["duplicate_min_amount"]]
    keys = ["vendor_key", "contract", "amount"]
    days = pos[[*keys, "check_date"]].drop_duplicates().sort_values([*keys, "check_date"])
    same = (days[keys] == days[keys].shift()).all(axis=1)
    gap = days["check_date"].diff().dt.days
    days["cluster"] = (~same | (gap > window)).cumsum()
    sizes = days.groupby("cluster")["check_date"].transform("size")
    days = days[sizes >= 2]
    if days.empty:
        return []
    merged = pos.merge(days, on=[*keys, "check_date"])
    out = []
    for _, g in merged.groupby("cluster", sort=False):
        # Dedupe per voucher *and* date: voucher numbers repeat in this data, and
        # the same voucher paid on two dates is itself a re-payment.
        g = g.sort_values("check_date").drop_duplicates(["voucher", "check_date"])
        amount = g["amount"].iloc[0]
        n_dates = g["check_date"].nunique()
        exposure = (n_dates - 1) * amount
        span = (g["check_date"].max() - g["check_date"].min()).days
        repeated = sorted(g.loc[g["voucher"].duplicated(), "voucher"].unique())
        repeat_note = (
            f" Voucher {', '.join(repeated[:3])} was paid more than once." if repeated else ""
        )
        out.append(
            _finding(
                "SA2",
                g,
                exposure,
                _severity(exposure, 100_000, 25_000),
                f"{_usd(amount)} paid to the same vendor on the same contract on {n_dates} "
                f"different dates within {span} days.{repeat_note}",
                "Check whether the later payment re-paid an invoice already settled.",
            )
        )
    return out


def split_payments(df: pd.DataFrame, cfg: dict) -> list[dict]:
    """SA3: several sub-threshold direct-voucher payments to one vendor on one
    day whose total reaches the review threshold.

    Only direct vouchers (non-contract purchases) are considered: contract
    payments are already governed by the contract and are routinely paid in
    same-day batches, so they are not split-purchase risk.
    """
    thr = cfg["split_threshold"]
    lo, hi = cfg["split_min_payments"], cfg["split_max_payments"]
    small = df[(df["amount"] > 0) & (df["amount"] < thr) & (df["contract"] == "DV")]
    keys = ["vendor_key", "check_date"]
    agg = small.groupby(keys)["amount"].agg(["size", "sum", "nunique"])
    # nunique > 1: identical repeated amounts are SA1 material, not a split.
    hits = agg[agg["size"].between(lo, hi) & (agg["sum"] >= thr) & (agg["nunique"] > 1)]
    if hits.empty:
        return []
    merged = small.merge(hits.reset_index()[keys], on=keys)
    out = []
    for (_, day), g in merged.groupby(keys, sort=False):
        total = g["amount"].sum()
        out.append(
            _finding(
                "SA3",
                g,
                total,
                "MEDIUM" if total >= 25_000 else "LOW",
                f"{len(g)} direct-voucher payments each under {_usd(thr)} to the same vendor on "
                f"{day:%d %b %Y}, totalling {_usd(total)}.",
                "Review whether one purchase was split to stay under the review threshold.",
            )
        )
    return out


def vendor_outliers(df: pd.DataFrame, cfg: dict) -> list[dict]:
    """SA4: payment far above the vendor's own baseline.

    Payment amounts are roughly log-normal, so the robust z-score (median and
    MAD) is computed on log(amount); a raw-dollar z-score flags the ordinary
    large invoices of every vendor with a wide price range. A minimum ratio to
    the vendor median keeps the finding material.
    """
    pos = df[df["amount"] > 0].copy()
    pos["log_amount"] = np.log(pos["amount"])
    grp = pos.groupby("vendor_key")["log_amount"]
    pos["n"] = grp.transform("size")
    pos["log_median"] = grp.transform("median")
    pos["mad"] = (
        (pos["log_amount"] - pos["log_median"]).abs().groupby(pos["vendor_key"]).transform("median")
    )
    pos = pos[(pos["n"] >= cfg["outlier_min_payments"]) & (pos["mad"] > 0)]
    pos["z"] = (pos["log_amount"] - pos["log_median"]) / (1.4826 * pos["mad"])
    pos["median"] = np.exp(pos["log_median"])
    hits = pos[
        (pos["z"] >= cfg["outlier_sigma"])
        & (pos["amount"] >= cfg["outlier_min_ratio"] * pos["median"])
        & (pos["amount"] >= cfg["outlier_min_amount"])
    ]
    out = []
    for _, row in hits.iterrows():
        g = row.to_frame().T
        out.append(
            _finding(
                "SA4",
                g,
                row["amount"],
                "HIGH" if row["amount"] >= 1_000_000 else "MEDIUM",
                f"{_usd(row['amount'])} is {row['amount'] / row['median']:.0f}x this vendor's "
                f"median payment of {_usd(row['median'])} ({row['z']:.1f} robust sigma on log "
                f"scale, {int(row['n'])} payments).",
                "Verify the supporting invoice, contract value and approval for this payment.",
            )
        )
    return out


def unmatched_reversals(df: pd.DataFrame, cfg: dict) -> list[dict]:
    """SA5: negative payment with no matching original payment beforehand."""
    neg = df[df["amount"] < 0].copy()
    if neg.empty:
        return []
    neg["abs_amount"] = -neg["amount"]
    pos = df[df["amount"] > 0][["vendor_key", "amount", "check_date"]]
    pos = pos.rename(columns={"amount": "abs_amount", "check_date": "orig_date"})
    # Only the latest earlier payment matters. A plain merge would pair every
    # reversal with every payment, which a repetitive file turns into millions of rows.
    m = pd.merge_asof(
        neg.sort_values("check_date"),
        pos.sort_values("orig_date"),
        left_on="check_date",
        right_on="orig_date",
        by=["vendor_key", "abs_amount"],
        tolerance=pd.Timedelta(days=cfg["reversal_lookback_days"]),
    )
    unmatched = set(m.loc[m["orig_date"].isna(), "payment_id"])
    out = []
    for _, row in neg[neg["payment_id"].isin(unmatched)].iterrows():
        g = row.to_frame().T
        out.append(
            _finding(
                "SA5",
                g,
                row["abs_amount"],
                "MEDIUM" if row["abs_amount"] >= 10_000 else "LOW",
                f"Reversal of {_usd(row['abs_amount'])} has no original payment of the same amount "
                f"to this vendor in the prior {cfg['reversal_lookback_days']} days.",
                "Trace the reversal to its source document; it may offset a payment from an "
                "earlier period or indicate a mis-keyed credit.",
            )
        )
    return out


def placeholder_amounts(df: pd.DataFrame, cfg: dict) -> list[dict]:
    """SA6: sentinel values such as 99,999,999 that distort totals."""
    hits = df[df["amount"] >= cfg["placeholder_amount"]]
    return [
        _finding(
            "SA6",
            row.to_frame().T,
            row["amount"],
            "HIGH",
            f"Amount {_usd(row['amount'])} matches a placeholder pattern and inflates reported "
            "spend.",
            "Confirm the true amount with the source system and exclude it from reporting until "
            "corrected.",
        )
        for _, row in hits.iterrows()
    ]


def audit(df: pd.DataFrame, cfg: dict | None = None) -> pd.DataFrame:
    cfg = {**C.SPEND_AUDIT, **(cfg or {})}
    data = _prep(df)
    purchases = _purchases(data, cfg)
    findings = []
    for rule in (exact_duplicates, near_duplicates, split_payments, vendor_outliers):
        findings.extend(rule(purchases, cfg))
    # Data-integrity rules apply to every payment.
    for rule in (unmatched_reversals, placeholder_amounts):
        findings.extend(rule(data, cfg))
    out = pd.DataFrame(findings, columns=FINDING_COLUMNS)
    if out.empty:
        return out
    for col in ("first_date", "last_date"):
        out[col] = pd.to_datetime(out[col]).dt.date
    out["department_name"] = out["department_name"].replace({np.nan: None})
    return out.drop_duplicates("finding_key").reset_index(drop=True)


def insert(conn, table: str, df: pd.DataFrame) -> None:
    """Add every row of df to a table whose columns have the same names."""
    if df.empty:
        return
    conn.execute(
        text(
            f"INSERT INTO {table} ({', '.join(df.columns)}) "
            f"VALUES ({', '.join(':' + c for c in df.columns)})"
        ),
        df.astype(object).where(df.notna(), None).to_dict("records"),
    )


def persist(findings: pd.DataFrame) -> int:
    """Replace the pipeline's findings. Cases keep their own copy of the context,
    so a re-run never loses workflow state."""
    from db import get_engine

    with get_engine().begin() as conn:
        conn.execute(text("DELETE FROM audit_findings WHERE workspace_id = current_workspace()"))
        insert(conn, "audit_findings", findings)
    return len(findings)


def main() -> None:
    import migrate
    from db import get_engine

    migrate.run()
    df = pd.read_sql("SELECT * FROM public_payments", get_engine())
    findings = audit(df)
    n = persist(findings)
    print(f"Spend audit: {n:,} findings")
    if n:
        print(findings.groupby(["rule_id", "severity"]).size().to_string())


if __name__ == "__main__":
    main()
