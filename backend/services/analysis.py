"""Analyze what a visitor pastes: read the tables, run the checks, open cases."""

from __future__ import annotations

import csv
import io
import json
import re
from collections.abc import Iterator
from datetime import datetime
from uuid import uuid4

import pandas as pd
from case_sync import RECONCILED_INVOICES, SOURCES, open_cases
from public_data import normalize_vendor, prepare
from reconciliation import reconcile
from spend_audit import audit, insert
from sqlalchemy import text

from .. import db

# The columns that must be there; "bank_reference" and "reference" may have empty cells.
REQUIRED = {
    "payments to audit": ("vendor_name", "amount", "check_date"),
    "invoices": ("invoice_id", "vendor_name", "invoice_date", "total_amount"),
    "payments": ("invoice_id", "amount", "bank_reference"),
    "bank transactions": ("reference", "amount"),
}
OPTIONAL = {
    "payments to audit": ("payment_id", "voucher_number", "department_name", "contract_number"),
    "invoices": ("due_date", "currency"),
    "payments": ("payment_id", "payment_date", "currency"),
    "bank transactions": ("currency", "counterparty"),
}
MAY_BE_EMPTY = {"bank_reference", "reference"}
# Dropping a repeated id could hide the very duplicate the user is looking for.
UNIQUE = {"payments to audit": "payment_id", "invoices": "invoice_id"}
ID_COLUMNS = (
    "payment_id",
    "voucher_number",
    "contract_number",
    "invoice_id",
    "bank_reference",
    "reference",
)
MAX_ROWS = 20_000
MAX_CHARS = 5_000_000
MAX_ID_LENGTH = 40  # the width of the id columns in public_payments
SHOWN_ERRORS = 5

# Commas only as thousands separators: 1.234,50 must not be read as 1.2345.
AMOUNT = re.compile(r"-?\$?([0-9]{1,3}(,[0-9]{3})+|[0-9]+)(\.[0-9]+)?")


class InputError(ValueError):
    """The submitted data cannot be analyzed; the message says what to fix."""


def _amount(value: str) -> str | None:
    number = re.sub(r"[$,]", "", value)
    return number if AMOUNT.fullmatch(value) and abs(float(number)) < 1e13 else None


def _date(value: str) -> str | None:
    for fmt in ("%m/%d/%Y", "%Y-%m-%d"):
        try:
            day = datetime.strptime(value, fmt)
        except ValueError:
            continue
        return day.strftime("%m/%d/%Y") if 1900 <= day.year <= 2100 else None
    return None


def _cells(data: str) -> Iterator[list[str | None]]:
    first_line = data.split("\n", 1)[0]
    delimiter = max("\t,;", key=first_line.count)
    try:
        for cells in csv.reader(io.StringIO(data, newline=""), delimiter=delimiter):
            yield [c.strip() or None for c in cells]
    except csv.Error as exc:
        raise InputError(f"This does not look like CSV: {exc}.") from exc


def _check_row(row: dict[str, str | None], required: tuple[str, ...]) -> list[str]:
    """Convert a row's amounts, dates and currency in place and return what is wrong with it."""
    problems = [f"{c} is empty" for c in required if not row[c] and c not in MAY_BE_EMPTY]
    for c, value in row.items():
        if not value:
            continue
        if c.endswith("amount"):
            row[c] = _amount(value)
            if row[c] is None:
                problems.append(f'{c} "{value[:40]}" is not a number like 1234.50')
        elif c.endswith("_date"):
            row[c] = _date(value)
            if row[c] is None:
                problems.append(f'{c} "{value[:40]}" is not a date like 01/31/2026 or 2026-01-31')
        elif c == "currency":
            row[c] = value.upper()
            if not re.fullmatch("[A-Z]{3}", row[c]):
                problems.append(f'currency "{value[:40]}" is not a code like USD')
        elif c in ID_COLUMNS and len(value) > MAX_ID_LENGTH:
            problems.append(f"{c} is longer than {MAX_ID_LENGTH} characters")
    return problems


def _read(data: str, table: str) -> pd.DataFrame:
    """Read pasted CSV, or cells copied from a spreadsheet.

    Rows are numbered as a spreadsheet shows them: the header is row 1."""
    required, optional, unique = REQUIRED[table], OPTIONAL[table], UNIQUE.get(table)
    noun = table.removesuffix(" to audit")
    if len(data) > MAX_CHARS:
        raise InputError(f"This is too much data. The limit is {MAX_CHARS // 1_000_000} MB.")
    if "\x00" in data:
        raise InputError("This is not a text file. Save the spreadsheet as CSV and try again.")
    if not data.strip("\ufeff \t\r\n"):
        raise InputError(f"Paste some {noun} first.")
    lines = _cells(data.lstrip("\ufeff\r\n"))
    columns = [re.sub(r"[^a-z0-9]+", "_", (c or "").lower()).strip("_") for c in next(lines)]
    if missing := [c for c in required if c not in columns]:
        raise InputError(
            f"Missing {'column' if len(missing) == 1 else 'columns'}: {', '.join(missing)}. "
            "The first row must name the columns."
        )
    if repeated := [c for c in required + optional if columns.count(c) > 1]:
        raise InputError(f"These columns appear more than once: {', '.join(repeated)}.")

    rows, errors, seen = [], [], {}
    for number, values in enumerate(lines, start=2):
        if number > MAX_ROWS + 1:
            raise InputError(f"This is too much data. The limit is {MAX_ROWS:,} rows.")
        if not any(values):
            continue
        if len(values) != len(columns):
            errors.append(f"Row {number}: has {len(values)} values for {len(columns)} columns.")
            continue
        given = dict(zip(columns, values, strict=True))
        row = {c: given.get(c) for c in required + optional}
        problems = _check_row(row, required)
        if "payment_id" in row:
            row["payment_id"] = row["payment_id"] or f"row-{number}"
        if unique and row[unique] and (first := seen.setdefault(row[unique], number)) != number:
            problems.append(f'{unique} "{row[unique][:40]}" is already used in row {first}')
        if problems:
            errors.append(f"Row {number}: {'; '.join(problems)}.")
        rows.append(row)
    if errors:
        more = len(errors) - SHOWN_ERRORS
        shown = errors[:SHOWN_ERRORS] + ([f"And {more:,} more rows."] if more > 0 else [])
        raise InputError("\n".join(shown))
    if not rows:
        raise InputError(f"There are no {noun} below the header row.")
    return pd.DataFrame(rows)


