#!/usr/bin/env python3
"""雛形を新しいプロジェクト用に初期化する。人間が端末から `task init GITHUB=yes|no` で実行する。

1. 前のプロジェクトに固有のファイルをゴミ箱（trash）へ移す
2. template/init/ の初期版を配置する（既存ファイルはゴミ箱へ移してから置く）
3. docs/project.md の {{GITHUB}} を埋める
4. .claude/settings.json の git push ルールを ask（GitHub を使う）/ deny（使わない）に切り替える

誤実行を防ぐため、次の場合は何もせずに終了する:
- 対象が雛形の構造を持たない / すでに git リポジトリである（作業中のプロジェクト・雛形の原本）
- 端末（TTY）からの実行ではない（Claude の Bash ツールからは実行できない）
- 確認のために入力した名前が対象ディレクトリ名と一致しない
`--dry-run` は何も変更せず計画だけを表示するので、端末でなくても実行できる。

何を初期化するかの表: docs/template.md（テストで本ファイルとの一致を検査している）
テスト: tests/scripts/test_init_project.py（task test:scripts）
"""
import argparse
import json
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

GITHUB_LABEL = {"yes": "使う", "no": "使わない"}
PUSH_RULES = ["Bash(git push)", "Bash(git push *)", "Bash(git -C * push*)"]

# 前のプロジェクトに固有で、初期化時にゴミ箱へ移すもの: (root からの相対 glob, docs/template.md での表記)
PROJECT_SPECIFIC = [
    ("docs/tasks/[0-9]*.md", "docs/tasks/NNNN-*.md"),
    ("docs/adr/[0-9][0-9][0-9][0-9]-*.md", "docs/adr/NNNN-*.md"),
    ("docs/requirements", "docs/requirements/"),
    ("docs/models", "docs/models/"),
    ("docs/design", "docs/design/"),
    ("schema", "schema/"),
    ("src", "src/"),
    ("tests/mbt", "tests/mbt/"),
]
KEEP = {"docs/adr/0000-template.md"}
REQUIRED = ["CLAUDE.md", "template/init", ".claude/settings.json"]


class InitError(Exception):
    pass


@dataclass
class Plan:
    root: Path
    github: str
    to_trash: list = field(default_factory=list)   # 前のプロジェクト固有
    to_place: list = field(default_factory=list)   # (初期版, 配置先)


def default_root() -> Path:
    return Path(__file__).resolve().parents[1]


def is_interactive() -> bool:
    return sys.stdin.isatty()


def validate(root: Path) -> None:
    missing = [p for p in REQUIRED if not (root / p).exists()]
    if missing:
        raise InitError(f"{root} は雛形ではありません（見つからない: {', '.join(missing)}）")
    if (root / ".git").exists():
        raise InitError(f"{root} はすでに git リポジトリです。初期化は雛形をコピーした直後、git init の前に行います")


def make_plan(root: Path, github: str) -> Plan:
    plan = Plan(root=root, github=github)
    for pattern, _ in PROJECT_SPECIFIC:
        plan.to_trash.extend(p for p in sorted(root.glob(pattern))
                             if p.relative_to(root).as_posix() not in KEEP)
    template_root = root / "template" / "init"
    for src in sorted(p for p in template_root.rglob("*") if p.is_file()):
        plan.to_place.append((src, root / src.relative_to(template_root)))
    return plan


def describe(plan: Plan) -> str:
    def rel(p):
        return p.relative_to(plan.root).as_posix()
    lines = [f"対象: {plan.root}（GitHub: {GITHUB_LABEL[plan.github]}）", "ゴミ箱へ移すもの:"]
    lines += [f"  {rel(p)}" for p in plan.to_trash] or ["  （なし）"]
    lines.append("初期版を置くもの（既存はゴミ箱へ）:")
    lines += [f"  {rel(dst)}" for _, dst in plan.to_place]
    lines.append(".claude/settings.json の git push ルールを " + ("ask" if plan.github == "yes" else "deny") + " にする")
    return "\n".join(lines)


def trash(paths):
    paths = [str(p) for p in paths if p.exists()]
    if paths:
        subprocess.run(["trash", *paths], check=True)


def switch_push_rules(root: Path, github: str) -> None:
    path = root / ".claude" / "settings.json"
    settings = json.loads(path.read_text(encoding="utf-8"))
    perms = settings.setdefault("permissions", {})
    deny = [r for r in perms.get("deny", []) if r not in PUSH_RULES]
    ask = [r for r in perms.get("ask", []) if r not in PUSH_RULES]
    (ask if github == "yes" else deny).extend(PUSH_RULES)
    perms["deny"], perms["ask"] = deny, ask
    path.write_text(json.dumps(settings, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def apply(plan: Plan) -> None:
    # settings.json を読めるか先に確かめてから、ファイルを動かす
    json.loads((plan.root / ".claude" / "settings.json").read_text(encoding="utf-8"))
    trash(plan.to_trash)
    trash([dst for _, dst in plan.to_place])
    for src, dst in plan.to_place:
        text = src.read_text(encoding="utf-8").replace("{{GITHUB}}", GITHUB_LABEL[plan.github])
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_text(text, encoding="utf-8")
    switch_push_rules(plan.root, plan.github)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--github", required=True, choices=sorted(GITHUB_LABEL))
    parser.add_argument("--root", type=Path, default=default_root(),
                        help="初期化する雛形のコピー（既定: このスクリプトを含む雛形）")
    parser.add_argument("--dry-run", action="store_true", help="何も変更せず、計画だけを表示する")
    args = parser.parse_args(argv)
    root = args.root.resolve()

    try:
        validate(root)
        plan = make_plan(root, args.github)
        print(describe(plan))
        if args.dry_run:
            return 0
        if not is_interactive():
            raise InitError("端末から実行してください（Claude などのツールからは実行できません）")
        answer = input(f"実行するには対象ディレクトリ名「{root.name}」を入力してください: ").strip()
        if answer != root.name:
            raise InitError("入力が一致しないため中止しました")
        apply(plan)
    except InitError as e:
        print(f"中止: {e}", file=sys.stderr)
        return 1

    print("初期化しました。次に docs/request.md に「実現したいこと」を書き、git init してから Claude Code を起動してください。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
