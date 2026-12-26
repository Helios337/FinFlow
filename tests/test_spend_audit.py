"""Spend-audit rules SA1-SA6 on small hand-built frames, plus the committed
City of Chicago sample (real data, no network)."""

import pandas as pd
import pytest
import spend_audit
from public_data import normalize_vendor, prepare, read_frames


def payments(*rows) -> pd.DataFrame:
    """Build Socrata-shaped rows: (vendor, amount, MM/DD/YYYY, contract[, voucher])."""
    raw = []
    for i, row in enumerate(rows):
        vendor, amount, date, contract, *voucher = row
        raw.append(
            {
                "payment_id": f"row-{i}",
                "voucher_number": voucher[0] if voucher else f"V{i:05d}",
                "amount": str(amount),
                "check_date": date,
                "department_name": None if contract == "DV" else "DEPT OF TESTS",
                "contract_number": contract,
                "vendor_name": vendor,
            }
        )
    return prepare(pd.DataFrame(raw))


def rules(df: pd.DataFrame, **cfg) -> pd.DataFrame:
    return spend_audit.audit(df, cfg)


# ---------------------------------------------------------------- vendor keys


@pytest.mark.parametrize(
    ("a", "b"),
    [
        ("ACME, INC.", "Acme Inc"),
        ("ACME CORPORATION", "acme corp"),
        ("A & B SUPPLY CO", "A AND B SUPPLY COMPANY"),
        ("SMITH-JONES L.L.C.", "SMITH JONES LLC"),
    ],
)
def test_normalize_vendor_merges_variants(a, b):
    assert normalize_vendor(a) == normalize_vendor(b)


def test_normalize_vendor_keeps_words_containing_suffixes():
    assert normalize_vendor("COOK COUNTY TREASURER") == "COOK COUNTY TREASURER"
    assert normalize_vendor("INCOME CORP") == "INCOME"


def test_normalize_vendor_never_empties_a_name():
    assert normalize_vendor("INC") == "INC"
    assert normalize_vendor("") == ""


def test_prepare_flags_direct_vouchers_and_drops_bad_rows():
    df = payments(
        ("ACME", 100, "01/05/2025", "DV"),
        ("ACME", 200, "01/06/2025", "12345"),
        ("ACME", "not-a-number", "01/07/2025", "12345"),
        ("ACME", 300, "2025-01-08", "12345"),  # wrong date format
    )
    assert df["is_direct_voucher"].tolist() == [True, False]
    assert df["department_name"].isna().tolist() == [True, False]


# ------------------------------------------------------------------- SA1 / SA2


def test_sa1_exact_duplicate():
    df = payments(
        ("ACME", 5000, "03/01/2025", "C1"),
        ("ACME", 5000, "03/01/2025", "C1"),
        ("ACME", 7000, "03/01/2025", "C1"),
    )
    f = rules(df)
    sa1 = f[f["rule_id"] == "SA1"]
    assert len(sa1) == 1
    assert sa1.iloc[0]["exposure"] == 5000
    assert sa1.iloc[0]["payment_count"] == 2


def test_sa1_ignores_same_voucher_repeated():
    df = payments(
        ("ACME", 5000, "03/01/2025", "C1", "V1"), ("ACME", 5000, "03/01/2025", "C1", "V1")
    )
    assert "SA1" not in set(rules(df)["rule_id"])


def test_sa1_respects_minimum_amount():
    df = payments(("ACME", 999, "03/01/2025", "C1"), ("ACME", 999, "03/01/2025", "C1"))
    assert rules(df).empty


def test_sa1_matches_vendor_name_variants():
    df = payments(("ACME, INC.", 5000, "03/01/2025", "C1"), ("Acme Inc", 5000, "03/01/2025", "C1"))
    assert set(rules(df)["rule_id"]) == {"SA1"}


def test_sa2_near_duplicate_within_window_only():
    inside = payments(("ACME", 8000, "03/01/2025", "C1"), ("ACME", 8000, "03/08/2025", "C1"))
    outside = payments(("ACME", 8000, "03/01/2025", "C1"), ("ACME", 8000, "04/15/2025", "C1"))
    assert set(rules(inside)["rule_id"]) == {"SA2"}
    assert rules(outside).empty


def test_sa2_same_voucher_paid_on_two_dates():
    """Chicago voucher numbers repeat; one voucher paid twice is the clearest re-payment."""
    df = payments(
        ("ACME", 8000, "03/01/2025", "C1", "V1"), ("ACME", 8000, "03/08/2025", "C1", "V1")
    )
    sa2 = rules(df).query("rule_id == 'SA2'")
    assert len(sa2) == 1
    assert sa2.iloc[0]["exposure"] == 8000
    assert sa2.iloc[0]["payment_count"] == 2
    assert "2 different dates within 7 days" in sa2.iloc[0]["reason"]
    assert "Voucher V1 was paid more than once" in sa2.iloc[0]["reason"]


