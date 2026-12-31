"""Financial controls & validation framework.

Implements:
  C1  Duplicate invoice control
  C2  Payment authorization control
  C3  Invoice <= PO amount
  C4  Payment <= invoice outstanding
  C5  Inventory reconciliation (movements -> snapshot)
  C6  Late / timing-difference payment
  C7  Bank counterparty != vendor (wrong mapping)
  C8  Duplicate bank transaction
"""

from __future__ import annotations

import difflib
from bisect import bisect_right

import config as C
import pandas as pd

AUTH_THRESHOLD = 5_000_000  # INR


def load_frames():
    raw = C.RAW_DIR
    return {
        k: pd.read_csv(raw / f"{k}.csv")
        for k in [
            "vendor_invoices",
            "payments",
            "bank_transactions",
            "purchase_orders",
            "inventory",
            "inventory_movements",
            "vendors",
            "warehouses",
            "customer_invoices",
            "fx_rates",
        ]
    }


def _violation(rule_id, entity_type, entity_id, severity, description):
    return {
        "rule_id": rule_id,
        "entity_type": entity_type,
        "entity_id": str(entity_id),
        "severity": severity,
        "description": description,
    }


def run_controls(frames):
    vi = frames["vendor_invoices"]
    pay = frames["payments"]
    bank = frames["bank_transactions"]
    po = frames["purchase_orders"]
    inv = frames["inventory"]
    mov = frames["inventory_movements"]
    vmap = {r["vendor_id"]: r for r in frames["vendors"].to_dict("records")}
    vio = []

    # C1 duplicate invoice (vendor + amount + near date)
    vi2 = vi.copy()
    vi2["d"] = pd.to_datetime(vi2["invoice_date"]).dt.date.astype(str)
    dup_mask = vi2.duplicated(subset=["vendor_id", "total_amount"], keep=False)
    for _, r in vi2[dup_mask].iterrows():
        vio.append(
            _violation(
                "C1",
                "vendor_invoice",
                r["invoice_id"],
                "HIGH",
                "Duplicate invoice (same vendor + amount).",
            )
        )

    # C2 payment authorization
    over = pay[(pay["amount"] > AUTH_THRESHOLD) & (pay["approval_status"] != "Approved")]
    for _, r in over.iterrows():
        vio.append(
            _violation(
                "C2",
                "payment",
                r["payment_id"],
                "HIGH",
                f"Payment {r['amount']} exceeds auth threshold without approval.",
            )
        )

    # C3 invoice <= PO amount (last matching PO wins, as in the original map)
    po_totals = po.drop_duplicates("po_id", keep="last").set_index("po_id")["total_amount"]
    po_amount = vi["po_id"].map(po_totals)
    po_cents = (po_amount.fillna(0).astype(float) * 100).round().astype("int64")
    invoice_cents = (vi["total_amount"].astype(float) * 100).round().astype("int64")
    over_po = po_amount.notna() & (invoice_cents * 1000 > po_cents * 1001)
    for invoice_id in vi.loc[over_po, "invoice_id"]:
        vio.append(
            _violation(
                "C3",
                "vendor_invoice",
                invoice_id,
                "MEDIUM",
                "Invoice total exceeds linked PO amount.",
            )
        )

    # C4 payment <= invoice outstanding
    invoices = vi.drop_duplicates("invoice_id", keep="last").set_index("invoice_id")
    invoice_amount = pay["invoice_id"].map(invoices["total_amount"])
    invoice_cents = (invoice_amount.fillna(0).astype(float) * 100).round().astype("int64")
    payment_cents = (pay["amount"].astype(float) * 100).round().astype("int64")
    over_invoice = invoice_amount.notna() & (payment_cents * 1000 > invoice_cents * 1001)
    for payment_id in pay.loc[over_invoice, "payment_id"]:
        vio.append(
            _violation("C4", "payment", payment_id, "MEDIUM", "Payment exceeds invoice total.")
        )

    # C5 inventory reconciliation (net movements up to snapshot date)
    cum = _build_inventory_cumsum(mov)
    snapshots = inv[
        ["warehouse_id", "product_id", "snapshot_date", "inventory_id", "quantity"]
    ].copy()
    snapshots["snapshot_date"] = pd.to_datetime(snapshots["snapshot_date"]).dt.date
    # Lookup is logarithmic; only check snapshot rows, without Series allocation.
    for wh, prod, day, inventory_id, quantity in snapshots.itertuples(index=False, name=None):
        net = _lookup(cum, wh, prod, day)
        if net is not None and abs(net - int(quantity)) > max(1, 0.01 * abs(net)):
            vio.append(
                _violation(
                    "C5",
                    "inventory",
                    inventory_id,
                    "HIGH",
                    f"Snapshot qty {int(quantity)} != computed {net}.",
                )
            )

    # C6 timing difference (payment far past terms)
    vi_date = {r["invoice_id"]: r for r in vi.to_dict("records")}
    linked = pay.loc[pay["invoice_id"].isin(invoices.index)]
    vendor_ids = linked["invoice_id"].map(invoices["vendor_id"])
    terms_lookup = (
        frames["vendors"]
        .drop_duplicates("vendor_id", keep="last")
        .set_index("vendor_id")["payment_terms_days"]
    )
    terms = vendor_ids.map(terms_lookup).where(vendor_ids.isin(terms_lookup.index), 30).astype(int)
    payment_dates = pd.to_datetime(linked["payment_date"], format="mixed").dt.normalize()
    invoice_dates = pd.to_datetime(
        linked["invoice_id"].map(invoices["invoice_date"]), format="mixed"
    ).dt.normalize()
    days = (payment_dates - invoice_dates).dt.days
    late = days > terms + C.LATE_PAYMENT_DAYS
    for payment_id, elapsed, term in zip(
        linked.loc[late, "payment_id"], days[late], terms[late], strict=True
    ):
        vio.append(
            _violation(
                "C6",
                "payment",
                payment_id,
                "MEDIUM",
                f"Payment {int(elapsed)}d after invoice (terms {term}).",
            )
        )

    # C7 wrong vendor mapping (bank counterparty != vendor)
    pref_map = {r["bank_reference"]: r["invoice_id"] for r in pay.to_dict("records")}
    for _, r in bank[bank["transaction_type"].isin(["Debit", "Transfer"])].iterrows():
        pref = r["reference"]
        inv_id = pref_map.get(pref)
        if inv_id is None:
            continue
        invr = vi_date.get(inv_id)
        if invr is None:
            continue
        v = vmap.get(invr["vendor_id"])
        if v:
            cp = str(r.get("counterparty", ""))
            ratio = difflib.SequenceMatcher(None, v["vendor_name"].lower(), cp.lower()).ratio()
            if ratio < 0.6:
                vio.append(
                    _violation(
                        "C7",
                        "bank_transaction",
                        r["transaction_id"],
                        "MEDIUM",
                        f"Counterparty '{cp}' != vendor '{v['vendor_name']}'.",
                    )
                )

    # C8 duplicate bank transaction (reference + amount + type)
    bank2 = bank.copy()
    bank2["amt"] = bank2["amount"].astype(float)
    dupb = bank2.duplicated(subset=["reference", "amt", "transaction_type"], keep=False)
    for _, r in bank2[dupb].iterrows():
        vio.append(
            _violation(
                "C8",
                "bank_transaction",
                r["transaction_id"],
                "HIGH",
                "Duplicate bank transaction (reference + amount + type).",
            )
        )

    return pd.DataFrame(vio)


