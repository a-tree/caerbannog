"""scripts/init_project.py のテスト。実行: task test:scripts

削除禁止のルールに従い、テストの作業領域は消さずに tmp/test-runs/ に残す（tmp の掃除で片付ける）。
本物のゴミ箱を汚さないよう、trash は偽物に差し替える。
"""
import importlib.util
import json
import os
import re
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

REPO = Path(__file__).resolve().parents[2]
SCRIPT = REPO / "scripts" / "init_project.py"

spec = importlib.util.spec_from_file_location("init_project", SCRIPT)
init_project = importlib.util.module_from_spec(spec)
spec.loader.exec_module(init_project)

PUSH_RULES = init_project.PUSH_RULES


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


class Workspace:
    """雛形のコピーを模した作業ディレクトリと、偽物の trash。"""

    def __init__(self):
        runs = REPO / "tmp" / "test-runs"
        runs.mkdir(parents=True, exist_ok=True)
        self.tmp = Path(tempfile.mkdtemp(dir=runs))
        self.root = self.tmp / "project"
        self.trash_dir = self.tmp / "trashed"
        self.trash_dir.mkdir()
        bindir = self.tmp / "bin"
        bindir.mkdir()
        fake = bindir / "trash"
        fake.write_text(f'#!/bin/sh\nfor p in "$@"; do mv "$p" "{self.trash_dir}/$(basename "$p").$$"; done\n')
        fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
        self.path_env = f"{bindir}:{os.environ['PATH']}"

    def make_template(self):
        r = self.root
        write(r / "CLAUDE.md", "# CLAUDE.md\n")
        write(r / "template/init/README.md", "# プロジェクト名\n")
        write(r / "template/init/docs/request.md", "# 実現したいこと\n")
        write(r / "template/init/docs/project.md", "- GitHub: {{GITHUB}}\n")
        write(r / "template/init/docs/handoff.md", "# 引き継ぎ\n")
        write(r / "template/init/docs/MEMORY.md", "# 記憶の索引\n")
        write(r / "README.md", "old readme\n")
        write(r / "docs/request.md", "old request\n")
        write(r / "docs/handoff.md", "old handoff\n")
        write(r / "docs/tasks/README.md", "tasks readme\n")
        write(r / "docs/tasks/0001-old.md", "old task\n")
        write(r / "docs/adr/0000-template.md", "adr template\n")
        write(r / "docs/adr/0001-old.md", "old adr\n")
        write(r / "docs/requirements/glossary.md", "old glossary\n")
        write(r / "docs/models/quint/spec.qnt", "old model\n")
        write(r / "docs/design/architecture.md", "old design\n")
        write(r / "schema/openapi.yaml", "old schema\n")
        write(r / "src/main.go", "old src\n")
        write(r / "tests/mbt/adapter.go", "old mbt\n")
        write(r / "docs/conventions/git.md", "keep me\n")
        write(r / ".claude/settings.json", json.dumps({
            "permissions": {"deny": ["Bash(rm *)"] + PUSH_RULES, "ask": []},
            "autoMemoryEnabled": False,
        }))
        return self

    def run_cli(self, *args, stdin=None):
        env = {**os.environ, "PATH": self.path_env}
        return subprocess.run([sys.executable, "-B", str(SCRIPT), "--root", str(self.root), *args],
                              capture_output=True, text=True, env=env, input=stdin)

    def run_confirmed(self, github):
        """TTY と確認入力を模して main() を呼ぶ。"""
        with mock.patch.dict(os.environ, {"PATH": self.path_env}), \
             mock.patch.object(init_project, "is_interactive", return_value=True), \
             mock.patch("builtins.input", return_value=self.root.name):
            return init_project.main(["--root", str(self.root), "--github", github])

    def settings(self):
        return json.loads((self.root / ".claude/settings.json").read_text())


