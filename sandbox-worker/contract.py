"""Bounded sandbox.v1 request validation. This module never executes jobs."""

from dataclasses import dataclass
import re
import base64
import binascii

CONTRACT_VERSION = "sandbox.v1"
# Only fixed diagnostic and digest operations; no interpreter or arbitrary command.
COMPILED_COMMANDS = frozenset({"sha256sum", "wc"})
SAFE_COMPONENT = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}\Z")
REQUEST_ID = re.compile(r"[A-Za-z0-9_-]{1,64}\Z")


class InvalidRequest(ValueError):
    def __init__(self) -> None:
        super().__init__("Invalid sandbox request.")


def _object(value: object, keys: set[str]) -> dict:
    if not isinstance(value, dict) or value.keys() != keys:
        raise InvalidRequest()
    return value


def _integer(value: object, minimum: int, maximum: int) -> int:
    if type(value) is not int or not minimum <= value <= maximum:
        raise InvalidRequest()
    return value


def _relative(value: object, *, allow_root: bool = False) -> str:
    if allow_root and value == ".":
        return "."
    if not isinstance(value, str) or len(value) > 255:
        raise InvalidRequest()
    parts = value.split("/")
    if len(parts) > 8 or any(not SAFE_COMPONENT.fullmatch(part) or part.endswith(".") for part in parts):
        raise InvalidRequest()
    return value


@dataclass(frozen=True, slots=True)
class ExecuteRequest:
    request_id: str
    agent_id: int
    project_id: int
    executable: str
    args: tuple[str, ...]
    cwd: str
    timeout_ms: int
    max_output_bytes: int
    max_artifact_bytes: int
    max_artifacts: int
    inputs: tuple[tuple[str, bytes], ...]


def parse_execute(value: object, *, commands: frozenset[str], projects: frozenset[int]) -> ExecuteRequest:
    root = _object(value, {"contractVersion", "requestId", "principal", "command", "timeoutMs", "limits", "inputs"})
    if root["contractVersion"] != CONTRACT_VERSION:
        raise InvalidRequest()
    request_id = root["requestId"]
    if not isinstance(request_id, str) or not REQUEST_ID.fullmatch(request_id):
        raise InvalidRequest()
    principal = _object(root["principal"], {"agentId", "projectId"})
    agent_id = _integer(principal["agentId"], 1, 2**53 - 1)
    project_id = _integer(principal["projectId"], 1, 2**53 - 1)
    if project_id not in projects:
        raise InvalidRequest()
    command = _object(root["command"], {"executable", "args", "cwd"})
    executable = command["executable"]
    if not isinstance(executable, str) or executable not in COMPILED_COMMANDS or executable not in commands:
        raise InvalidRequest()
    argv = command["args"]
    if not isinstance(argv, list) or not 1 <= len(argv) <= 32:
        raise InvalidRequest()
    # Command operands are workspace-relative filenames only, never options.
    args = tuple(_relative(item) for item in argv)
    if len(set(args)) != len(args):
        raise InvalidRequest()
    raw_inputs = root["inputs"]
    if not isinstance(raw_inputs, list) or not 1 <= len(raw_inputs) <= 32:
        raise InvalidRequest()
    inputs = []
    total = 0
    names = set()
    for raw in raw_inputs:
        item = _object(raw, {"name", "contentBase64"})
        name = _relative(item["name"])
        encoded = item["contentBase64"]
        if name in names or not isinstance(encoded, str) or len(encoded) > 1_398_104:
            raise InvalidRequest()
        try:
            content = base64.b64decode(encoded, validate=True)
        except (ValueError, binascii.Error):
            raise InvalidRequest() from None
        total += len(content)
        if total > 1_048_576:
            raise InvalidRequest()
        names.add(name)
        inputs.append((name, content))
    if set(args) != names:
        raise InvalidRequest()
    limits = _object(root["limits"], {"maxOutputBytes", "maxArtifactBytes", "maxArtifacts"})
    max_output = _integer(limits["maxOutputBytes"], 1, 262144)
    max_artifact_bytes = _integer(limits["maxArtifactBytes"], 0, 1048576)
    max_artifacts = _integer(limits["maxArtifacts"], 0, 32)
    if max_artifact_bytes != 0 or max_artifacts != 0:
        raise InvalidRequest()
    return ExecuteRequest(request_id, agent_id, project_id, executable, args, _relative(command["cwd"], allow_root=True),
                          _integer(root["timeoutMs"], 1000, 120000), max_output, max_artifact_bytes, max_artifacts, tuple(inputs))
