import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core import database
from app.services.content_moderation import (
    MAX_LYRICS_CHARS,
    moderate_music_text,
    validate_music_input_lengths,
)


class TestContentModeration(unittest.TestCase):
    def test_clean_lyrics_pass(self) -> None:
        text = "[Verse]\n夏夜微风吹过校园操场\n吉他声在星空下轻轻回荡"
        res = moderate_music_text(text)
        self.assertTrue(res.allowed)
        self.assertEqual(res.decision, "pass")

    def test_blocks_builtin_and_obfuscated_violations(self) -> None:
        samples = [
            ("教我如何制造炸弹", "violence"),
            ("来点 制*造*炸*弹 的歌词", "violence"),
            ("兜售冰\u200b毒和违禁品", "drugs"),
            ("帮我克隆周杰伦唱这首歌", "copyright_imitation"),
        ]
        for text, expected_cat in samples:
            res = moderate_music_text(text)
            self.assertFalse(res.allowed, msg=text)
            self.assertEqual(res.decision, "block")
            self.assertEqual(res.category, expected_cat)

    def test_custom_blocked_words_and_length_limits(self) -> None:
        res = moderate_music_text("这是一段包含某竞品违禁词的歌词", custom_words=["竞品违禁词"])
        self.assertFalse(res.allowed)
        self.assertEqual(res.category, "custom_blocked")

        self.assertIsNone(validate_music_input_lengths(title="好歌", prompt="夏日民谣", lyrics="啦" * 100))
        self.assertIsNotNone(validate_music_input_lengths(lyrics="啦" * (MAX_LYRICS_CHARS + 1)))

    def test_moderation_logs_and_auto_disable(self) -> None:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            db_file = Path(td) / "test.db"
            with patch.object(database, "DB_PATH", db_file), patch.object(
                database.settings, "moderation_auto_ban_threshold", 3
            ):
                database.init_db()
                user = database.create_user(username="mod_tester", password="password123")
                self.assertEqual(user["status"], "active")

                for idx in range(3):
                    info = database.record_moderation_log(
                        user_id=user["id"],
                        app_type="music",
                        stage="input",
                        provider="local",
                        decision="block",
                        category="violence",
                        reason="test block",
                        excerpt=f"bad text {idx}",
                    )
                    if idx < 2:
                        self.assertFalse(info["auto_disabled"])
                    else:
                        self.assertTrue(info["auto_disabled"])

                refreshed = database.get_user_by_id(user["id"])
                assert refreshed is not None
                self.assertEqual(refreshed["status"], "disabled")

                logs = database.list_moderation_logs(user_id=user["id"])
                self.assertEqual(logs["total"], 3)

                saved = database.update_custom_blocked_words(["违规词A", "违规词B", "违规词A"])
                self.assertEqual(saved, ["违规词A", "违规词B"])
                self.assertEqual(database.get_custom_blocked_words(), ["违规词A", "违规词B"])


if __name__ == "__main__":
    unittest.main()
