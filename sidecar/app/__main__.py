"""Run the sidecar with bounded uvicorn settings."""

from __future__ import annotations

import uvicorn

from .config import Config, ConfigError, load_config
from .main import create_app

try:
    _config = load_config()
except ConfigError:
    _config = Config(keyring={}, active_key_id="", enabled=False)

uvicorn.run(
    create_app(_config),
    host=_config.host,
    port=_config.port,
    access_log=False,
    proxy_headers=False,
    server_header=False,
    date_header=False,
    timeout_keep_alive=5,
    timeout_graceful_shutdown=5,
    limit_concurrency=32,
    backlog=64,
    h11_max_incomplete_event_size=8192,
    log_level="warning",
)
