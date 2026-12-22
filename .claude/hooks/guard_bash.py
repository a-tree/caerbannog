#!/usr/bin/env python3
"""PreToolUse hook: 削除系コマンドを止め、作業内容が消える git 操作には確認を求める。

settings.json の permissions は「コマンドの先頭一致」なので、別名・サブシェル・
スクリプト経由の操作をすり抜けやすい。この hook はコマンド文字列全体を調べる。

- 削除系の語が1つでもあれば止める（終了コード 2）。誤検知は許容する
- 作業内容が消える git 操作などには確認を求める（permissionDecision: ask）
- 入力が壊れている・想定外の形・hook 内部の例外では止める（故障時は止める側に倒す）

ルールの SSOT: docs/conventions/safety.md / 限界と誤検知: docs/conventions/cautions.md
テスト: tests/hooks/test_guard_bash.py（task test:hooks）
"""
import json
import re
import sys

# コマンドの区切り・引用・サブシェル・代入・パス区切りの直後（または先頭）に現れる語を「コマンド」とみなす。
# `-` の直後は対象外（docker run --rm を止めないため）。ただし ${X:-rm} の `:-` は対象にする。
_START = r"(?:^|:-|[\s;&|(){}`'\"$\\/=:])"
_END = r"(?=$|[\s;&|(){}`'\"])"

BLOCK_PATTERNS = [
    (_START + r"g?(?:rm|rmdir|unlink|shred|srm)" + _END, "rm / rmdir / unlink / shred（GNU 版を含む）"),
    (r"\bg?find\b.*\s-delete\b", "find -delete"),
    (r"\bgit\b(?:\s+-C\s+\S+)?\s+clean\b", "git clean"),
    (r"\bos\.(?:remove|unlink|rmdir|removedirs)\b", "os.remove などのファイル削除"),
    (r"\bshutil\.rmtree\b", "shutil.rmtree"),
    (r"\.unlink\s*\(", "Path.unlink"),
    (r"\bunlink\b", "unlink"),
]

# git の前置オプション（-C <path>、-c <k=v>、--git-dir=... など）を許す
_GIT = r"\bgit\b(?:\s+-[cC]\s+\S+|\s+--[\w-]+(?:=\S+)?)*\s+"
_ARGS = r"[^;&|\n]*"  # 同じコマンド内の引数（区切りまで）
_OPT_END = r"(?=$|[\s;&|\n])"

ASK_PATTERNS = [
    (_GIT + r"reset\b" + _ARGS + r"\s--hard\b", "git reset --hard（未コミットの変更が消える）"),
    (_GIT + r"checkout\b" + _ARGS + r"\s(?:--|\.|-f|--force)" + _OPT_END, "git checkout -- / . / -f（変更が消える）"),
    (_GIT + r"switch\b" + _ARGS + r"\s(?:-f|--force|--discard-changes)" + _OPT_END, "git switch -f（変更が消える）"),
    (_GIT + r"stash\s+(?:drop|clear)\b", "git stash drop / clear（退避した変更が消える）"),
    (_GIT + r"branch\b" + _ARGS + r"\s(?:-D|-[a-zA-Z]*D[a-zA-Z]*)" + _OPT_END, "git branch -D（未マージのブランチが消える）"),
    (_GIT + r"branch\b" + _ARGS + r"\s--delete\b" + _ARGS + r"\s--force\b", "git branch --delete --force"),
    (_GIT + r"worktree\s+remove\b", "git worktree remove"),
    (r"(?:^|[\s;&|(])truncate" + _OPT_END, "truncate（ファイルの中身が消える）"),
]

_RESTORE = re.compile(_GIT + r"restore\b(" + _ARGS + r")")

BLOCK_MESSAGE = (
    "削除系コマンドは禁止されています（検出: {what}）。"
    "ファイルを消すときは `trash <path>` を使ってください。"
    "誤検知の回避策は docs/conventions/cautions.md を参照（例: git commit -F tmp/msg.txt、検索は Grep ツール）。"
)
FAIL_MESSAGE = "guard_bash hook が入力を解釈できなかったため、安全のため止めました: {detail}"


def find_block(command: str):
    for pattern, what in BLOCK_PATTERNS:
        if re.search(pattern, command):
            return what
    return None


def _restore_discards_changes(args: str) -> bool:
    """git restore は作業ツリーを戻す。--staged だけ（--worktree / -W なし）なら変更は消えない。"""
    tokens = args.split()
    staged_only = ("--staged" in tokens or "-S" in tokens) and not ("--worktree" in tokens or "-W" in tokens)
    return not staged_only


def find_ask(command: str):
    for pattern, what in ASK_PATTERNS:
        if re.search(pattern, command):
            return what
    for m in _RESTORE.finditer(command):
        if _restore_discards_changes(m.group(1)):
            return "git restore（作業ツリーの変更が消える）"
    return None


def decide(payload):
    """(終了コード, 標準出力, 標準エラー) を返す。"""
    if not isinstance(payload, dict):
        raise ValueError("payload が object ではない")
    tool_name = payload.get("tool_name")
    if not isinstance(tool_name, str):
        raise ValueError("tool_name が無い")
    if tool_name.lower() != "bash":
        return 0, "", ""
    tool_input = payload.get("tool_input")
    if not isinstance(tool_input, dict) or not isinstance(tool_input.get("command"), str):
        raise ValueError("tool_input.command が文字列ではない")
    command = tool_input["command"]

    what = find_block(command)
    if what:
        return 2, "", BLOCK_MESSAGE.format(what=what)
    what = find_ask(command)
    if what:
        out = {"hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "ask",
            "permissionDecisionReason": f"作業内容が消える操作です（{what}）。実行してよいか確認してください。",
        }}
        return 0, json.dumps(out, ensure_ascii=False), ""
    return 0, "", ""


def main() -> int:
    try:
        payload = json.loads(sys.stdin.read())
        code, out, err = decide(payload)
    except Exception as e:  # 故障時は止める側に倒す
        print(FAIL_MESSAGE.format(detail=e), file=sys.stderr)
        return 2
    if out:
        print(out)
    if err:
        print(err, file=sys.stderr)
    return code


if __name__ == "__main__":
    sys.exit(main())
