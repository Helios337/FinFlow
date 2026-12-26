"""Reconciliation recall on injected errors."""

import pandas as pd
from reconciliation import reconcile


def test_status_counts_present(recon):
    counts = recon["status"].value_counts().to_dict()
    assert counts.get("MATCHED", 0) > 1000
    assert counts.get("MISSING_PAYMENT", 0) > 0
    assert counts.get("DUPLICATE", 0) > 0


def test_missing_bank_detected(raw, recon):
    pay = raw["payments"]
    inj_ids = pay[pay["injected_error"] == "missing_bank"]["invoice_id"].tolist()
    assert inj_ids, "no injected missing-bank payments"
    inv_status = dict(zip(recon["invoice_id"], recon["status"], strict=True))
    assert all(inv_status.get(i) == "MISSING_BANK_TRANSACTION" for i in inj_ids)


def test_missing_bank_priority_beats_partial():
    """MISSING_BANK_TRANSACTION outranks PARTIAL_PAYMENT."""
    inv = pd.DataFrame(
        [
            {
                "invoice_id": "INV1",
                "vendor_id": "V1",
                "invoice_date": "2026-01-05",
                "total_amount": 1000.0,
                "currency": "INR",
            }
        ]
    )
    # partial payment whose bank reference does not exist
    pay = pd.DataFrame(
        [
            {
                "invoice_id": "INV1",
                "payment_id": "PAY1",
                "amount": 700.0,
                "currency": "INR",
                "bank_reference": "NOPE",
            }
        ]
    )
    bank = pd.DataFrame(
        [
            {
                "reference": "OTHER",
                "transaction_type": "Debit",
                "counterparty": "x",
                "amount": -1,
            }
        ]
    )
    vendors = pd.DataFrame([{"vendor_id": "V1", "vendor_name": "Vend"}])
    res = reconcile(inv, pay, bank, vendors)
    assert res.iloc[0]["status"] == "MISSING_BANK_TRANSACTION"


def test_duplicate_invoice_detected(raw, recon):
    inj = raw["vendor_invoices"]
    inj_ids = inj[inj["injected_error"] == "duplicate_invoice"]["invoice_id"].tolist()
    assert inj_ids, "no injected duplicates"
    detected = set(recon[recon["status"] == "DUPLICATE"]["invoice_id"])
    assert set(inj_ids).issubset(detected)


def test_amount_mismatch_detected(raw, recon):
    inj = raw["payments"]
    inj_ids = inj[inj["injected_error"] == "amount_mismatch"]["invoice_id"].tolist()
    assert inj_ids
    inv_status = dict(zip(recon["invoice_id"], recon["status"], strict=True))
    assert all(inv_status.get(i) == "AMOUNT_MISMATCH" for i in inj_ids)


def test_currency_mismatch_detected(raw, recon):
    inj = raw["payments"]
    inj_ids = inj[inj["injected_error"] == "currency_mismatch"]["invoice_id"].tolist()
    assert inj_ids
    inv_status = dict(zip(recon["invoice_id"], recon["status"], strict=True))
    assert all(inv_status.get(i) == "CURRENCY_MISMATCH" for i in inj_ids)


def test_status_identity(recon):
    # every invoice has exactly one status
    assert recon["invoice_id"].is_unique
    assert recon["status"].notna().all()


def one(invoices, payments, bank, **kwargs) -> dict:
    """Statuses by invoice id. Invoices are (id, vendor, date, total), payments
    (invoice id, amount, reference) and bank debits (reference, amount)."""
    result = reconcile(
        pd.DataFrame(
            invoices, columns=["invoice_id", "vendor_id", "invoice_date", "total_amount"]
        ).assign(currency="USD"),
        pd.DataFrame(payments, columns=["invoice_id", "amount", "bank_reference"]).assign(
            currency="USD", payment_id="P"
        ),
        pd.DataFrame(bank, columns=["reference", "amount"]).assign(
            currency="USD", transaction_type="Debit", counterparty=None
        ),
        **kwargs,
    )
    return dict(zip(result["invoice_id"], result["status"], strict=True))


INVOICE = ("I1", "V", "2026-01-05", 100.0)


def test_instalments_are_added_up():
    halves = [("I1", 50.0, "R1"), ("I1", 50.0, "R2")]
    bank = [("R1", -50.0), ("R2", -50.0)]
    assert one([INVOICE], halves, bank, with_controls=True) == {"I1": "MATCHED"}
    assert one([INVOICE], halves, bank[:1]) == {"I1": "MISSING_BANK_TRANSACTION"}
    assert one([INVOICE], halves[:1], bank) == {"I1": "PARTIAL_PAYMENT"}


def test_paying_an_invoice_twice_is_an_overpayment():
    paid = [("I1", 100.0, "R1"), ("I1", 100.0, "R2")]
    assert one([INVOICE], paid, [("R1", -100.0), ("R2", -100.0)]) == {"I1": "AMOUNT_MISMATCH"}