def test_statutory_payees_are_excluded_from_purchase_rules():
    df = payments(
        ("MUNICIPAL EMPLOYEES PENSION FD", 99_000_000, "03/01/2025", "C1"),
        ("MUNICIPAL EMPLOYEES PENSION FD", 99_000_000, "03/01/2025", "C1"),
    )
    assert rules(df).empty


# ------------------------------------------------------------------------- SA3


def test_sa3_split_direct_voucher_purchase():
    df = payments(
        ("ACME", 4000, "03/01/2025", "DV"),
        ("ACME", 3500, "03/01/2025", "DV"),
        ("ACME", 3000, "03/01/2025", "DV"),
    )
    sa3 = rules(df).query("rule_id == 'SA3'")
    assert len(sa3) == 1
    assert sa3.iloc[0]["exposure"] == 10_500


def test_sa3_ignores_contract_batches_and_identical_amounts():
    contract = payments(*[("ACME", amt, "03/01/2025", "C1") for amt in (4000, 3500, 3000)])
    identical = payments(*[("ACME", 4000, "03/01/2025", "DV") for _ in range(3)])
    assert "SA3" not in set(rules(contract)["rule_id"])
    assert "SA3" not in set(rules(identical)["rule_id"])


def test_sa3_needs_total_over_threshold():
    df = payments(*[("ACME", amt, "03/01/2025", "DV") for amt in (1000, 1100, 1200)])
    assert rules(df).empty


# ------------------------------------------------------------------------- SA4


def test_sa4_vendor_outlier():
    base = [("ACME", 900 + 20 * i, f"01/{i + 1:02d}/2025", "C1") for i in range(12)]
    df = payments(*base, ("ACME", 250_000, "02/01/2025", "C1"))
    sa4 = rules(df).query("rule_id == 'SA4'")
    assert len(sa4) == 1
    assert sa4.iloc[0]["exposure"] == 250_000


def test_sa4_needs_enough_history():
    base = [("ACME", 900 + 20 * i, f"01/{i + 1:02d}/2025", "C1") for i in range(5)]
    df = payments(*base, ("ACME", 250_000, "02/01/2025", "C1"))
    assert "SA4" not in set(rules(df)["rule_id"])


# ------------------------------------------------------------------- SA5 / SA6


def test_sa5_reversal_with_and_without_original():
    matched = payments(("ACME", 2500, "01/10/2025", "C1"), ("ACME", -2500, "02/01/2025", "C1"))
    orphan = payments(("ACME", -2500, "02/01/2025", "C1"))
    too_old = payments(("ACME", 2500, "01/10/2024", "C1"), ("ACME", -2500, "02/01/2025", "C1"))
    assert rules(matched).empty
    assert set(rules(orphan)["rule_id"]) == {"SA5"}
    assert set(rules(too_old)["rule_id"]) == {"SA5"}


def test_sa5_reversal_before_its_payment_or_from_another_vendor():
    early = payments(("ACME", -2500, "01/10/2025", "C1"), ("ACME", 2500, "02/01/2025", "C1"))
    other = payments(("BETA", 2500, "01/10/2025", "C1"), ("ACME", -2500, "02/01/2025", "C1"))
    assert set(rules(early)["rule_id"]) == {"SA5"}
    assert set(rules(other)["rule_id"]) == {"SA5"}


def test_sa6_placeholder_amount_applies_to_every_payee():
    df = payments(("COOK COUNTY TREASURER", 99_999_999, "03/01/2025", "DV"))
    f = rules(df)
    assert "SA6" in set(f["rule_id"])
    assert f.query("rule_id == 'SA6'").iloc[0]["severity"] == "HIGH"


# ------------------------------------------------------------------ properties


def test_finding_keys_are_stable_across_row_order():
    df = payments(
        ("ACME", 5000, "03/01/2025", "C1"),
        ("ACME", 5000, "03/01/2025", "C1"),
        ("BETA", -700, "03/02/2025", "C2"),
    )
    a = set(rules(df)["finding_key"])
    b = set(rules(df.iloc[::-1].reset_index(drop=True))["finding_key"])
    assert a == b
    assert all(k.startswith(("SA1-", "SA5-")) for k in a)


def test_ordinary_payment_gives_no_findings():
    assert rules(payments(("ACME", 10, "03/01/2025", "C1"))).empty


# --------------------------------------------------------- real-data sample


@pytest.fixture(scope="module")
def sample_findings():
    return spend_audit.audit(read_frames(sample=True))


def test_every_rule_fires_on_committed_chicago_sample(sample_findings):
    assert set(sample_findings["rule_id"]) == {"SA1", "SA2", "SA3", "SA4", "SA5", "SA6"}


def test_sample_findings_are_well_formed(sample_findings):
    f = sample_findings
    assert f["finding_key"].is_unique
    assert (f["exposure"] > 0).all()
    assert f["severity"].isin(["HIGH", "MEDIUM", "LOW"]).all()
    assert (f["payment_count"] == f["payment_ids"].map(len)).all()
    assert (f["first_date"] <= f["last_date"]).all()