class InitProjectTest(unittest.TestCase):
    def setUp(self):
        self.ws = Workspace().make_template()
        self.root = self.ws.root

    # --- 正常系 ---

    def test_resets_project_files_from_template(self):
        self.assertEqual(self.ws.run_confirmed("no"), 0)
        self.assertEqual((self.root / "README.md").read_text(), "# プロジェクト名\n")
        self.assertEqual((self.root / "docs/request.md").read_text(), "# 実現したいこと\n")
        self.assertEqual((self.root / "docs/handoff.md").read_text(), "# 引き継ぎ\n")
        self.assertEqual((self.root / "docs/project.md").read_text(), "- GitHub: 使わない\n")

    def test_moves_project_specific_files_to_trash(self):
        self.ws.run_confirmed("no")
        for rel in ["docs/tasks/0001-old.md", "docs/adr/0001-old.md", "docs/requirements",
                    "docs/models", "docs/design", "schema", "src", "tests/mbt"]:
            self.assertFalse((self.root / rel).exists(), rel)
        trashed = " ".join(p.name for p in self.ws.trash_dir.iterdir())
        for name in ["README.md", "0001-old.md", "requirements", "models", "design", "schema", "src", "mbt"]:
            self.assertIn(name, trashed)

    def test_keeps_template_files(self):
        self.ws.run_confirmed("no")
        self.assertTrue((self.root / "docs/tasks/README.md").exists())
        self.assertTrue((self.root / "docs/adr/0000-template.md").exists())
        self.assertEqual((self.root / "docs/conventions/git.md").read_text(), "keep me\n")

    def test_github_yes_asks_before_push(self):
        self.assertEqual(self.ws.run_confirmed("yes"), 0)
        s = self.ws.settings()
        for rule in PUSH_RULES:
            self.assertIn(rule, s["permissions"]["ask"])
            self.assertNotIn(rule, s["permissions"]["deny"])
        self.assertIn("Bash(rm *)", s["permissions"]["deny"])
        self.assertFalse(s["autoMemoryEnabled"])
        self.assertEqual((self.root / "docs/project.md").read_text(), "- GitHub: 使う\n")

    def test_github_no_denies_push(self):
        self.ws.run_confirmed("yes")
        self.ws.run_confirmed("no")
        s = self.ws.settings()
        for rule in PUSH_RULES:
            self.assertIn(rule, s["permissions"]["deny"])
            self.assertNotIn(rule, s["permissions"]["ask"])
        self.assertEqual(s["permissions"]["deny"].count("Bash(git push *)"), 1)

    def test_dry_run_changes_nothing_and_needs_no_tty(self):
        r = self.ws.run_cli("--github", "no", "--dry-run")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("src", r.stdout)
        self.assertEqual((self.root / "README.md").read_text(), "old readme\n")
        self.assertTrue((self.root / "src/main.go").exists())
        self.assertEqual(list(self.ws.trash_dir.iterdir()), [])

    # --- 誤実行の防止 ---

    def assert_untouched(self):
        self.assertEqual((self.root / "README.md").read_text(), "old readme\n")
        self.assertTrue((self.root / "src/main.go").exists())
        self.assertEqual(list(self.ws.trash_dir.iterdir()), [])

    def test_refuses_without_tty(self):
        r = self.ws.run_cli("--github", "no", stdin=self.root.name + "\n")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("端末", r.stderr)
        self.assert_untouched()

    def test_refuses_when_confirmation_does_not_match(self):
        with mock.patch.dict(os.environ, {"PATH": self.ws.path_env}), \
             mock.patch.object(init_project, "is_interactive", return_value=True), \
             mock.patch("builtins.input", return_value="wrong-name"):
            code = init_project.main(["--root", str(self.root), "--github", "no"])
        self.assertNotEqual(code, 0)
        self.assert_untouched()

    def test_refuses_directory_that_is_not_a_template(self):
        (self.root / "template").rename(self.root / "not-template")
        r = self.ws.run_cli("--github", "no", "--dry-run")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("雛形", r.stderr)
        self.assertNotEqual(self.ws.run_confirmed("no"), 0)
        self.assert_untouched()

    def test_refuses_git_repository(self):
        (self.root / ".git").mkdir()
        self.assertNotEqual(self.ws.run_confirmed("no"), 0)
        self.assert_untouched()

    def test_rejects_invalid_github_value(self):
        r = self.ws.run_cli("--github", "maybe")
        self.assertNotEqual(r.returncode, 0)
        self.assert_untouched()

    def test_default_root_is_the_template_containing_the_script(self):
        self.assertEqual(init_project.default_root(), REPO)


class TemplateDocConsistencyTest(unittest.TestCase):
    """docs/template.md の分類表とスクリプトの対象が一致していること（SSOT の同期）。"""

    @staticmethod
    def table_row(label):
        text = (REPO / "docs/template.md").read_text(encoding="utf-8")
        row = next(line for line in text.splitlines() if line.startswith(f"| {label} |"))
        cell = row.split("|")[2]
        return set(re.findall(r"`([^`]+)`", cell))

    def test_project_specific_row_matches_script(self):
        self.assertEqual(self.table_row("前のプロジェクト固有"),
                         {label for _, label in init_project.PROJECT_SPECIFIC})

    def test_reset_row_matches_template_init(self):
        template_root = REPO / "template" / "init"
        files = {p.relative_to(template_root).as_posix()
                 for p in template_root.rglob("*") if p.is_file()}
        self.assertEqual(self.table_row("初期版に戻す"), files)


if __name__ == "__main__":
    unittest.main()
