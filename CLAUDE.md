# CLAUDE.md

人間と AI が一緒にプロダクトを作るための基本ルール。
以下の4つは毎セッション読み込まれる。

- プロジェクト設定（GitHub を使うか、採用言語など）: @docs/project.md
- 実現したいこと: @docs/request.md
- 前回からの引き継ぎ: @docs/handoff.md
- 記憶の索引: @docs/MEMORY.md

## 必ず守ること

要約。詳細と強制の仕組みは [docs/conventions/safety.md](docs/conventions/safety.md) が正。

### 禁止事項（設定・hook でも強制する。settings.json に反映済みかは [safety.md](docs/conventions/safety.md#反映状況の確かめ方) で確かめる）

- **プロジェクトのディレクトリより上位にはアクセスしない**
- **ファイルを削除しない。`rm` / `rmdir` / `unlink` / `find -delete` / `git clean` やスクリプトからの削除は使わず、`trash` を使う**
- **`git push` は実行前に必ず確認する。** GitHub を使わないプロジェクトでは実行しない
- **Claude Code 標準の自動メモリーは使わない。** 記憶はプロジェクト内のドキュメントに書き、[docs/MEMORY.md](docs/MEMORY.md) に索引を置く
- 設定（`.claude/settings.json`）は Claude からは書き換えられない。変更が必要なら人間に頼む

### 作業の原則

- ドキュメントは `docs/` に Markdown で書き、図は Mermaid で書く。SSOT を守る
- 推測で仕様を補完しない。不明点は質問して解消する
- 一時的なメモや中間成果物は `tmp/` に置く

## 作業の始め方と終わり方

- handoff.md に「状態: 未着手」とあれば新しいプロジェクト。handoff の「次にやること」（要求の確認）から始める
- そうでなければ、handoff.md の「今の状態」「次にやること」から続ける
- 1つのタスクが終わったら、タスクを done にし、レビュー済みを確かめ、handoff.md を更新して作業ブランチを取り込み、ユーザーに `/clear` を提案する（[memory-and-context.md](docs/conventions/memory-and-context.md)）

## 詳細（必要になったときに読む）

| 知りたいこと | ドキュメント |
| --- | --- |
| 全体の進め方（仕様 → 検証 → 設計 → TDD） | [docs/process/workflow.md](docs/process/workflow.md) |
| 曖昧な要求を EARS / DbC / 用語集にする方法 | [docs/process/spec-method.md](docs/process/spec-method.md) |
| Alloy / Quint による検証と実行コマンド | [docs/process/formal-verification.md](docs/process/formal-verification.md) |
| 複数エージェントによるレビュー | [docs/process/review.md](docs/process/review.md) |
| 注意すべき点（既知の制約と落とし穴） | [docs/conventions/cautions.md](docs/conventions/cautions.md) |
| 禁止事項と強制の仕組み | [docs/conventions/safety.md](docs/conventions/safety.md) |
| 作業環境と使えるツール | [docs/conventions/environment.md](docs/conventions/environment.md) |
| Git / GitHub の運用 | [docs/conventions/git.md](docs/conventions/git.md) |
| ドキュメントの書き方 | [docs/conventions/documentation.md](docs/conventions/documentation.md) |
| 記憶・引き継ぎ・タスクの用語と運用 | [docs/conventions/memory-and-context.md](docs/conventions/memory-and-context.md) |
| 開発手法と参考ナレッジ | [docs/conventions/development.md](docs/conventions/development.md) |
| ディレクトリ構成 | [docs/conventions/directory-structure.md](docs/conventions/directory-structure.md) |
| この雛形を新しいプロジェクトで使う方法 | [docs/template.md](docs/template.md) |
| ADR テンプレート | [docs/adr/0000-template.md](docs/adr/0000-template.md) |

## サブエージェント

| 名前 | 用途 |
| --- | --- |
| `spec-writer` | 曖昧な要求から仕様の下書きと確認質問を作る |
| `alloy-modeler` | 構造・権限制約の Alloy モデルを作り検証する |
| `quint-modeler` | 状態遷移の Quint モデルを作り検証する |
| `reviewer` | 指定された1つの視点でレビューする（視点を変えて複数起動） |
