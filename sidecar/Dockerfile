# RATIH Phase 1B — constrained Python DeepAgents sidecar
#
# Build context: ./sidecar. The runtime image contains only the hash-installed
# dependency set and the sidecar package. It has no database, control-plane,
# provider, approval, session, MCP, or browser credentials.
#
# Before a production-like deployment, resolve and pin the base image digest:
#   docker buildx imagetools inspect python:3.12-slim-bookworm
# The authoring sandbox cannot reach Docker Hub, so no digest is fabricated here.

FROM python:3.12-slim-bookworm AS builder

ENV PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    PYTHONDONTWRITEBYTECODE=1

WORKDIR /build
COPY requirements.lock ./
RUN python -m pip install --require-hashes --target /opt/sidecar/deps -r requirements.lock

FROM python:3.12-slim-bookworm AS runtime

# Dedicated unprivileged account. No login shell and no home directory.
RUN groupadd --system --gid 10001 sidecar \
    && useradd --system --uid 10001 --gid sidecar --no-create-home \
       --shell /usr/sbin/nologin sidecar \
    && python -m pip uninstall -y pip setuptools wheel >/dev/null 2>&1 || true

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONNOUSERSITE=1 \
    PYTHONPATH=/opt/sidecar/deps:/app \
    SIDECAR_PORT=8080

WORKDIR /app
COPY --from=builder /opt/sidecar/deps /opt/sidecar/deps
COPY app ./app

USER 10001:10001

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["python", "-m", "app.healthcheck"]

CMD ["python", "-m", "app"]