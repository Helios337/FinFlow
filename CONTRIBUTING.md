# Developing FinFlow

FinFlow does not accept outside contributions, so please do not open pull requests.
You are welcome to use and change your own copy under the [MIT License](LICENSE).
The rest of this guide is for the maintainer.

## Set up

To only look around, you need Docker and nothing else:

```bash
docker compose up --build
```

The dashboard is at http://localhost:8080.
It starts empty: open the example payments from the link above the input, copy them and paste them in.

To change code, install Python 3.11, Node.js 22 and Docker, the same versions CI uses.
Clone the repository, then run:

```bash
cp .env.example .env
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt ruff
npm --prefix frontend ci
make db
make pipeline
```

`make pipeline` creates the tables and the files that the tests read, so run it before the tests.
The app itself starts empty and needs only `make migrate`.
It works offline and is safe to run again.

Then start the API and the dashboard in two terminals, with the virtual environment active in the first:

```bash
make api
```

```bash
make web
```

Open http://localhost:5173.
You do not need an AI key: without one, the copilot answers a set of built-in questions.

On Windows, use [WSL 2](https://learn.microsoft.com/windows/wsl/install), because these commands need `make` and a Unix shell.

### If something goes wrong

| What you see | What to do |
|---|---|
| `FileNotFoundError` for a file in `data/raw/` when testing | Run `make pipeline` first |
| Database connection refused on port 5433 | Start Docker, then run `make db` |
| Integration tests are skipped | The database is not running: run `make db`, then `make pipeline` |
| Port 8000 or 5433 is already in use | Stop the other program using it, or a full stack left running (`docker compose stop`) |

## Find your way around

| Folder | What is in it |
|---|---|
| `python/` | The data pipeline: audit rules, reconciliation, controls and anomalies |
| `backend/` | The FastAPI app: `routers/` for endpoints, `services/` for SQL, `workflow.py` for case rules |
| `frontend/src/` | The React dashboard: `pages/`, `components/` and `lib/` |
| `sql/` | Schema, views, database roles and numbered migrations |
| `tests/` | Python tests; frontend tests sit next to the code they cover |

[docs/architecture.md](docs/architecture.md) explains how the parts fit together, and [docs/business_rules.md](docs/business_rules.md) explains the finance terms.

### Adding a spend-audit rule

1. Add its thresholds to `SPEND_AUDIT` in `python/config.py`.
2. Add its name to `RULES`, write the rule function, and call it from `audit()` in `python/spend_audit.py`.
3. Add its name in `backend/services/spend.py`.
4. Add tests in `tests/test_spend_audit.py`: one payment set that triggers it and one that does not.
5. Describe it in `README.md` and `docs/spec_v2.md`.

## Rules the code relies on

- The database schema changes only through a new numbered file in `sql/migrations/`.
  Never edit a migration that is already merged.
- The history of a case (`case_events`) is append-only.
- The copilot stays read-only.
- A table the copilot may read must be added to both `ALLOWED_TABLES` in `backend/ai/copilot.py` and `sql/readonly_role.sql`.
- Values from users are always passed to SQL as bound parameters, never pasted into the query.
- Findings explain themselves: every rule gives a plain-language reason.

## Before merging

Add or update a test when behaviour changes, and run every check that CI runs, apart from the image builds:

```bash
make check
```

`make format` fixes Python formatting for you.

## Security problems

Do not open a public issue for a security problem.
Contact the maintainer privately through their [GitHub profile](https://github.com/Helios337) instead.

Everyone taking part in issues follows the [code of conduct](CODE_OF_CONDUCT.md).
