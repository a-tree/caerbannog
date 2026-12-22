# Git / GitHub の運用

## 共通（すべてのプロジェクト）

- ブランチ戦略はシンプルな GitHub flow（`main` ＋ 作業ブランチ）
- 1タスク = 1ブランチ。ブランチ名は `task/NNNN-短い説明`（GitHub を使うなら `NNNN` は Issue 番号）
- 変更は小さく保つ
- コミットメッセージは日本語可。1行目に要約、空行、本文。削除禁止の hook に止められる語を含むときは `git commit -F tmp/msg.txt` で渡す
- `git push` のルールは [safety.md](safety.md) が正

### main に直接コミットしてよい例外

- 雛形から作った直後の最初のコミット
- git を導入する前後の初期整備（その場合もタスクファイルに記録する）
- 人間が行う作業（設定ファイルの反映、`git rm --cached` など hook に止められる操作）のコミット

それ以外は、必ず作業ブランチで作業する。

## GitHub を使うかどうか

[docs/project.md](../project.md) の「GitHub」で宣言する。初期化時に `task init GITHUB=yes|no` で設定される（[template.md](../template.md)）。

| | GitHub を使う | GitHub を使わない（ローカル git のみ） |
| --- | --- | --- |
| タスク | GitHub Issue | [docs/tasks/](../tasks/README.md) のファイル |
| 変更の取り込み | Pull Request を作り、[手元でマージ](#pull-request-のマージgithub-を使う場合)して push | `git merge --no-ff` で main に取り込む |
| レビュー | 進め方の各段階のレビュー（[review.md](../process/review.md)）を PR 上で行う | 同じレビューを取り込み前に行う |
| `git push` | 確認の上で実行 | 禁止 |

取り込み前のレビューは、進め方の各段階で行うレビューのこと。それを済ませていれば、取り込み時に追加のレビューは要らない。
レビューの段階が無いタスク（段階0〜2、ドキュメントだけの変更）は、人間の確認をもってレビュー済みとする。必要なら複数エージェントでレビューする。

## Pull Request のマージ（GitHub を使う場合）

マージは手元で行う。GitHub のマージボタン、`gh pr merge`、GitHub の画面上でのファイル編集は使わない。
GitHub 上で作られるコミットには、手元の git の設定ではなく GitHub アカウントのメールアドレスが入り、公開リポジトリではそのまま公開されるため。

1. `git config user.email` が GitHub の非公開用アドレス（`…@users.noreply.github.com`）であることを確かめる。この設定はリポジトリごとなので、clone し直したら設定し直す
2. PR の内容を人間が確認したら、手元でマージする

   ```sh
   git switch main
   git pull --ff-only
   git merge --no-ff task/NNNN-短い説明 -m "Merge pull request #PR番号: 要約"
   ```

3. `git log --format='%h %ae %ce' origin/main..main` で、非公開用アドレスだけであることを確かめる
4. 確認の上で `git push origin main` を実行する。PR は自動で「マージ済み」になる

## 流れ

```mermaid
flowchart LR
  I[タスク作成] --> B[ブランチ作成] --> C[コミット] --> H[handoff 更新] --> R[レビュー済み?] --> M[main に取り込み]
```
