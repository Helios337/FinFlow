# AI Guardrails - Finance Operations Copilot

The copilot is an **analysis assistant** that can only read.
The model has one tool, `run_sql`, and every query it writes is **validated, read-only SQL**.

## Pipeline
```
question → LLM ⇄ run_sql (VALIDATE → Postgres, read-only → rows) → answer + rows of the query it picked
```

## Guardrails (enforced in `backend/ai/copilot.py`)
1. **Read-only** - the copilot connects as the `financeops_ro` role (created
   by `sql/readonly_role.sql`, applied by `python/migrate.py`), separate from
   the API's workflow role, and runs every query in a read-only transaction
   with a 5-second statement timeout and a 200-row cap; no writes possible.
   The role is granted SELECT on the allowlisted tables and views only, so
   PostgreSQL itself refuses any other application table, such as `app_users`.
   Row-level security shows it only the data and cases of the
   visitor who asks.
2. **SELECT-only** - generated SQL must start with `SELECT`.
3. **Forbidden keywords** - `INSERT/UPDATE/DELETE/DROP/ALTER/TRUNCATE/CREATE/
   GRANT/MERGE/EXEC/EXECUTE/PG_SLEEP/SLEEP` are blocked, and so are functions
   that run SQL held in a string (`query_to_xml` and its relatives, `ts_stat`,
   `ts_rewrite`) and `set_config`, which could select another workspace.
4. **FROM clause required** - statement-less function calls such as
   `SELECT pg_sleep(10)` are rejected.
5. **Table allowlist** - the query is parsed with `sqlglot`, and every table it
   references must be a known analytics table or view. This covers comma joins,
   subqueries, set operations, and quoted or schema-qualified names (`public`
   is the only schema accepted). CTEs (`WITH`), functions used as tables, such
   as `generate_series`, and SQL that cannot be parsed are rejected.
6. **Checkable figures** - the model is told to take every figure from a query
   result, but it writes the answer itself and can make mistakes.
   So the app shows the rows and the queries with each answer.
7. **Data is not instructions** - the model is told to ignore instructions found in query results.
   If it followed one anyway, it could still only read the same visitor's data.
8. **Limits** - at most 6 model calls and 50 seconds per question, 50 rows per query sent to the model, and the last 6 answers as context.
   Each visitor can ask 15 questions in total (`LIMIT` in `backend/services/questions.py`).
   Questions the model does not answer are not counted.
   A visitor is a browser: without sign-in, someone who clears the cookie and analyzes data again starts over.
9. **Human review for actions** - the copilot never initiates payments or
   changes; it only reports.
10. **Graceful fallback** - without an API key, or when the model fails, a rule-based stub
    answers the common questions without an LLM.
    The cause is logged on the server and not shown to the visitor.

## Validation function
`validate_sql(sql) -> (ok, error)`. Checks SELECT-only, forbidden keywords, a
required FROM clause, and the table allowlist.

The allowlist exists in two places: `ALLOWED_TABLES` in `backend/ai/copilot.py`
and the grants in `sql/readonly_role.sql`. To expose a new table, add it to both
and run `python python/migrate.py`; an integration test fails if they differ.
Running `migrate.py` also removes the wider access from databases created before
the grants were limited.

## Example
Q: "Which vendors have the most duplicate payments?"
→ SQL against `audit_findings` grouped by vendor, filtered to rules SA1 and
  SA2, ordered by exposure.
→ Returns verified rows + plain-English explanation.

## Notes for deployment
- Store `OPENROUTER_API_KEY` in `.env` (gitignored).
  Any other OpenAI-compatible endpoint works via `OPENAI_API_KEY` and `OPENAI_BASE_URL`, if its model supports tool calls.
- On a public site every visitor's question is paid by this key, so give it a credit limit.
