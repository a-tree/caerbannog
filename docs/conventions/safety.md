# 安全のための禁止事項と強制の仕組み

開発PCと実機を安全に使うためのルール。ルールの SSOT はこのファイル。CLAUDE.md には要約だけを置く。

## ルール

| ルール | 文章（CLAUDE.md） | 設定 `.claude/settings.json` | hook |
| --- | --- | --- | --- |
| プロジェクトより上位のディレクトリにアクセスしない | ○ | `blockReadsOutsideWorkingDirectories` / `blockWritesOutsideWorkingDirectories`（Read / Edit / Write などのファイルツールが対象） | — |
| ファイルを削除しない（`rm` 等は使わず `trash` を使う） | ○ | `permissions.deny` に削除系パターン | `.claude/hooks/guard_bash.py` |
| `git push` は確認してから（GitHub を使わないなら禁止） | ○ | `permissions.ask` または `permissions.deny` | — |
| 作業内容が消える git 操作（`reset --hard` など）は確認してから | ○ | `permissions.ask` | `guard_bash.py` が確認を求める |
| hook のスクリプトの変更は確認してから | — | `permissions.ask`（`Edit` / `Write`） | — |
| Claude Code 標準の自動メモリーを使わない | ○ | `autoMemoryEnabled: false` | — |

## 反映状況の確かめ方

設定と hook は、人間が `.claude/settings.json` を付録の完成形で置き換えたときに初めて効く（Claude からは書き換えられない）。
反映されていない間は、文章のルールだけが効いている。

- `.claude/settings.json` に `"hooks"` があり、`guard_bash.py` が登録されているか
- 新しいセッションで `rm` を含むコマンドを Claude に実行させ、hook に止められるか

## 削除の禁止（重めに禁止する）

3段で止める。どれか1つをすり抜けても、次で止まるようにしている。

1. **文章**: CLAUDE.md の「必ず守ること」
2. **設定**: `permissions.deny` に `rm` / `/bin/rm` / `sudo rm` / `rmdir` / `unlink` / `shred` / `find -delete` / `xargs rm` / `git clean` を列挙
   - deny はコマンドの先頭一致なので、サブシェルやスクリプト経由はすり抜ける
3. **hook**: Bash を実行する前に `guard_bash.py` がコマンド文字列全体を調べ、削除系の語（`rm`、`os.remove`、`shutil.rmtree`、`Path.unlink` など）が1つでもあれば止める
   - 誤検知を許容する（例: コミットメッセージに `rm` という語が入ると止まる）。その場合はファイル経由で渡す（`git commit -F tmp/msg.txt`）
   - 入力が壊れているときや hook 自体の故障時は、止める側に倒す（`python3` が無いときも settings の `|| exit 2` で止まる）
   - 振る舞いは `tests/hooks/test_guard_bash.py` で固定している（`task test:hooks`）

ファイルを消したいときは `trash <path>` を使う（macOS 標準の `/usr/bin/trash`。ゴミ箱から戻せる）。

## 作業内容が消える git 操作（確認する）

`git reset --hard`、`git checkout -- / . / -f`、`git switch -f`、`git restore`（`--staged` だけの場合を除く）、`git stash drop / clear`、`git branch -D`、`git worktree remove`、`truncate` は、実行前に人間の確認を求める。
settings の ask は先頭一致なので、組み合わせたコマンド（`cd x && git reset --hard`）や前置オプション（`git -C . reset --hard`）は hook が確認を求める。

## git push

- パターンは `Bash(git push)` / `Bash(git push *)` / `Bash(git -C * push*)` の3つ（正は `scripts/init_project.py` の `PUSH_RULES`）
- GitHub を使うプロジェクト: 3つを `ask` に入れ、実行前に必ず確認する
- GitHub を使わないプロジェクト: 3つを `deny` に入れて禁止する。あわせて remote を設定しない
- 切り替えは雛形の初期化手順で行う（[template.md](../template.md)）

## 限界

これらの仕組みは最後の防衛線であり、完全ではない。すり抜ける経路・誤検知とその回避策は [cautions.md](cautions.md) が正。

## 付録: settings.json の完成形（GitHub を使わないプロジェクト）

`.claude/settings.json` は Claude からは書き換えられないため、人間がこの内容で置き換える。
GitHub を使うプロジェクトでは、git push の3つのパターンを deny から ask に移す（`task init GITHUB=yes` が行う）。

```json
{
  "permissions": {
    "deny": [
      "Bash(rm)",
      "Bash(rm *)",
      "Bash(*/rm *)",
      "Bash(sudo rm *)",
      "Bash(command rm *)",
      "Bash(grm *)",
      "Bash(rmdir *)",
      "Bash(grmdir *)",
      "Bash(unlink *)",
      "Bash(gunlink *)",
      "Bash(shred *)",
      "Bash(gshred *)",
      "Bash(find * -delete*)",
      "Bash(gfind * -delete*)",
      "Bash(xargs rm*)",
      "Bash(xargs * rm *)",
      "Bash(git clean *)",
      "Bash(task init*)",
      "Bash(python3 scripts/init_project.py*)",
      "Bash(git push)",
      "Bash(git push *)",
      "Bash(git -C * push*)"
    ],
    "ask": [
      "Bash(git reset --hard*)",
      "Bash(git checkout -- *)",
      "Bash(git restore *)",
      "Bash(git stash drop*)",
      "Bash(git stash clear*)",
      "Bash(git branch -D *)",
      "Bash(git worktree remove *)",
      "Edit(/.claude/hooks/**)",
      "Write(/.claude/hooks/**)"
    ],
    "blockReadsOutsideWorkingDirectories": true,
    "blockWritesOutsideWorkingDirectories": true
  },
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "python3 \"$CLAUDE_PROJECT_DIR/.claude/hooks/guard_bash.py\" || exit 2"
          }
        ]
      }
    ]
  },
  "autoMemoryEnabled": false
}
```
