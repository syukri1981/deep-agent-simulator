import copy
import unittest

from contract import InvalidRequest, parse_execute


class ExecuteContractTests(unittest.TestCase):
    def setUp(self):
        self.payload = {
            "contractVersion": "sandbox.v1", "requestId": "test-1",
            "principal": {"agentId": 1, "projectId": 2},
            "command": {"executable": "sha256sum", "args": ["reports/a.txt"], "cwd": "."},
            "timeoutMs": 1000, "inputs": [{"name": "reports/a.txt", "contentBase64": "aGVsbG8="}], "limits": {"maxOutputBytes": 4096, "maxArtifactBytes": 0, "maxArtifacts": 0},
        }
        self.policy = {"commands": frozenset({"sha256sum", "sh"}), "projects": frozenset({2})}

    def test_bounded_structured_request(self):
        request = parse_execute(self.payload, **self.policy)
        self.assertEqual(request.args, ("reports/a.txt",))
        self.assertEqual(request.project_id, 2)
        self.assertEqual(request.inputs, (("reports/a.txt", b"hello"),))

    def test_rejects_unapproved_fields_and_inputs(self):
        for key, value in (("args", ["a;whoami"]), ("args", ["--help"]), ("args", ["/etc/passwd"]),
                           ("args", ["../x"]), ("args", ["a\n"]), ("cwd", "/tmp"), ("cwd", "x/../y"),
                           ("executable", "sh"), ("env", {"SECRET": "not accepted"})):
            with self.subTest(key=key, value=value):
                payload = copy.deepcopy(self.payload)
                payload["command"][key] = value
                with self.assertRaisesRegex(InvalidRequest, r"^Invalid sandbox request\.$"):
                    parse_execute(payload, **self.policy)

    def test_missing_policy_and_invalid_limits_fail_closed(self):
        for key in self.policy:
            with self.assertRaises(InvalidRequest):
                parse_execute(self.payload, **{**self.policy, key: frozenset()})
        self.payload["timeoutMs"] = True
        with self.assertRaises(InvalidRequest):
            parse_execute(self.payload, **self.policy)
        self.payload["timeoutMs"] = 1000
        self.payload["limits"]["maxArtifacts"] = 1
        with self.assertRaises(InvalidRequest):
            parse_execute(self.payload, **self.policy)
        self.payload["limits"]["maxArtifacts"] = 0
        self.payload["command"]["args"] = ["reports/a.txt", "reports/a.txt"]
        with self.assertRaises(InvalidRequest):
            parse_execute(self.payload, **self.policy)