def parse(data: str) -> pd.DataFrame:
    return prepare(_read(data, "payments to audit"))


def parse_ledger(**tables: str) -> dict[str, pd.DataFrame]:
    """Read the invoices, payments and bank transactions, and report the problems of all three."""
    frames, errors = {}, []
    for name, data in tables.items():
        table = name.replace("_", " ")
        try:
            df = _read(data, table)
        except InputError as exc:
            errors.append(f"{table.capitalize()}\n{exc}")
            continue
        for c in df.columns:
            if c.endswith("amount"):
                df[c] = df[c].astype(float)
            elif c.endswith("_date"):
                days = pd.to_datetime(df[c], format="%m/%d/%Y").astype(object)
                df[c] = [d.date() if pd.notna(d) else None for d in days]
        df["currency"] = df["currency"].fillna("USD")
        frames[name] = df
    if errors:
        raise InputError("\n\n".join(errors))
    if not (frames["bank_transactions"]["amount"] < 0).any():
        raise InputError(
            "Bank transactions\nNo amount is negative. Write money that left the bank as "
            "a negative amount, like -1234.50."
        )
    if not frames["payments"]["invoice_id"].isin(frames["invoices"]["invoice_id"]).any():
        raise InputError("Payments\nNo payment has an invoice_id that is in the invoices.")
    return frames


def _store(workspace: str | None, source: str, tables: dict[str, pd.DataFrame], cases: str) -> str:
    """Replace the workspace's earlier results of this source. Returns its id."""
    workspace = workspace or uuid4().hex
    db.workspace.set(workspace)
    with db.app_engine.begin() as conn:
        conn.execute(text("SELECT clear_results(:source)"), {"source": source})
        for table, rows in tables.items():
            insert(conn, table, rows)
        open_cases(conn, cases)
    return workspace


def run(payments: pd.DataFrame, workspace: str | None) -> tuple[str, int]:
    """Audit the payments. Returns the workspace id and the number of findings."""
    findings = audit(payments)
    tables = {"public_payments": payments, "audit_findings": findings}
    return _store(workspace, "spend_audit", tables, SOURCES["spend_audit"]), len(findings)


def _evidence(payments: pd.DataFrame, bank: pd.DataFrame) -> dict[str, list[dict]]:
    """The payments of each invoice, with what the bank paid out for their reference."""
    debits = bank[bank["amount"] < 0]
    paid_out: dict[str, dict[str, float]] = {}
    totals = (-debits.groupby(["reference", "currency"], sort=False)["amount"].sum()).round(2)
    for (reference, currency), amount in totals.items():
        paid_out.setdefault(reference, {})[currency] = amount
    payee = debits.groupby("reference")["counterparty"].first().dropna().to_dict()
    evidence: dict[str, list[dict]] = {}
    for p in payments.astype(object).where(payments.notna(), None).to_dict("records"):
        amounts = paid_out.get(p["bank_reference"], {})
        # Different currencies cannot be added: show the payment's own if the bank has it.
        currency = p["currency"] if p["currency"] in amounts else next(iter(amounts), None)
        p["bank_amount"], p["bank_currency"] = amounts.get(currency), currency
        p["bank_counterparty"] = payee.get(p["bank_reference"])
        evidence.setdefault(p.pop("invoice_id"), []).append(p)
    return evidence


def run_ledger(frames: dict[str, pd.DataFrame], workspace: str | None) -> tuple[str, dict]:
    """Reconcile the invoices. Returns the workspace id and the counts to report."""
    invoices, payments, bank = frames["invoices"], frames["payments"], frames["bank_transactions"]
    # The same vendor may be spelled "ACME, INC." and "Acme Inc".
    keyed = invoices.assign(vendor_id=invoices["vendor_name"].map(normalize_vendor))
    signed = bank.assign(
        transaction_type=(bank["amount"] < 0).map({True: "Debit", False: "Credit"})
    )
    vendors = keyed[["vendor_id", "vendor_name"]].drop_duplicates("vendor_id")
    result = reconcile(keyed, payments, signed, vendors, with_controls=True)
    evidence = _evidence(payments, bank)
    rows = invoices.assign(
        vendor_key=keyed["vendor_id"],
        **{c: result[c] for c in ("status", "amount_diff", "notes")},
        payments=[json.dumps(evidence.get(i, []), default=str) for i in invoices["invoice_id"]],
    )
    workspace = _store(
        workspace, "reconciliation", {"reconciled_invoices": rows}, RECONCILED_INVOICES
    )
    return workspace, {
        "invoices": len(rows),
        "exceptions": int((~rows["status"].isin(["MATCHED", "MISSING_PAYMENT"])).sum()),
        "unknown_payments": int((~payments["invoice_id"].isin(invoices["invoice_id"])).sum()),
    }
