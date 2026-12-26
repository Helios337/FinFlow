"""Reconciliation engine: Invoice -> Payment -> Bank.

Implements the strict status priority (mutually exclusive):
  DUPLICATE > CURRENCY_MISMATCH > AMOUNT_MISMATCH > MISSING_BANK_TRANSACTION
  > PARTIAL_PAYMENT > MATCHED   (and MISSING_PAYMENT when no payment exists)
With controls, BANK_UNDERPAID > WRONG_PAYEE > LATE_PAYMENT come just before MATCHED.

Reads from CSVs (or DataFrames) and writes reconciliation_results.
"""

from __future__ import annotations

import difflib
from collections import defaultdict
from itertools import pairwise

import config as C
import pandas as pd
from public_data import normalize_vendor


def load_frames():
    raw = C.RAW_DIR
    return {
        "invoices": pd.read_csv(raw / "vendor_invoices.csv"),
        "payments": pd.read_csv(raw / "payments.csv"),
        "bank": pd.read_csv(raw / "bank_transactions.csv"),
        "vendors": pd.read_csv(raw / "vendors.csv"),
    }


def _by(rows: list[dict], key: str) -> dict:
    groups = defaultdict(list)
    for row in rows:
        if pd.notna(row[key]):
            groups[row[key]].append(row)
    return groups


def _duplicates(invoices: pd.DataFrame) -> dict:
    """Invoice id -> id of an earlier invoice with the same vendor, amount and currency,
    dated at most DATE_WINDOW_DAYS before. A monthly fee is therefore no duplicate."""
    found = {}
    rows = invoices.assign(day=pd.to_datetime(invoices["invoice_date"])).sort_values(
        "day", kind="stable"
    )
    for _, same in rows.groupby(["vendor_id", "total_amount", "currency"], sort=False):
        pairs = list(zip(same["invoice_id"], same["day"], strict=True))
        for (first, day), (second, next_day) in pairwise(pairs):
            if (next_day - day).days <= C.DATE_WINDOW_DAYS:
                found[second] = first
    return found


def _tolerance(amount: float) -> float:
    return max(C.AMOUNT_TOLERANCE * abs(amount), 0.01)


def _same_party(vendor: str, counterparty: str) -> bool:
    """Banks shorten names and add words: "ACH ACME SUPPL" is still Acme Supplies."""
    a, b = normalize_vendor(vendor), normalize_vendor(counterparty)
    return a in b or b in a or difflib.SequenceMatcher(None, a, b).ratio() >= 0.6


def _last_day(df: pd.DataFrame, column: str) -> dict:
    """Invoice id -> latest day in the column. Empty when there is no such column."""
    if column not in df:
        return {}
    days = pd.to_datetime(df[column])
    return days.groupby(df["invoice_id"]).max().dropna().to_dict()


