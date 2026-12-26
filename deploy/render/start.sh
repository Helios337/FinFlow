#!/bin/sh
set -e
pg_ctl start -w -l /tmp/postgres.log || { cat /tmp/postgres.log; exit 1; }
# Only Render's proxy reaches this port; trusting it tells the app that visitors use HTTPS.
exec uvicorn deploy.render.app:app --host 0.0.0.0 --port "${PORT:-10000}" --proxy-headers --forwarded-allow-ips '*'
