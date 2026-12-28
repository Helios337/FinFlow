"""Controls / validation recall on injected errors."""


def test_control_rules_fire(controls):
    rules = set(controls["rule_id"])
    for r in ["C1", "C2", "C4", "C5", "C6", "C7", "C8"]:
        assert r in rules, f"rule {r} did not fire"


def test_inventory_mismatch_detected(raw, controls):
    inj_ids = set(
        raw["inventory"][raw["inventory"]["injected_error"] == "inventory_mismatch"][
            "inventory_id"
        ].astype(str)
    )
    c5 = set(controls[controls["rule_id"] == "C5"]["entity_id"].astype(str))
    assert inj_ids, "no injected inventory mismatches"
    assert inj_ids.issubset(c5)


def test_wrong_vendor_detected(raw, controls):
    inj_ids = set(
        raw["bank_transactions"][
            raw["bank_transactions"]["injected_error"] == "wrong_vendor_mapping"
        ]["transaction_id"].astype(str)
    )
    c7 = set(controls[controls["rule_id"] == "C7"]["entity_id"].astype(str))
    assert inj_ids, "no injected wrong-vendor rows"
    assert inj_ids.issubset(c7)


def test_duplicate_bank_detected(raw, controls):
    inj_ids = set(
        raw["bank_transactions"][raw["bank_transactions"]["injected_error"] == "duplicate_bank"][
            "transaction_id"
        ].astype(str)
    )
    c8 = set(controls[controls["rule_id"] == "C8"]["entity_id"].astype(str))
    assert inj_ids, "no injected duplicate-bank rows"
    assert inj_ids.issubset(c8)


def test_timing_diff_detected(raw, controls):
    inj_ids = set(
        raw["payments"][raw["payments"]["injected_error"] == "timing_diff"]["payment_id"].astype(
            str
        )
    )
    c6 = set(controls[controls["rule_id"] == "C6"]["entity_id"].astype(str))
    assert inj_ids, "no injected timing rows"
    assert inj_ids.issubset(c6)


def test_unauthorized_payment_detected(raw, controls):
    inj_ids = set(
        raw["payments"][raw["payments"]["injected_error"] == "unauthorized_payment"][
            "payment_id"
        ].astype(str)
    )
    c2 = set(controls[controls["rule_id"] == "C2"]["entity_id"].astype(str))
    assert inj_ids, "no injected unauthorized payments"
    assert inj_ids.issubset(c2)


def test_vectorized_amount_and_timing_controls():
    import pandas as pd
    from validation import run_controls

    invoices = pd.DataFrame(
        [
            ("i1", "po", "vendor", 100.0, "2024-01-01"),
            ("i2", "po", "unknown", 110.0, "2024-01-01"),
            ("i3", "missing", "vendor", 90.0, "2024-01-01"),
            ("i4", None, "vendor", 80.0, "2024-01-01"),
        ],
        columns=["invoice_id", "po_id", "vendor_id", "total_amount", "invoice_date"],
    )
    payments = pd.DataFrame(
        [
            ("p1", "i1", 100.1, "2024-02-15", "r1"),
            ("p2", "i1", 101.0, "2024-02-16", "r2"),
            ("p3", "i2", 110.0, "2024-03-01", "r3"),
            ("p4", "i2", 110.0, "2024-03-02", "r4"),
            ("p5", "missing", 999.0, "2024-12-01", "r5"),
        ],
        columns=["payment_id", "invoice_id", "amount", "payment_date", "bank_reference"],
    )
    payments["approval_status"] = "Approved"
    frames = {
        "vendor_invoices": invoices,
        "payments": payments,
        # Last duplicate ID wins; the first amount would flag both invoices.
        "purchase_orders": pd.DataFrame({"po_id": ["po", "po"], "total_amount": [50, 100]}),
        "vendors": pd.DataFrame(
            {"vendor_id": ["vendor"], "vendor_name": ["Vendor"], "payment_terms_days": [15]}
        ),
        "bank_transactions": pd.DataFrame(
            columns=["reference", "amount", "transaction_type", "transaction_id", "counterparty"]
        ),
        "inventory": pd.DataFrame(
            columns=["warehouse_id", "product_id", "snapshot_date", "inventory_id", "quantity"]
        ),
        "inventory_movements": pd.DataFrame(
            columns=[
                "product_id",
                "movement_date",
                "quantity",
                "movement_type",
                "source_warehouse",
                "destination_warehouse",
            ]
        ),
    }
    before = {key: df.copy(deep=True) for key, df in frames.items()}
    report = run_controls(frames)
    assert list(
        report[["rule_id", "entity_id", "severity"]].itertuples(index=False, name=None)
    ) == [
        ("C3", "i2", "MEDIUM"),
        ("C4", "p2", "MEDIUM"),
        ("C6", "p2", "MEDIUM"),
        ("C6", "p4", "MEDIUM"),
    ]
    assert report.iloc[-1]["description"] == "Payment 61d after invoice (terms 30)."
    for key, df in frames.items():
        pd.testing.assert_frame_equal(df, before[key])


