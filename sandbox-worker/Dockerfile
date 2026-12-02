FROM python:3.12-alpine AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY auth.py contract.py runner.py server.py ./
USER 65532:65532
EXPOSE 8080
CMD ["python", "server.py"]

# CI-only target: the deployable runtime image does not contain tests/probes.
FROM runtime AS verify
COPY --chown=65532:65532 tests/ /app/tests/
COPY --chown=65532:65532 topology_probe.py /app/