def _build_inventory_cumsum(mov):
    # Split movements into signed source and destination legs. Transfers
    # intentionally appear in both; unknown types contribute neither.
    base = mov[
        [
            "product_id",
            "movement_date",
            "quantity",
            "movement_type",
            "source_warehouse",
            "destination_warehouse",
        ]
    ].reset_index(drop=True)
    base["qty"] = base["quantity"].astype(int)
    base["ord"] = pd.to_datetime(base["movement_date"], format="mixed").dt.date.map(
        lambda day: day.toordinal()
    )
    source = base.loc[
        base["movement_type"].isin(["Sale", "Transfer", "Adjustment"]),
        ["source_warehouse", "product_id", "ord", "qty"],
    ].copy()
    source.loc[base.loc[source.index, "movement_type"].isin(["Sale", "Transfer"]), "qty"] *= -1
    destination = base.loc[
        base["movement_type"].isin(["Purchase", "Return", "Transfer"]),
        ["destination_warehouse", "product_id", "ord", "qty"],
    ]
    legs = pd.concat(
        [
            source.rename(columns={"source_warehouse": "wh"}),
            destination.rename(columns={"destination_warehouse": "wh"}),
        ],
        ignore_index=True,
    ).rename(columns={"product_id": "prod"})
    daily = legs.groupby(["wh", "prod", "ord"], sort=True)["qty"].sum().reset_index()
    daily["running"] = daily.groupby(["wh", "prod"], sort=False)["qty"].cumsum()
    return {
        key: [
            (int(day), int(qty))
            for day, qty in group[["ord", "running"]].itertuples(index=False, name=None)
        ]
        for key, group in daily.groupby(["wh", "prod"], sort=False)
    }


def _lookup(cum, wh, prod, d):
    series = cum.get((wh, prod))
    if not series:
        return None
    ordv = d.toordinal()
    idx = bisect_right(series, (ordv, float("inf")))
    if idx == 0:
        return 0
    return series[idx - 1][1]


def main():
    frames = load_frames()
    vio = run_controls(frames)
    out = C.PROCESSED_DIR / "controls_report.csv"
    vio.to_csv(out, index=False)
    print(f"Wrote {out}: {len(vio)} violations")
    if len(vio):
        print(vio["rule_id"].value_counts().to_string())


if __name__ == "__main__":
    main()
