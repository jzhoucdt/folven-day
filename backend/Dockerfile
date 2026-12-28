FROM python:3.12-slim AS dependencies

WORKDIR /build
COPY backend/pyproject.toml ./
COPY backend/app/ ./app/
RUN --mount=type=cache,target=/root/.cache/pip \
    python -m pip install --no-compile --prefix=/install .

FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    FORWARDED_ALLOW_IPS=127.0.0.1,::1,172.16.0.0/12

WORKDIR /app
RUN groupadd --gid 10001 dailyos \
    && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin dailyos \
    && install --directory --owner=10001 --group=10001 /app/files /opt/dailyos-data

COPY --from=dependencies /install/ /usr/local/
COPY backend/alembic.ini ./
COPY backend/alembic/ ./alembic/
COPY --chown=root:root --chmod=0444 LICENSE THIRD_PARTY_NOTICES.md ./

USER 10001:10001
EXPOSE 8000
CMD ["sh", "-c", "exec python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1 --proxy-headers --forwarded-allow-ips \"$FORWARDED_ALLOW_IPS\""]
