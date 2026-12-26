#!/bin/sh
set -e
pg_ctl start -w -l /tmp/postgres.log || { cat /tmp/postgres.log; exit 1; }
psql -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U financeops -d financeops -f deploy/render/freshen.sql
exec uvicorn deploy.render.app:app --host 0.0.0.0 --port "${PORT:-10000}" --proxy-headers
