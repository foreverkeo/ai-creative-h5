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
from app.services import lyrics_prep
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

    def test_recover_stale_music_passes_on_restart_and_timeout(self) -> None:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            db_file = Path(td) / "test.db"
            with patch.object(database, "DB_PATH", db_file):
                database.init_db()
                codes = database.create_redeem_codes(app_type="music", units=1, count=3)
                c_stuck, c_done, c_fresh = [c["code"] for c in codes]

                # 1. 卡在 queued 的任务
                database.acquire_music_pass(c_stuck, "mus_stuck")
                database.create_task("mus_stuck", "music", {"prompt": "卡住测试"}, redeem_code=c_stuck)

                # 2. 任务已 succeeded 但兑换码仍停留在 in_use（进程在最后一步崩溃）
                database.acquire_music_pass(c_done, "mus_done")
                database.create_task("mus_done", "music", {"prompt": "已完成测试"}, redeem_code=c_done)
                database.update_task(
                    "mus_done",
                    status="succeeded",
                    progress=100,
                    result={"title": "完成曲", "preview_url": "/api/v1/files/outputs/mus_done/song.mp3"},
                )

                # 3. 刚提交的活跃任务（不应被 max_age_minutes=15 的看门狗误伤）
                database.acquire_music_pass(c_fresh, "mus_fresh")
                database.create_task("mus_fresh", "music", {"prompt": "正常生成中"}, redeem_code=c_fresh)

                # 先测试看门狗（max_age_minutes=15）：仅 c_done 应被补齐为 used，c_stuck/c_fresh 都还年轻不应误释放
                wd_res = database.recover_stale_music_passes(max_age_minutes=15)
                self.assertEqual(wd_res["reconciled_used"], 1)
                self.assertEqual(wd_res["released_unused"], 0)
                self.assertEqual(database.get_music_pass(c_done)["status"], "used")  # type: ignore[index]
                self.assertEqual(database.get_music_pass(c_fresh)["status"], "in_use")  # type: ignore[index]

                # 将 mus_stuck 伪造为 20 分钟前，再次跑看门狗应释放 c_stuck 但保留 c_fresh
                old_ts = (datetime.now(timezone.utc) - timedelta(minutes=20)).isoformat()
                with sqlite3.connect(db_file) as conn:
                    conn.execute("UPDATE tasks SET updated_at = ? WHERE id = ?", (old_ts, "mus_stuck"))
                    conn.commit()
                wd_res2 = database.recover_stale_music_passes(max_age_minutes=15)
                self.assertEqual(wd_res2["released_unused"], 1)
                self.assertEqual(database.get_music_pass(c_stuck)["status"], "unused")  # type: ignore[index]
                self.assertEqual(database.get_task("mus_stuck")["status"], "failed")  # type: ignore[index]
                self.assertEqual(database.get_music_pass(c_fresh)["status"], "in_use")  # type: ignore[index]

                # 模拟重启全量恢复（max_age_minutes=None）：连同 c_fresh 一并释放
                boot_res = database.recover_stale_music_passes(max_age_minutes=None)
                self.assertEqual(boot_res["released_unused"], 1)
                self.assertEqual(database.get_music_pass(c_fresh)["status"], "unused")  # type: ignore[index]
                self.assertEqual(database.get_task("mus_fresh")["status"], "failed")  # type: ignore[index]

    def test_force_release_music_pass_and_export_ledger(self) -> None:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
            db_file = Path(td) / "test.db"
            with patch.object(database, "DB_PATH", db_file):
                database.init_db()
                codes = database.create_redeem_codes(
                    app_type="music", units=1, count=2, batch_note="批次A"
                )
                c1, c2 = codes[0]["code"], codes[1]["code"]

                # 未使用状态不能手动释放
                self.assertFalse(database.force_release_music_pass(c1))

                database.acquire_music_pass(c1, "mus_rel_1")
                database.create_task("mus_rel_1", "music", {"prompt": "释放测试"}, redeem_code=c1)
                self.assertTrue(database.force_release_music_pass(c1))
                self.assertEqual(database.get_music_pass(c1)["status"], "unused")  # type: ignore[index]
                self.assertEqual(database.get_task("mus_rel_1")["status"], "failed")  # type: ignore[index]

                # 让 c2 走完一次核销，校验全量台账导出
                database.acquire_music_pass(c2, "mus_exp_2")
                database.create_task("mus_exp_2", "music", {"title": "夜航船", "prompt": "夜航"}, redeem_code=c2)
                database.update_task(
                    "mus_exp_2",
                    status="succeeded",
                    progress=100,
                    result={"title": "夜航船", "preview_url": "/api/v1/files/outputs/mus_exp_2/song.mp3"},
                )
                database.complete_music_pass(c2, "mus_exp_2")

                ledger_all = database.export_redeem_codes_ledger(app_type="music", batch_note="批次A")
                self.assertEqual(len(ledger_all), 2)
                used_rows = [r for r in ledger_all if r["code"] == c2]
                self.assertEqual(len(used_rows), 1)
                self.assertEqual(used_rows[0]["status"], "used")
                self.assertEqual(used_rows[0]["task_title"], "夜航船")
                self.assertEqual(used_rows[0]["preview_url"], "/api/v1/files/outputs/mus_exp_2/song.mp3")

                only_unused = database.export_redeem_codes_ledger(app_type="music", status="unused")
                self.assertEqual([r["code"] for r in only_unused], [c1])

    def test_mandarin_vocal_hints_injection(self) -> None:
        hint = lyrics_prep.MANDARIN_VOCAL_HINTS

        # 中文人声提示词自动注入头部指令
        zh_input = google_lyria.build_lyria_input(
            mode="simple",
            prompt="雨夜咖啡馆的慵懒爵士抒情歌",
            style_tags="",
            lyrics="",
            instrumental=False,
        )
        self.assertTrue(zh_input.startswith(hint))
        self.assertIn("雨夜咖啡馆的慵懒爵士抒情歌", zh_input)

        # 纯英文提示词不注入国语指令
        en_input = google_lyria.build_lyria_input(
            mode="simple",
            prompt="Upbeat synthwave night drive track",
            style_tags="",
            lyrics="",
            instrumental=False,
        )
        self.assertNotIn("Mandarin Chinese vocals", en_input)

        # 纯器乐模式不注入人声指令
        inst_input = google_lyria.build_lyria_input(
            mode="simple",
            prompt="雨夜咖啡馆的慵懒爵士纯音乐",
            style_tags="",
            lyrics="",
            instrumental=True,
        )
        self.assertNotIn("Mandarin Chinese vocals", inst_input)
        self.assertIn("Instrumental track only, no vocals.", inst_input)

        # 幂等去重：已包含提示词时不重复拼接
        already = f"{hint}. 雨夜咖啡馆的慵懒爵士抒情歌"
        deduped = lyrics_prep.inject_mandarin_vocal_hints(already, instrumental=False)
        self.assertEqual(deduped.count(hint), 1)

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
