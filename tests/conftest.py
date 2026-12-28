import sys
from contextlib import contextmanager
from pathlib import Path

import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parent.parent
# Pipeline modules import each other as top-level names (``import config``);
# the backend is a package imported as ``backend.*`` from the repo root.
sys.path.insert(0, str(ROOT / "python"))
sys.path.insert(1, str(ROOT))

import config as C  # noqa: E402
from anomaly_detection import detect  # noqa: E402
from reconciliation import load_frames as rload  # noqa: E402
from reconciliation import reconcile  # noqa: E402
from validation import load_frames as vload  # noqa: E402
from validation import run_controls  # noqa: E402


@pytest.fixture(autouse=True)
def no_ai_key(monkeypatch):
    """Tests never call a real AI provider, even when .env holds a key."""
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)


@contextmanager
def require_ledger_files():
    """Stop once on a missing input, without hiding other pipeline errors."""
    try:
        yield
    except FileNotFoundError as exc:
        if not exc.filename or Path(exc.filename).parent != C.RAW_DIR:
            raise
        pytest.exit(
            f"Missing test data: {exc.filename}. Run `make pipeline` before pytest.",
            returncode=pytest.ExitCode.TESTS_FAILED,
        )


@pytest.fixture(scope="session")
def raw():
    with require_ledger_files():
        return {
            k: pd.read_csv(C.RAW_DIR / f"{k}.csv")
            for k in [
                "vendor_invoices",
                "payments",
                "bank_transactions",
                "inventory",
                "customer_invoices",
                "vendors",
                "warehouses",
            ]
        }


@pytest.fixture(scope="session")
def recon(raw):
    with require_ledger_files():
        rf = rload()
    return reconcile(rf["invoices"], rf["payments"], rf["bank"], rf["vendors"])


@pytest.fixture(scope="session")
def controls(raw):
    with require_ledger_files():
        vf = vload()
    return run_controls(vf)


@pytest.fixture(scope="session")
def anomalies(raw):
    with require_ledger_files():
        vf = vload()
    return detect(vf)
