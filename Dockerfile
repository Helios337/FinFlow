# FinFlow API and data pipeline (one image, two commands).
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt

COPY python ./python
COPY backend ./backend
COPY sql ./sql
COPY data/sample ./data/sample

# The pipeline writes generated data under data/; run as an unprivileged user.
RUN useradd --create-home --uid 10001 finflow \
    && mkdir -p data/raw data/processed excel \
    && chown -R finflow:finflow data excel
USER finflow

# The API healthcheck is defined on the api service in docker-compose.yml,
# since the pipeline runs from this same image.
EXPOSE 8000
CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