def test_c3_po_tolerance_is_one_tenth_of_a_percent():
    import pandas as pd
    from validation import run_controls

    invoices = pd.DataFrame(
        [
            ("within", "po1", "vendor", 1000.9, "2024-01-01"),
            ("exact", "po1", "vendor", 1001.0, "2024-01-01"),
            ("cent_over", "po1", "vendor", 1001.01, "2024-01-01"),
            ("over", "po1", "vendor", 1001.1, "2024-01-01"),
        ],
        columns=["invoice_id", "po_id", "vendor_id", "total_amount", "invoice_date"],
    )
    frames = {
        "vendor_invoices": invoices,
        "payments": pd.DataFrame(
            columns=[
                "payment_id",
                "invoice_id",
                "amount",
                "payment_date",
                "bank_reference",
                "approval_status",
            ]
        ),
        "purchase_orders": pd.DataFrame({"po_id": ["po1"], "total_amount": [1000.0]}),
        "vendors": pd.DataFrame(
            {"vendor_id": ["vendor"], "vendor_name": ["Vendor"], "payment_terms_days": [30]}
        ),
        "bank_transactions": pd.DataFrame(
            columns=["reference", "amount", "transaction_type", "transaction_id", "counterparty"]
        ),
        "inventory": pd.DataFrame(
            columns=["warehouse_id", "product_id", "snapshot_date", "inventory_id", "quantity"]
        ),
        "inventory_movements": pd.DataFrame(
            columns=[
                "product_id",
                "movement_date",
                "quantity",
                "movement_type",
                "source_warehouse",
                "destination_warehouse",
            ]
        ),
    }
    report = run_controls(frames)
    c3 = report[report["rule_id"] == "C3"]
    assert list(c3["entity_id"]) == ["cent_over", "over"]


def test_c4_invoice_tolerance_is_one_tenth_of_a_percent():
    import pandas as pd
    from validation import run_controls

    invoices = pd.DataFrame(
        [("inv1", "po1", "vendor", 1000.0, "2024-01-01")],
        columns=["invoice_id", "po_id", "vendor_id", "total_amount", "invoice_date"],
    )
    payments = pd.DataFrame(
        [
            ("exact", "inv1", 1001.0, "2024-01-02", "r1", "Approved"),
            ("cent_over", "inv1", 1001.01, "2024-01-02", "r2", "Approved"),
        ],
        columns=[
            "payment_id",
            "invoice_id",
            "amount",
            "payment_date",
            "bank_reference",
            "approval_status",
        ],
    )
    frames = {
        "vendor_invoices": invoices,
        "payments": payments,
        "purchase_orders": pd.DataFrame({"po_id": ["po1"], "total_amount": [1000.0]}),
        "vendors": pd.DataFrame(
            {"vendor_id": ["vendor"], "vendor_name": ["Vendor"], "payment_terms_days": [30]}
        ),
        "bank_transactions": pd.DataFrame(
            columns=["reference", "amount", "transaction_type", "transaction_id", "counterparty"]
        ),
        "inventory": pd.DataFrame(
            columns=["warehouse_id", "product_id", "snapshot_date", "inventory_id", "quantity"]
        ),
        "inventory_movements": pd.DataFrame(
            columns=[
                "product_id",
                "movement_date",
                "quantity",
                "movement_type",
                "source_warehouse",
                "destination_warehouse",
            ]
        ),
    }
    report = run_controls(frames)
    c4 = report[report["rule_id"] == "C4"]
    assert list(c4["entity_id"]) == ["cent_over"]


def test_inventory_movement_signs_and_as_of_lookup():
    from datetime import date

    import pandas as pd
    from validation import _build_inventory_cumsum, _lookup

    movements = pd.DataFrame(
        [
            ("p", "2024-01-03", 4, "Transfer", "a", "b"),
            ("p", "2024-01-01", 20, "Purchase", None, "a"),
            ("p", "2024-01-01", 2, "Return", None, "a"),
            ("p", "2024-01-02", 3, "Sale", "a", None),
            ("p", "2024-01-03", -2, "Adjustment", "a", None),
            ("p", "2024-01-03", 100, "Other", "a", "b"),
        ],
        columns=[
            "product_id",
            "movement_date",
            "quantity",
            "movement_type",
            "source_warehouse",
            "destination_warehouse",
        ],
        index=[0, 0, 1, 1, 2, 2],
    )
    cum = _build_inventory_cumsum(movements)
    assert _lookup(cum, "a", "p", date(2023, 12, 31)) == 0
    assert _lookup(cum, "a", "p", date(2024, 1, 1)) == 22
    assert _lookup(cum, "a", "p", date(2024, 1, 2)) == 19
    assert _lookup(cum, "a", "p", date(2024, 1, 3)) == 13
    assert _lookup(cum, "b", "p", date(2024, 1, 4)) == 4
    assert _lookup(cum, "missing", "p", date(2024, 1, 4)) is None
