# 進め方

## 全体の流れ

```mermaid
flowchart TD
  S0[0. 開始] --> S1[1. 仕様と要件]
  S1 --> S2[2. 形式検証と ADR]
  S2 -->|仕様漏れ| S1
  S2 --> S3[3. 設計とスキーマ]
  S3 --> S4
  subgraph S4[4. 実装サイクル: タスクごとに繰り返す]
    direction LR
    T1[失敗するテストを書く] --> R1[テストのレビュー] --> T2[テストを通す実装] --> T3[整理] --> R2[実装のレビュー]
  end
  S4 --> S5[5. 必要なら実機確認]
```

## 段階ごとの入口・出口

| 段階 | やること | 成果物 | 完了条件 | 詳細 |
| --- | --- | --- | --- | --- |
| 0. 開始 | docs/request.md を読み、`tmp/` にメモを取り、不明点を質問する。段階1〜3のタスクを登録する | `tmp/` のメモ、タスク | 人間が「不明点なし」と確認し、段階1〜3のタスクがある | — |
| 1. 仕様と要件 | 要求を用語集・不変条件・EARS＋DbC にまとめ、実装タスクを登録する | `docs/requirements/`、タスク | 確認質問が 0 件になり、人間が承認した | [spec-method.md](spec-method.md) |
| 2. 形式検証 | Alloy で構造、Quint で状態遷移を検証し、ADR を書く | `docs/models/`, `docs/adr/` | 全 `task alloy` / `task quint:*` が成功し、結果を人間に報告し、ADR が「採用」になった | [formal-verification.md](formal-verification.md) |
| 3. 設計 | 採用言語を決め（docs/project.md、development.md の表、Taskfile の test / lint / gen / test:mbt を定義）、アーキテクチャとスキーマ（API・データ）を設計してレビューする | `docs/design/`, `schema/`, Taskfile | `task test` / `task lint` が定義済み。スキーマがあれば `task gen` が通る。レビュー指摘に対応した | [review.md](review.md) |
| 4. 実装サイクル | タスクごとに TDD を回す（下記） | `tests/`, `src/` | 全タスクが done で、`task test` / `task lint` が通る。形式検証をした場合は `task test:mbt` も通る | [review.md](review.md), [model-based-testing.md](model-based-testing.md) |
| 5. 実機確認 | 必要な場合のみ | 確認結果の記録 | 人間が確認した | — |

各段階の完了時に結果を人間に報告し、次へ進んでよいか確認する。

## 4. 実装サイクル

1つのタスク（関連する REQ 1〜数件）ごとに次を繰り返す。1タスク = 1ブランチ（[git.md](../conventions/git.md)）。

1. **失敗するテストを書く**: タスクに書かれた REQ ごとにテストを書き、失敗することを確かめる
2. **テストのレビュー**: 仕様（REQ / INV）を正しく表しているか、複数エージェントでレビューする
3. **実装**: テストを通す最小の実装を書く
4. **整理**: テストを通したまま、重複や設計の崩れを直す
5. **実装のレビュー**: 複数エージェントでレビューし、指摘に対応する
6. タスクを done にし、handoff.md を更新してマージする（[memory-and-context.md](../conventions/memory-and-context.md)）

形式検証をした場合は、Quint のトレースを使うモデルベーステストもこのサイクルに含める。

## 段階を省略してよい場合

省略したときは、その理由をタスク（タスクファイルの「メモ」または Issue）に書く。段階2全体を省略するときは、設計判断として ADR にも書く。

| 対象 | 省略してよい段階 |
| --- | --- |
| ドキュメント・設定・雛形だけの変更 | 1〜3。4 はテストできる部分（スクリプト・hook）だけ行う |
| 状態遷移や並行処理を持たない | 2 の Quint 部分 |
| データ構造や権限制約が自明 | 2 全体 |
| 外部の API やデータ形式を持たない | 3 のスキーマ部分 |

## 要件の追跡

- タスクファイル（または Issue）の「関連」に REQ / INV の ID を書く
- テストの名前またはコメントに REQ の ID を入れる（例: `test_REQ03_reject_duplicate_order`）
- ADR の「背景」に関連する REQ / INV を書く