def reconcile(invoices, payments, bank, vendors=None, with_controls=False):
    """Give every invoice one status. An invoice may be paid in instalments, and one
    bank debit may cover several invoices.

    with_controls also looks for wrong payees, late payments and bank amounts that
    differ from the books. The pipeline leaves these to controls C6 to C8, which report
    them on the payment or bank entry."""
    duplicate_of = _duplicates(invoices)
    payment_rows = payments.to_dict("records")
    pay_by_inv = _by(payment_rows, "invoice_id")
    pay_by_ref = _by(payment_rows, "bank_reference")
    debits = bank[bank["transaction_type"].isin(["Debit", "Transfer"])]
    debit_by_ref = _by(debits.to_dict("records"), "reference")
    vendor_of = dict(zip(invoices["invoice_id"], invoices["vendor_id"], strict=True))
    due, paid_on = _last_day(invoices, "due_date"), _last_day(payments, "payment_date")
    names = (
        {} if vendors is None else dict(zip(vendors.vendor_id, vendors.vendor_name, strict=True))
    )

    def wrong_payee(vendor_id, refs) -> str:
        vname = names.get(vendor_id)
        for r in refs:
            # One debit for several vendors names none of them.
            if len({vendor_of.get(p["invoice_id"]) for p in pay_by_ref.get(r, [])}) > 1:
                continue
            for cp in (d["counterparty"] for d in debit_by_ref.get(r, [])):
                if vname and pd.notna(cp) and not _same_party(vname, str(cp)):
                    return f"Bank counterparty '{cp}' does not match vendor '{vname}'."
        return ""

    def check(inv) -> dict:
        iid, cur, inv_total = inv["invoice_id"], str(inv["currency"]), float(inv["total_amount"])
        if iid in duplicate_of:
            note = f"Same vendor and amount as invoice {duplicate_of[iid]}, dated at most {C.DATE_WINDOW_DAYS} days before."
            return _row(iid, None, None, "DUPLICATE", 1.0, None, False, note)
        pays = pay_by_inv.get(iid)
        if not pays:
            note = "Invoice has no linked payment record."
            return _row(iid, None, None, "MISSING_PAYMENT", 1.0, None, None, note)

        pid = ", ".join(str(p["payment_id"]) for p in pays)
        refs = list(dict.fromkeys(p["bank_reference"] for p in pays))
        ref = ", ".join(str(r) for r in refs if pd.notna(r)) or None
        paid = sum(float(p["amount"]) for p in pays)
        diff = round(paid - inv_total, 2)
        tol = _tolerance(inv_total)

        payee = wrong_payee(inv["vendor_id"], refs)
        days_late = (paid_on[iid] - due[iid]).days if iid in paid_on and iid in due else 0
        late = (
            f"Paid {days_late} day{'s' * (days_late > 1)} after the due date."
            if days_late > 0
            else ""
        )
        also = [n for n in (payee, late) if n] if with_controls else []

        def result(status, note, currency_match=True, amount_diff=diff):
            note = " ".join([note, *also]).strip()
            return _row(iid, pid, ref, status, 1.0, amount_diff, currency_match, note)

        if other := {str(p["currency"]) for p in pays} - {cur}:
            note = f"Invoice {cur} vs payment {', '.join(sorted(other))}."
            return result("CURRENCY_MISMATCH", note, currency_match=False)
        if paid > inv_total + tol:
            note = f"Overpayment: paid {diff:,.2f} more than the invoice total"
            note += f" in {len(pays)} payments." if len(pays) > 1 else "."
            return result("AMOUNT_MISMATCH", note)
        # Checked BEFORE the partial-payment check to honor the documented status
        # priority: MISSING_BANK_TRANSACTION > PARTIAL_PAYMENT.
        for r in refs:
            if r not in debit_by_ref:
                note = f"No bank debit has reference {r}." if pd.notna(r) else "No bank reference."
                return result("MISSING_BANK_TRANSACTION", note)
        if paid < inv_total - tol:
            return result("PARTIAL_PAYMENT", f"Paid {-diff:,.2f} less than the invoice total.")

        if not with_controls:
            return result("MATCHED", payee)
        for r in refs:
            rows = debit_by_ref[r]
            if {str(d["currency"]) for d in rows} == {cur}:
                # A reference may also pay other invoices, so compare its whole amount.
                booked = sum(float(p["amount"]) for p in pay_by_ref[r])
                left = sum(abs(float(d["amount"])) for d in rows)
                if abs(left - booked) > _tolerance(booked):
                    note = f"The bank paid out {left:,.2f} for reference {r}, not {booked:,.2f}"
                    note += f", in {len(rows)} debits." if len(rows) > 1 else "."
                    status = "AMOUNT_MISMATCH" if left > booked else "BANK_UNDERPAID"
                    return result(status, note, amount_diff=round(left - booked, 2))
        if payee:
            return result("WRONG_PAYEE", "")
        return result("LATE_PAYMENT" if days_late > C.LATE_PAYMENT_DAYS else "MATCHED", "")

    return pd.DataFrame([check(inv) for inv in invoices.to_dict("records")])


def _row(
    invoice_id, payment_id, bank_reference, status, confidence, amount_diff, currency_match, notes
):
    return {
        "invoice_id": invoice_id,
        "payment_id": payment_id,
        "bank_reference": bank_reference,
        "status": status,
        "confidence": confidence,
        "amount_diff": amount_diff,
        "currency_match": currency_match,
        "notes": notes,
    }


def main():
    frames = load_frames()
    res = reconcile(frames["invoices"], frames["payments"], frames["bank"], frames["vendors"])
    out = C.PROCESSED_DIR / "reconciliation_report.csv"
    res.to_csv(out, index=False)
    print(f"Wrote {out}: {len(res)} rows")
    print("\nStatus breakdown:")
    print(res["status"].value_counts().to_string())


if __name__ == "__main__":
    main()
