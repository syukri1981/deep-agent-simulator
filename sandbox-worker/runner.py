"""Run fixed file inspection operations without starting a shell or child process."""

import hashlib
import os
import stat
import tempfile
from threading import Event
import time
from pathlib import Path

from contract import ExecuteRequest

_MAX_INPUT = 1_048_576
_MAX_STREAM = 65536


def _open_operand(root: Path, cwd: str, operand: str) -> int:
    parts = (operand if cwd == "." else f"{cwd}/{operand}").split("/")
    if any(part in {"", ".", ".."} for part in parts):
        raise ValueError("Invalid operand.")
    directory = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        for part in parts[:-1]:
            next_dir = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory)
            os.close(directory)
            directory = next_dir
        fd = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
        try:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > _MAX_INPUT:
                raise ValueError("Invalid operand.")
            return fd
        except BaseException:
            os.close(fd)
            raise
    finally:
        os.close(directory)


def inspect_files(request: ExecuteRequest, workspace: Path, cancelled: Event, deadline: float) -> tuple[str, bytes]:
    output = bytearray()
    if request.executable not in {"sha256sum", "wc"}:
        return "failed", b""
    for operand in request.args:
        if cancelled.is_set():
            return "cancelled", bytes(output)
        if time.monotonic() >= deadline:
            return "timed_out", bytes(output)
        try:
            with os.fdopen(_open_operand(workspace, request.cwd, operand), "rb") as handle:
                digest = hashlib.sha256()
                lines = words = size = 0
                in_word = False
                while True:
                    if cancelled.is_set():
                        return "cancelled", bytes(output)
                    if time.monotonic() >= deadline:
                        return "timed_out", bytes(output)
                    chunk = handle.read(16384)
                    if not chunk:
                        break
                    size += len(chunk)
                    if size > _MAX_INPUT:
                        return "failed", bytes(output)
                    if request.executable == "sha256sum":
                        digest.update(chunk)
                    else:
                        lines += chunk.count(b"\n")
                        for byte in chunk:
                            if byte in b" \t\n\r\v\f":
                                in_word = False
                            elif not in_word:
                                words += 1
                                in_word = True
                result = digest.hexdigest() if request.executable == "sha256sum" else f"{lines} {words} {size}"
                output.extend(f"{result}  {operand}\n".encode("ascii"))
        except (OSError, ValueError):
            return "failed", bytes(output)
    return "succeeded", bytes(output)


def run_job(request: ExecuteRequest, workspace_root: Path, cancelled: Event) -> dict:
    started = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="job-", dir=workspace_root) as directory:
        workspace = Path(directory)
        try:
            for name, content in request.inputs:
                target = workspace
                if request.cwd != ".":
                    for part in request.cwd.split("/"):
                        target = target / part
                        target.mkdir(mode=0o700, exist_ok=True)
                parts = name.split("/")
                for part in parts[:-1]:
                    target = target / part
                    target.mkdir(mode=0o700, exist_ok=True)
                fd = os.open(target / parts[-1], os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o400)
                with os.fdopen(fd, "wb") as staged:
                    staged.write(content)
            status, stdout = inspect_files(request, workspace, cancelled, started + request.timeout_ms / 1000)
        except OSError:
            status, stdout = "failed", b""
    limit = min(_MAX_STREAM, request.max_output_bytes)
    stderr = b"Workspace operand unavailable." if status == "failed" else b""
    return {"status": status, "exitCode": 0 if status == "succeeded" else 1 if status == "failed" else None,
            "signal": None, "stdout": stdout[:limit].decode("ascii"), "stderr": stderr[:limit].decode("ascii"),
            "truncated": {"stdout": len(stdout) > limit, "stderr": len(stderr) > limit},
            "durationMs": int((time.monotonic() - started) * 1000), "artifacts": [],
            "workspace": {"id": workspace.name, "cleanedUp": True}}
