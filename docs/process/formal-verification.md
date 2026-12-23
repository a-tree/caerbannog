# 形式検証（Alloy / Quint）

作成した仕様（用語集・不変条件・EARS＋DbC）を検証し、判断を ADR に残す。

## 順序

```mermaid
flowchart LR
  R[requirements/] --> A[Alloy: 構造・権限の検証]
  A -->|型が固まる| Q[Quint: 時間軸のある検証]
  Q --> T[トレース生成]
  T --> ADR[ADR 作成・人間に報告]
  T --> MBT[モデルベーステスト]
  A -->|反例| R
  Q -->|反例| R
```

1. サブエージェント `alloy-modeler` で `docs/models/alloy/` を作り、データ構造を検証する
2. 構造が固まったら、glossary.md の「Alloy / Quint の対応」列を埋める
3. サブエージェント `quint-modeler` で `docs/models/quint/` を作り、状態遷移を検証する
4. 違反がなければ `task quint:traces` でトレースを生成する（[model-based-testing.md](model-based-testing.md)）
5. 結果を人間に報告し、ADR を書く（例: `0001-domain-model-structure.md`, `0002-concurrency-control.md`）
6. 仕様漏れが見つかれば `docs/requirements/` を直して再検証する

省略してよい条件と、理由の書き先は [workflow.md](workflow.md#段階を省略してよい場合) が正。

## 実行方法

コマンドは Taskfile にまとめてある。直接 docker を叩かず task を使う。
どの Taskfile のタスクも、検証が失敗（反例・違反・expect との食い違い）すると終了コードが 0 以外になる。ただし observation の未到達は、明示しないと失敗にならない（[cautions.md](../conventions/cautions.md#quint)）。

| やること | コマンド | 結果 |
| --- | --- | --- |
| Alloy の全 run / check | `task alloy` | `tmp/alloy_out/assertions.json` |
| Quint の型チェック | `task quint:typecheck` | 画面 |
| Quint のランダムシミュレーション（全 invariant） | `task quint:run` | 最後の実行のトレース `tmp/quint_out/run.itf.json`（違反かは `#meta.status`） |
| 1つの invariant または式だけ | `task quint:run INV=inv01` / `INV="x <= 3"` | 同上 |
| 到達してほしい状態に到達できるか | `task quint:run -- --observation=reachXxx` | 画面 |
| Quint のモデル検査（Apalache） | `task quint:verify` | 画面 |
| MBT 用トレースの生成 | `task quint:traces`（`N` `STEPS` `SEED` を指定可） | `docs/models/quint/traces/` |

- 対象ファイルは既定で `docs/models/alloy/assertions.als` と `docs/models/quint/spec.qnt`。`quint:verify` だけは、主要な流れを抜き出した `docs/models/quint/core.qnt`（`spec.qnt` は大きすぎて Apalache で調べられない）。`FILE=...` で変えられる
- 追加の引数は `--` の後に渡す（例: `task quint:verify -- --max-steps=10`）。空白や記号を含む値もそのままコンテナに渡る
- 落とし穴（observation・デッドロック・verify の意味など）は [cautions.md](../conventions/cautions.md#形式検証)

### Alloy の書き方の約束

- すべての run / check に `expect` を付ける（`run ... expect 1` / `check ... expect 0`）。付けないと反例があっても成功扱いになる
- 実行時の `findPlatform unknown Linux aarch64` は、ネイティブソルバーが無く Java 版で解くという意味で、結果には影響しない

## 実行環境の制約（Taskfile の作りの理由）

- 検証ツールは Taskfile の `VERIFIER_IMAGE` の Docker イメージに入っている（入手方法は [environment.md](../conventions/environment.md)）
- 常駐コンテナ `formal-verifier` は別ディレクトリをマウントしているため使わない。プロジェクトをマウントした使い捨てコンテナで実行する
- lima の設定でホームディレクトリ配下は Docker に読み取り専用で共有される。そのため
  - プロジェクトは `/workspace` に `:ro` でマウントし、作業ディレクトリはコンテナ内の `/tmp` にする（Apalache は作業ディレクトリに書き込む）
  - 出力はコンテナの標準出力経由でホスト側に保存する
- Quint が取得する評価器と Apalache は、Docker の名前付きボリューム `formal-verifier-cache` に保存して再利用する（初回だけネットワークが必要）

## Docker が使えないとき

作業を止めてユーザーに報告する（[environment.md](../conventions/environment.md)）。
