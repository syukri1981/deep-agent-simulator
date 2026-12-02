import json, sys
cfg = json.load(open(sys.argv[1]))
app = cfg["services"]["app"]
worker = cfg["services"]["sandbox-worker"]
assert "sandbox-internal" in app.get("networks", {})
assert not worker.get("ports"), "worker must not publish ports"
assert not worker.get("volumes"), "worker must not mount host or app data"
assert worker.get("read_only") is True
assert worker.get("cap_drop") == ["ALL"]
assert worker.get("security_opt") == ["no-new-privileges:true"]
assert int(worker.get("pids_limit", 0)) <= 32
assert int(str(worker.get("mem_limit", "0")).removesuffix("b")) <= 134217728
assert float(worker.get("cpus", 0)) <= 0.25
assert set(worker["networks"]) == {"sandbox-internal"}
assert set(worker.get("environment", {})) == {"SANDBOX_PORT", "SANDBOX_AUTH_KEYRING", "SANDBOX_AUTH_ACTIVE_KEY_ID", "SANDBOX_ALLOWED_PROJECTS", "SANDBOX_ALLOWED_COMMANDS", "SANDBOX_MAX_CONCURRENCY"}
assert cfg["networks"]["sandbox-internal"].get("internal") is True
assert "USER 65532:65532" in open("sandbox-worker/Dockerfile").read()
print("sandbox compose isolation assertions passed")
