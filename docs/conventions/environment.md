# 作業環境

開発PCの前提環境。プロジェクト固有の差分はこのファイルに追記する。

## OS

- macOS (Darwin 25 / arm64)

## 利用できる主なツール

| 用途 | ツール | 備考 |
| --- | --- | --- |
| ファイル削除 | `trash` | `/usr/bin/trash`（macOS 標準）。`rm` は使わない |
| タスクランナー | `task` (go-task) | 手順は `Taskfile.yaml` に集約する |
| ランタイム管理 | `mise` | `uv` などは `mise` 経由で使う |
| Node.js / pnpm | `node` / `pnpm` | 版は `package.json` の `engines` と `packageManager` が正。最初に `task setup` を実行する |
| コンテナ | `docker` | lima VM `docker` 上で動作 |
| 形式検証 | Alloy / Quint | Docker イメージ経由。[formal-verification.md](../process/formal-verification.md) |
| GitHub | `gh` | GitHub を使うプロジェクトのみ |
| ドキュメント変換 | `pandoc` | |

`brew ls` の全量はここに書かない。必要になったら `brew ls` で確認する。

## 形式検証のイメージ（PC ごとに違う）

- イメージ名の正は `Taskfile.yaml` の `VERIFIER_IMAGE`。PC ごとに違う場合は環境変数 `VERIFIER_IMAGE` で上書きする
- このPCでは、別リポジトリ（`~/Workspace/ai/formal-verifier`）で作られたイメージ（名前から docker compose 製と推定）。中身は quint と alloy の CLI
- 有無の確認: `docker image ls <イメージ名>`
- 無い場合や名前が違う場合は、作業を止めてユーザーに報告する（プロジェクト外のリポジトリは触らない）

## Docker が使えないとき

Docker（lima VM）が起動していないのはユーザー側の環境の問題として扱い、作業を止めて報告する。
確認方法: `limactl ls` / `docker ps`
