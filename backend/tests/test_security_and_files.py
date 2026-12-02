import base64
import hashlib
import hmac
import json
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from fastapi import HTTPException
from starlette.requests import Request

from app.api import files as files_api
from app.core import security


def _make_request(range_header: str | None = None) -> Request:
    headers = []
    if range_header is not None:
        headers.append((b"range", range_header.encode("latin-1")))
    return Request({"type": "http", "method": "GET", "path": "/", "headers": headers})


class TestFilesSecurity(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name).resolve()
        (self.root / "uploads" / "t1").mkdir(parents=True)
        (self.root / "outputs" / "t1").mkdir(parents=True)
        (self.root / ".secret_key").write_text("top-secret-key", encoding="utf-8")
        (self.root / "tasks.db").write_bytes(b"sqlite-data")
        (self.root / "uploads" / "t1" / "front.png").write_bytes(b"\x89PNG\r\n\x1a\n1234")
        (self.root / "uploads" / "t1" / "evil.py").write_text("print(1)", encoding="utf-8")
        (self.root / "uploads" / "t1" / ".hidden.png").write_bytes(b"abc")
        (self.root / "outputs" / "t1" / "empty.glb").write_bytes(b"")

        # Sibling dir with matching prefix to test prefix-bypass bug
        self.sibling = Path(str(self.root) + "_evil")
        self.sibling.mkdir(exist_ok=True)
        (self.sibling / "leak.png").write_bytes(b"secret")

    def tearDown(self) -> None:
        if self.sibling.exists():
            for p in self.sibling.rglob("*"):
                if p.is_file():
                    p.unlink()
            self.sibling.rmdir()
        self._tmp.cleanup()

    def test_blocks_secret_key_and_db_and_traversal(self) -> None:
        with patch.object(files_api, "STORAGE_ROOT", self.root):
            for bad_path in (
                ".secret_key",
                "tasks.db",
                "../" + self.sibling.name + "/leak.png",
                "uploads/t1/.hidden.png",
            ):
                with self.assertRaises(HTTPException) as ctx:
                    files_api.serve_file(bad_path, _make_request())
                self.assertEqual(ctx.exception.status_code, 404, msg=bad_path)

            with self.assertRaises(HTTPException) as ctx:
                files_api.serve_file("uploads/t1/evil.py", _make_request())
            self.assertEqual(ctx.exception.status_code, 403)

    def test_allows_valid_media_and_handles_empty_file_range(self) -> None:
        with patch.object(files_api, "STORAGE_ROOT", self.root):
            resp = files_api.serve_file("uploads/t1/front.png", _make_request())
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(resp.media_type, "image/png")

            empty_ok = files_api.serve_file("outputs/t1/empty.glb", _make_request())
            self.assertEqual(empty_ok.status_code, 200)
            self.assertEqual(empty_ok.headers.get("content-length"), "0")

            with self.assertRaises(HTTPException) as ctx:
                files_api.serve_file("outputs/t1/empty.glb", _make_request("bytes=0-"))
            self.assertEqual(ctx.exception.status_code, 416)


class TestJwtSecurity(unittest.TestCase):
    def setUp(self) -> None:
        security.get_secret_key.cache_clear()

    def tearDown(self) -> None:
        security.get_secret_key.cache_clear()

    def test_valid_and_invalid_tokens(self) -> None:
        with patch.object(security.settings, "auth_secret_key", "unit-test-secret-key-123456"):
            token = security.create_access_token("usr_1", "user", expire_hours=1, token_version=2)
            payload = security.decode_access_token(token)
            self.assertIsNotNone(payload)
            assert payload is not None
            self.assertEqual(payload["sub"], "usr_1")
            self.assertEqual(payload["tv"], 2)

            # Tampered payload
            h, p, s = token.split(".")
            tampered_payload = base64.urlsafe_b64encode(
                json.dumps({"sub": "usr_1", "role": "admin", "exp": int(time.time()) + 3600}).encode()
            ).rstrip(b"=").decode()
            self.assertIsNone(security.decode_access_token(f"{h}.{tampered_payload}.{s}"))

            # Wrong alg header (even with matching HMAC)
            none_h = base64.urlsafe_b64encode(json.dumps({"alg": "none", "typ": "JWT"}).encode()).rstrip(b"=").decode()
            signing_input = f"{none_h}.{p}"
            fake_sig = base64.urlsafe_b64encode(
                hmac.new(security.get_secret_key(), signing_input.encode("ascii"), hashlib.sha256).digest()
            ).rstrip(b"=").decode()
            self.assertIsNone(security.decode_access_token(f"{signing_input}.{fake_sig}"))

            # Expired token
            exp_p = base64.urlsafe_b64encode(
                json.dumps({"sub": "usr_1", "role": "user", "exp": int(time.time()) - 10}).encode()
            ).rstrip(b"=").decode()
            exp_input = f"{h}.{exp_p}"
            exp_sig = base64.urlsafe_b64encode(
                hmac.new(security.get_secret_key(), exp_input.encode("ascii"), hashlib.sha256).digest()
            ).rstrip(b"=").decode()
            self.assertIsNone(security.decode_access_token(f"{exp_input}.{exp_sig}"))

            # Empty sub
            empty_sub_p = base64.urlsafe_b64encode(
                json.dumps({"sub": "", "role": "user", "exp": int(time.time()) + 3600}).encode()
            ).rstrip(b"=").decode()
            es_input = f"{h}.{empty_sub_p}"
            es_sig = base64.urlsafe_b64encode(
                hmac.new(security.get_secret_key(), es_input.encode("ascii"), hashlib.sha256).digest()
            ).rstrip(b"=").decode()
            self.assertIsNone(security.decode_access_token(f"{es_input}.{es_sig}"))


if __name__ == "__main__":
    unittest.main()
