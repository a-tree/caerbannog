# タスク管理（GitHub を使わない場合）

GitHub Issue の代わりに、1タスク1ファイルで管理する。「タスク」の定義は [memory-and-context.md](../conventions/memory-and-context.md)。
GitHub を使うプロジェクトでは、このディレクトリは使わず Issue で管理する。

## ファイル名

`NNNN-短い説明.md`（例: `0001-define-glossary.md`）。番号は連番。

## 書式

```markdown
# NNNN: タイトル

- 状態: todo | doing | done
- ブランチ: task/NNNN-短い説明
- 関連: REQ-XX, INV-XX（なければ理由や出典）

## 目的
## 完了条件
## メモ
```

## 探し方

```sh
grep -l "状態: doing" docs/tasks/[0-9]*.md   # 進行中
grep -l "状態: todo" docs/tasks/[0-9]*.md    # 未着手
```

## ルール

- 「〜をする」という作業はここに書く（ドキュメント本文や handoff.md には書かない）
- 段階を省略したときは、その理由を「メモ」に書く
- 状態が `done` になったファイルは消さずに残す
