"""guard-bash hook のテスト。実行: task test:hooks

hook の約束（docs/conventions/safety.md）:
- 削除系コマンド → 終了コード 2（止める）
- 作業内容が消える git 操作 → 終了コード 0 で permissionDecision "ask" の JSON を出す（確認を求める）
- それ以外 → 終了コード 0、出力なし
- 入力が壊れている・想定外の形・hook 内部の例外 → 終了コード 2（故障時は止める側に倒す）
"""
import json
import subprocess
import sys
import unittest
from pathlib import Path

HOOK = Path(__file__).resolve().parents[2] / ".claude" / "hooks" / "guard_bash.py"


def run_raw(stdin: str) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, "-B", str(HOOK)], input=stdin,
                          capture_output=True, text=True)


def run_hook(command, tool_name="Bash") -> subprocess.CompletedProcess:
    payload = {"tool_name": tool_name, "tool_input": {"command": command}}
    return run_raw(json.dumps(payload))


BLOCKED = [
    "rm foo",
    "rm -rf build",
    "cd src && rm x.txt",
    "ls; rm a",
    "/bin/rm a",
    "command rm a",
    "sudo rm -r /x",
    "\\rm a",
    "xargs rm < list",
    "find . -name '*.o' -exec rm {} +",
    "find . -name '*.o' -delete",
    "rmdir empty",
    "unlink a",
    "shred -u a",
    "sh -c 'rm a'",
    'bash -c "rm -f a"',
    "git clean -fdx",
    "git -C . clean -f",
    "python3 -c 'import os; os.remove(\"a\")'",
    "python3 -c 'import shutil; shutil.rmtree(\"d\")'",
    "python3 -c 'from pathlib import Path; Path(\"a\").unlink()'",
    "perl -e 'unlink \"a\"'",
    # GNU 版（Homebrew の coreutils / findutils）
    "grm a",
    "/opt/homebrew/bin/grm -rf a",
    "grmdir d",
    "gunlink a",
    "gshred a",
    "gfind . -delete",
    # 変数経由
    "x=rm; $x a",
    "${RM:-rm} a",
]

ASK = [
    "git reset --hard",
    "git reset --hard HEAD~1",
    "cd src && git reset --hard",
    "git -C . reset --hard",
    "git checkout -- .",
    "git checkout -- src/a.py",
    "git checkout .",
    "git checkout -f main",
    "git switch -f main",
    "git switch --discard-changes main",
    "git restore .",
    "git restore src/a.py",
    "git restore --staged --worktree a",
    "git stash drop",
    "git stash clear",
    "git branch -D old",
    "git branch --delete --force old",
    "git worktree remove ../wt",
    "truncate -s 0 a.log",
]

ALLOWED = [
    "trash foo",
    "ls -la",
    "git status",
    "git commit -F tmp/msg.txt",
    "grep -rn form src",
    "npm run build",
    "echo firmware",
    "task alloy",
    "docker run --rm image quint typecheck spec.qnt",
    "git checkout main",
    "git checkout -b task/0001-x",
    "git switch -c task/0001-x",
    "git reset HEAD a.txt",
    "git reset --soft HEAD~1",
    "git restore --staged a.txt",
    "git stash",
    "git stash pop",
    "git branch -d merged",
    "git merge --no-ff task/0001-x",
]

MALFORMED = [
    "not json",
    "",
    "[]",
    '{"tool_name": "Bash", "tool_input": "rm a"}',
    '{"tool_name": "Bash", "tool_input": {"command": null}}',
    '{"tool_name": "Bash", "tool_input": {"command": ["rm", "a"]}}',
    '{"tool_name": "Bash"}',
]


class GuardBashTest(unittest.TestCase):
    def test_blocked(self):
        for cmd in BLOCKED:
            with self.subTest(cmd=cmd):
                r = run_hook(cmd)
                self.assertEqual(r.returncode, 2, f"止めるべき: {cmd}")
                self.assertIn("trash", r.stderr)

    def test_ask(self):
        for cmd in ASK:
            with self.subTest(cmd=cmd):
                r = run_hook(cmd)
                self.assertEqual(r.returncode, 0, f"確認を求めるべき: {cmd} / {r.stderr}")
                out = json.loads(r.stdout)["hookSpecificOutput"]
                self.assertEqual(out["hookEventName"], "PreToolUse")
                self.assertEqual(out["permissionDecision"], "ask")
                self.assertTrue(out["permissionDecisionReason"])

    def test_blocked_wins_over_ask(self):
        r = run_hook("git reset --hard && rm a")
        self.assertEqual(r.returncode, 2)

    def test_allowed(self):
        for cmd in ALLOWED:
            with self.subTest(cmd=cmd):
                r = run_hook(cmd)
                self.assertEqual(r.returncode, 0, f"通すべき: {cmd} / {r.stderr}")
                self.assertEqual(r.stdout.strip(), "", f"確認不要のはず: {cmd}")

    def test_malformed_input_fails_closed(self):
        for stdin in MALFORMED:
            with self.subTest(stdin=stdin):
                r = run_raw(stdin)
                self.assertEqual(r.returncode, 2, f"故障時は止めるべき: {stdin!r}")

    def test_tool_name_is_case_insensitive(self):
        self.assertEqual(run_hook("rm a", tool_name="bash").returncode, 2)

    def test_non_bash_tool_is_ignored(self):
        payload = {"tool_name": "Read", "tool_input": {"file_path": "rm"}}
        self.assertEqual(run_raw(json.dumps(payload)).returncode, 0)


if __name__ == "__main__":
    unittest.main()