def test_one_bank_debit_can_pay_several_invoices():
    invoices = [INVOICE, ("I2", "V", "2026-01-05", 40.0)]
    paid = [("I1", 100.0, "R1"), ("I2", 40.0, "R1")]
    result = one(invoices, paid, [("R1", -140.0)], with_controls=True)
    assert result == {"I1": "MATCHED", "I2": "MATCHED"}


def test_the_bank_amount_is_compared_with_controls():
    paid = [("I1", 100.0, "R1")]
    for debits, status in (
        ([-100.0], "MATCHED"),
        ([-90.0], "BANK_UNDERPAID"),
        ([-100.0, -100.0], "AMOUNT_MISMATCH"),
    ):
        bank = [("R1", amount) for amount in debits]
        assert one([INVOICE], paid, bank, with_controls=True) == {"I1": status}
        assert one([INVOICE], paid, bank) == {"I1": "MATCHED"}


def test_a_monthly_fee_is_not_a_duplicate():
    monthly = [("I1", "V", "2026-01-05", 100.0), ("I2", "V", "2026-02-05", 100.0)]
    assert set(one(monthly, [], []).values()) == {"MISSING_PAYMENT"}
    twice = [*monthly, ("I3", "V", "2026-02-08", 100.0)]
    assert one(twice, [], []) == {
        "I1": "MISSING_PAYMENT",
        "I2": "MISSING_PAYMENT",
        "I3": "DUPLICATE",
    }


def test_the_first_of_two_equal_invoices_is_reconciled():
    # On the same day, the one listed first counts as the first.
    copy = ("I2", *INVOICE[1:])
    result = one([INVOICE, copy], [("I1", 100.0, "R1")], [("R1", -100.0)])
    assert result == {"I1": "MATCHED", "I2": "DUPLICATE"}


def test_a_payment_without_a_reference_is_not_in_the_bank():
    result = one([INVOICE], [("I1", 100.0, None)], [(None, -100.0)])
    assert result == {"I1": "MISSING_BANK_TRANSACTION"}


def paid(counterparty="ACME", paid_on="2026-02-01", amount=100.0, vendors=("V", "V"), **kwargs):
    """The first of two invoices, due 2026-02-01, that one bank debit pays."""
    invoices = pd.DataFrame(
        {
            "invoice_id": ["I1", "I2"],
            "vendor_id": vendors,
            "invoice_date": ["2026-01-05", "2026-01-25"],
            "due_date": ["2026-02-01", None],
            "total_amount": [100.0, 50.0],
            "currency": "USD",
        }
    )
    payments = pd.DataFrame(
        {
            "payment_id": ["P1", "P2"],
            "invoice_id": ["I1", "I2"],
            "payment_date": [paid_on, None],
            "amount": [amount, 50.0],
            "currency": "USD",
            "bank_reference": "R1",
        }
    )
    bank = pd.DataFrame(
        {
            "reference": ["R1"],
            "transaction_type": ["Debit"],
            "amount": [-(amount + 50.0)],
            "currency": ["USD"],
            "counterparty": [counterparty],
        }
    )
    names = pd.DataFrame({"vendor_id": ["V", "W"], "vendor_name": ["Acme Supplies, Inc.", "Beta"]})
    return reconcile(invoices, payments, bank, names, **{"with_controls": True, **kwargs}).iloc[0]


def test_a_payment_to_someone_else_is_a_wrong_payee():
    row = paid("Northwind Traders")
    assert row["status"] == "WRONG_PAYEE"
    assert "'Northwind Traders' does not match vendor 'Acme Supplies, Inc.'" in row["notes"]
    # The pipeline keeps it as a remark: control C7 reports it.
    assert paid("Northwind Traders", with_controls=False)["status"] == "MATCHED"


def test_names_as_banks_write_them_are_no_wrong_payee():
    for name in ("ACME SUPPLIES INC", "ACH PMT ACME SUPPLIES 0041", "ACME SUPPL", None):
        assert paid(name)["status"] == "MATCHED", name


def test_a_debit_for_several_vendors_has_no_single_payee():
    assert paid("Payment run 12", vendors=("V", "W"))["status"] == "MATCHED"


def test_only_a_long_delay_is_a_late_payment():
    assert paid(paid_on="2026-01-20")["notes"] == ""
    assert paid(paid_on="2026-02-02")["notes"] == "Paid 1 day after the due date."
    week = paid(paid_on="2026-02-08")
    assert (week["status"], week["notes"]) == ("MATCHED", "Paid 7 days after the due date.")
    assert paid(paid_on="2026-03-03")["status"] == "MATCHED"
    assert paid(paid_on="2026-03-04")["status"] == "LATE_PAYMENT"
    assert paid(paid_on="2026-03-04", with_controls=False)["status"] == "MATCHED"


def test_other_problems_of_an_invoice_stay_visible():
    row = paid("Northwind Traders", paid_on="2026-06-01", amount=60.0)
    assert row["status"] == "PARTIAL_PAYMENT"
    assert "Northwind" in row["notes"] and "120 days" in row["notes"]
