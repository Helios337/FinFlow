"""Reading pasted payments: what is accepted, and what the user is told to fix."""

import datetime as dt
from pathlib import Path

import pytest
import spend_audit

from backend.services import analysis
from backend.services.analysis import InputError, parse

EXAMPLE = Path(__file__).resolve().parent.parent / "frontend/public/example-payments.csv"
HEADER = "vendor_name,amount,check_date\n"


def error(data: str) -> str:
    with pytest.raises(InputError) as exc:
        parse(data)
    return str(exc.value)


def test_the_example_loses_no_rows_and_has_something_to_find():
    data = EXAMPLE.read_text()
    payments = parse(data)
    assert len(payments) == len(data.splitlines()) - 1
    assert set(spend_audit.audit(payments)["rule_id"]) == {"SA1", "SA2", "SA3", "SA4", "SA5"}


@pytest.mark.parametrize("delimiter", [",", ";", "\t"])
@pytest.mark.parametrize("newline", ["\n", "\r\n"])
def test_reads_csv_and_spreadsheet_cells(delimiter, newline):
    # Header spelling, an unknown column, a blank line and an empty last cell are all fine.
    rows = [
        ["\ufeffVendor Name", "AMOUNT", "Check Date", "Notes"],
        ["NA", "$1234.50", "1/7/2026", "x"],
        [],
        ["Beta", "-5", "2026-01-31", ""],
    ]
    payments = parse(newline.join(delimiter.join(r) for r in rows) + newline)
    assert payments["vendor_name"].tolist() == ["NA", "Beta"]
    assert payments["amount"].tolist() == [1234.5, -5]
    assert payments["check_date"].tolist() == [dt.date(2026, 1, 7), dt.date(2026, 1, 31)]
    assert payments["payment_id"].tolist() == ["row-2", "row-4"]


def test_reads_quoted_values():
    [payment] = parse(HEADER + '"ACME, INC","1,234,567.89",01/02/2026').to_dict("records")
    assert (payment["vendor_name"], payment["amount"]) == ("ACME, INC", 1234567.89)


@pytest.mark.parametrize(
    "amount", ["1.234,50", "12,34", "1e5", "nan", "inf", "٣", "5 USD", "9" * 14, "9" * 400]
)
def test_amounts_that_could_be_misread_are_refused(amount):
    assert "is not a number like 1234.50" in error(f'{HEADER}ACME,"{amount}",01/02/2026')


@pytest.mark.parametrize("day", ["31/12/2025", "2026-02-30", "01/02/26", "01/01/0001", "soon"])
def test_dates_that_could_be_misread_are_refused(day):
    assert "is not a date like" in error(f"{HEADER}ACME,5,{day}")


@pytest.mark.parametrize(
    ("data", "message"),
    [
        ("", "Paste some payments first."),
        (" \n\n", "Paste some payments first."),
        ("vendor_name,amount\nACME,5", "Missing column: check_date. The first row must"),
        ("ACME,5,01/02/2026", "Missing columns: vendor_name, amount, check_date."),
        (HEADER, "There are no payments below the header row."),
        ("vendor_name,amount,check_date,Amount\n", "These columns appear more than once: amount."),
        (HEADER + "ACME,5", "Row 2: has 2 values for 3 columns."),
        (HEADER + ",5,01/02/2026", "Row 2: vendor_name is empty."),
        ("PK\x00\x01", "This is not a text file."),
        (HEADER + "A" * 200_000 + ",5,01/02/2026", "This does not look like CSV"),
        ("payment_id," + HEADER + f"{'9' * 41},A,5,01/02/2026", "Row 2: payment_id is longer"),
    ],
)
def test_says_what_to_fix(data, message):
    assert error(data).startswith(message)


def test_a_repeated_payment_id_is_reported_not_dropped():
    rows = "payment_id," + HEADER + "7,ACME,5,01/02/2026\n7,ACME,5,01/02/2026"
    assert error(rows) == 'Row 3: payment_id "7" is already used in row 2.'


def test_lists_the_first_problems_and_counts_the_rest():
    lines = error(HEADER + "ACME,x,01/02/2026\n" * 8).split("\n")
    assert len(lines) == analysis.SHOWN_ERRORS + 1
    assert lines[-1] == "And 3 more rows."


def test_limits(monkeypatch):
    monkeypatch.setattr(analysis, "MAX_ROWS", 2)
    row = "ACME,5,01/02/2026\n"
    assert len(parse(HEADER + row * 2)) == 2
    assert error(HEADER + row * 3) == "This is too much data. The limit is 2 rows."
    monkeypatch.setattr(analysis, "MAX_CHARS", 10)
    assert error(HEADER).startswith("This is too much data.")


INVOICES = "invoice_id,vendor_name,invoice_date,total_amount\nI1,ACME,01/31/2026,100\n"
PAYMENTS = "invoice_id,amount,bank_reference\nI1,100,R1\n"
BANK = "reference,amount\nR1,-100\n,-5\n"


def ledger(invoices=INVOICES, payments=PAYMENTS, bank_transactions=BANK):
    return analysis.parse_ledger(
        invoices=invoices, payments=payments, bank_transactions=bank_transactions
    )


def ledger_error(**tables) -> str:
    with pytest.raises(InputError) as exc:
        ledger(**tables)
    return str(exc.value)


def test_the_ledger_tables_are_read_with_defaults():
    frames = ledger()
    [invoice] = frames["invoices"].to_dict("records")
    assert (invoice["invoice_date"], invoice["due_date"]) == (dt.date(2026, 1, 31), None)
    assert invoice["currency"] == "USD"
    assert frames["payments"]["payment_id"].tolist() == ["row-2"]
    assert frames["bank_transactions"]["reference"].isna().tolist() == [False, True]


def test_problems_in_all_ledger_tables_are_reported_together():
    message = ledger_error(
        invoices=INVOICES + "I1,ACME,01/31/2026,5\n", payments="", bank_transactions="reference\n"
    )
    assert message.split("\n\n") == [
        'Invoices\nRow 3: invoice_id "I1" is already used in row 2.',
        "Payments\nPaste some payments first.",
        "Bank transactions\nMissing column: amount. The first row must name the columns.",
    ]


def test_ledger_mistakes_that_would_flag_every_invoice_are_refused():
    assert "Write money that left the bank as a negative" in ledger_error(
        bank_transactions="reference,amount\nR1,100"
    )
    assert "No payment has an invoice_id that is in the invoices." in ledger_error(
        payments="invoice_id,amount,bank_reference\nX,100,R1"
    )
    assert 'currency "dollar" is not a code like USD' in ledger_error(
        payments="invoice_id,amount,bank_reference,currency\nI1,100,R1,dollar"
    )


def test_bank_amounts_in_different_currencies_are_not_added():
    frames = ledger(
        payments="invoice_id,amount,bank_reference,currency\nI1,100,R1,USD\nI1,9,R1,GBP\n",
        bank_transactions="reference,amount,currency\nR1,-5,EUR\nR1,-60,USD\nR1,-40,USD\n",
    )
    evidence = analysis._evidence(frames["payments"], frames["bank_transactions"])
    assert [(p["bank_amount"], p["bank_currency"]) for p in evidence["I1"]] == [
        (100, "USD"),
        (5, "EUR"),
    ]
