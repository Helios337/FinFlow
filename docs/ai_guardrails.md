# AI Guardrails - Finance Operations Copilot

The copilot is an **analysis assistant**, never an autonomous agent. It answers
business questions by translating them into **validated, read-only SQL**.

## Pipeline
```
question → LLM → SQL → VALIDATE → Postgres (read-only) → verified rows → LLM explanation
```

## Guardrails (enforced in `backend/ai/copilot.py`)
1. **Read-only** - the copilot connects as the `financeops_ro` role (created
   by `sql/readonly_role.sql`, applied by `python/migrate.py`), separate from
   the API's workflow role, and runs every query in a read-only transaction
   with a 5-second statement timeout and a 200-row cap; no writes possible.
   The role is granted SELECT on the allowlisted tables and views only, so
   PostgreSQL itself refuses any other application table, such as `app_users`.
2. **SELECT-only** - generated SQL must start with `SELECT`.
3. **Forbidden keywords** - `INSERT/UPDATE/DELETE/DROP/ALTER/TRUNCATE/CREATE/
   GRANT/MERGE/EXEC/EXECUTE/PG_SLEEP/SLEEP` are blocked, and so are functions
   that run SQL held in a string (`query_to_xml` and its relatives, `ts_stat`,
   `ts_rewrite`).
4. **FROM clause required** - statement-less function calls such as
   `SELECT pg_sleep(10)` are rejected.
5. **Table allowlist** - the query is parsed with `sqlglot`, and every table it
   references must be a known analytics table or view. This covers comma joins,
   subqueries, set operations, and quoted or schema-qualified names (`public`
   is the only schema accepted). CTEs (`WITH`), functions used as tables, such
   as `generate_series`, and SQL that cannot be parsed are rejected.
6. **No fabricated numbers** - all figures come from SQL/Python aggregation,
   never from the LLM. The LLM only explains returned rows.
7. **Human review for actions** - the copilot never initiates payments or
   changes; it only reports.
8. **Graceful fallback** - if no API key is configured, a rule-based stub
   answers the common portfolio questions without an LLM.

## Validation function
`validate_sql(sql) -> (ok, error)`. Checks SELECT-only, forbidden keywords, a
required FROM clause, and the table allowlist.

The allowlist exists in two places: `ALLOWED_TABLES` in `backend/ai/copilot.py`
and the grants in `sql/readonly_role.sql`. To expose a new table, add it to both
and run `python python/migrate.py`; an integration test fails if they differ.
Running `migrate.py` also removes the wider access from databases created before
the grants were limited.

## Example
Q: "Which vendors have the highest outstanding payments?"
→ SQL against `v_vendor_invoices_inr` grouped by vendor, filtered to
  unmatched invoices, ordered by payable INR.
→ Returns verified rows + plain-English explanation.

## Notes for deployment
- Store `OPENAI_API_KEY` in `.env` (gitignored). Any OpenAI-compatible
  endpoint works via `OPENAI_BASE_URL`.
- Keep the model temperature at 0 for deterministic SQL.
