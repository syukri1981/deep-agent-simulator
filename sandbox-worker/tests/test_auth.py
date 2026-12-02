import time
import unittest

from auth import AuthenticationError, SandboxAuthenticator, _b64, _sign, load_keyring


class SandboxAuthTests(unittest.TestCase):
    def test_request_and_response_binding(self):
        secret = bytes(range(32))
        keyring = load_keyring("test:" + _b64(secret))
        auth = SandboxAuthenticator(keyring, "test")
        path, body = "/v1/execute", b'{"request":"example"}'
        request, trace, nonce = "request_00000001", "trace_0000000001", "nonce_0000000001"
        stamp = str(int(time.time()))
        fields = ("sandbox.v1", "request", "POST", path, "test", request, trace, nonce, stamp)
        mac = _sign(secret, fields, body)
        headers = [(b"x-sandbox-" + key, value.encode()) for key, value in zip(
            (b"key-id", b"request-id", b"trace-id", b"nonce", b"timestamp"), ("test", request, trace, nonce, stamp))]
        headers.append((b"authorization", ("Sandbox-HMAC-SHA256 " + mac).encode()))
        for invalid_headers, invalid_body in ((headers + [(b"cookie", b"x=y")], body),
                                               (headers + [(b"X-Forwarded-Proto", b"https")], body),
                                               (headers + [(b"Origin", b"https://example.test")], body),
                                               (headers + headers[:1], body), (headers, body + b" ")):
            with self.assertRaises(AuthenticationError):
                auth.authenticate("POST", path, invalid_headers, invalid_body)
        context = auth.authenticate("POST", path, headers, body)
        with self.assertRaises(AuthenticationError):
            auth.authenticate("POST", path, headers, body)
        response = auth.sign_response(context, 200, b"{}")
        self.assertEqual(response["x-sandbox-request-id"], request)
        self.assertNotEqual(response["x-sandbox-signature"], auth.sign_response(context, 200, b"{ } ")["x-sandbox-signature"])
        self.assertNotEqual(response["x-sandbox-signature"], auth.sign_response(context, 201, b"{}")["x-sandbox-signature"])

    def test_keyring_fails_closed(self):
        key = _b64(bytes(range(32)))
        for value in ("", "bad", "x:bad", f"x:{key},x:{key}", f"x:{key},y:{key}"):
            with self.assertRaises(AuthenticationError):
                load_keyring(value)
        with self.assertRaises(AuthenticationError):
            SandboxAuthenticator(load_keyring(f"x:{key}"), "y")
