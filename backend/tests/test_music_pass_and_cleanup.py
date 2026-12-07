import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.api import music as music_api
from app.core import database
from app.services.providers import google_lyria, minimax_music


class TestMusicPassAndCleanup(unittest.TestCase):
    def test_music_pass_lifecycle_and_concurrency(self) -> None:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            db_file = Path(td) / "test.db"
            with patch.object(database, "DB_PATH", db_file):
                database.init_db()
                codes = database.create_redeem_codes(
                    app_type="music", units=1, count=1, batch_note="蒜粒测试"
                )
                code = codes[0]["code"]

                # 1. Check pass (query does not consume)
                info = database.get_music_pass(code)
                self.assertIsNotNone(info)
                assert info is not None
                self.assertEqual(info["status"], "unused")

                # 2. Acquire pass atomically; second acquire must fail
                database.acquire_music_pass(code, "mus_task_1")
                with self.assertRaises(ValueError) as ctx:
                    database.acquire_music_pass(code, "mus_task_2")
                self.assertTrue(str(ctx.exception).startswith("CODE_IN_USE"))

                # 3. Release on failure -> returns to unused
                database.release_music_pass(code, "mus_task_1")
                info2 = database.get_music_pass(code)
                assert info2 is not None
                self.assertEqual(info2["status"], "unused")

                # 4. Acquire again and complete -> permanently used & bound to task
                database.acquire_music_pass(code, "mus_task_3")
                database.create_task(
                    "mus_task_3",
                    "music",
                    {"prompt": "雨夜咖啡馆"},
                    redeem_code=code,
                )
                database.update_task(
                    "mus_task_3",
                    status="succeeded",
                    progress=100,
                    result={
                        "title": "雨夜咖啡馆",
                        "preview_url": "/api/v1/files/outputs/mus_task_3/song.mp3",
                        "lossless_url": "/api/v1/files/outputs/mus_task_3/song.mp3",
                        "preview_format": "mp3",
                        "style_tags": "lofi jazz",
                        "lyrics": "测试歌词",
                        "instrumental": False,
                        "provider": "google_lyria",
                    },
                )
                database.complete_music_pass(code, "mus_task_3")

                final_info = database.get_music_pass(code)
                assert final_info is not None
                self.assertEqual(final_info["status"], "used")
                self.assertIsNotNone(final_info["task"])
                assert final_info["task"] is not None
                # Ensure provider name is stripped from public pass response
                self.assertNotIn("provider", final_info["task"]["result"])

                with self.assertRaises(ValueError) as ctx2:
                    database.acquire_music_pass(code, "mus_task_4")
                self.assertTrue(str(ctx2.exception).startswith("CODE_USED"))

    def test_expired_code_rejected(self) -> None:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            db_file = Path(td) / "test.db"
            with patch.object(database, "DB_PATH", db_file):
                database.init_db()
                code = database.create_redeem_codes(app_type="music", units=1, count=1)[0]["code"]
                past = (datetime.now(timezone.utc) - timedelta(days=5)).isoformat()
                with sqlite3.connect(db_file) as conn:
                    conn.execute("UPDATE redeem_codes SET expires_at = ? WHERE code = ?", (past, code))
                    conn.commit()

                info = database.get_music_pass(code)
                assert info is not None
                self.assertEqual(info["status"], "expired")
                self.assertTrue(info["expired"])

                with self.assertRaises(ValueError) as ctx:
                    database.acquire_music_pass(code, "mus_exp_1")
                self.assertTrue(str(ctx.exception).startswith("CODE_EXPIRED"))

    def test_cleanup_expired_music_assets_180_days(self) -> None:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            root = Path(td)
            db_file = root / "test.db"
            with patch.object(database, "DB_PATH", db_file):
                database.init_db()
                old_dir = root / "outputs" / "mus_old"
                new_dir = root / "outputs" / "mus_new"
                old_dir.mkdir(parents=True)
                new_dir.mkdir(parents=True)
                (old_dir / "song.mp3").write_bytes(b"1234567890")
                (new_dir / "song.mp3").write_bytes(b"abcdefghij")

                database.create_task("mus_old", "music", {"prompt": "old"})
                database.create_task("mus_new", "music", {"prompt": "new"})

                old_ts = (datetime.now(timezone.utc) - timedelta(days=185)).isoformat()
                with sqlite3.connect(db_file) as conn:
                    conn.execute("UPDATE tasks SET created_at = ? WHERE id = ?", (old_ts, "mus_old"))
                    conn.commit()

                res = database.cleanup_expired_music_assets(root, retention_days=180)
                self.assertEqual(res["purged_tasks"], 1)
                self.assertEqual(res["freed_bytes"], 10)
                self.assertFalse(old_dir.exists())
                self.assertTrue(new_dir.exists())

                old_task = database.get_task("mus_old")
                new_task = database.get_task("mus_new")
                assert old_task is not None and new_task is not None
                self.assertTrue(old_task["assets_purged"])
                self.assertFalse(new_task["assets_purged"])

    def test_no_model_names_in_user_facing_strings(self) -> None:
        # Check user-facing progress / error strings in music pipeline & providers
        for path in (
            Path(music_api.__file__),
            Path(google_lyria.__file__),
            Path(minimax_music.__file__),
        ):
            src = path.read_text(encoding="utf-8")
            for forbidden in ("on_progress(", "raise RuntimeError("):
                for line in src.splitlines():
                    if forbidden in line:
                        for brand in ("Google", "Lyria", "MiniMax", "AI Studio", "lyria-3.5"):
                            self.assertNotIn(brand, line, msg=f"{path.name}: {line}")


if __name__ == "__main__":
    unittest.main()
