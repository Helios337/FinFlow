# Public demo in one container: dashboard, API and a database filled at build time.
# Every start begins from the same data, so visitors' changes never pile up.
FROM node:22-alpine AS web
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend .
RUN npm run build

FROM postgres:16-bookworm
# Debian 12 ships Python 3.11, the version CI uses.
# Package downloads use HTTPS because some networks block plain HTTP. The base
# image has no certificates, so borrow the Node image's.
COPY --from=web /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
RUN sed -i 's|http://|https://|' /etc/apt/sources.list.d/* \
    && apt-get update \
    && apt-get install -y --no-install-recommends python3-venv \
    && rm -rf /var/lib/apt/lists/*

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/venv/bin:$PATH" \
    PGDATA=/app/pgdata \
    POSTGRES_HOST=127.0.0.1 \
    POSTGRES_PORT=5432

WORKDIR /app
COPY requirements.txt .
RUN python3 -m venv /venv && pip install --no-cache-dir -r requirements.txt

COPY python ./python
COPY backend ./backend
COPY sql ./sql
COPY data/sample ./data/sample
COPY deploy ./deploy
RUN chown postgres:postgres /app /app/data
USER postgres

# The database listens inside the container only, so it needs no secrets.
RUN initdb --username=financeops --auth=trust --encoding=UTF8 --locale=C.UTF-8 >/dev/null \
    && printf "listen_addresses = '127.0.0.1'\nshared_buffers = 32MB\nmax_connections = 30\n" >> "$PGDATA/postgresql.conf" \
    && pg_ctl start -w -o "-c fsync=off" \
    && createdb -h 127.0.0.1 -U financeops financeops \
    && python python/pipeline.py --public sample --seed-demo \
    && pg_ctl stop -w -m fast \
    && rm -rf data/raw data/processed

COPY --from=web /app/dist ./web

# Render sets PORT; 10000 is its default.
EXPOSE 10000
ENTRYPOINT []
CMD ["sh", "deploy/render/start.sh"]
