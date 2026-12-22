# 雛形の使い方

このリポジトリを、新しいプロジェクトの雛形として使う手順。何を初期化するかの SSOT はこのファイルの分類表。`scripts/init_project.py` との一致はテスト（`task test:scripts`）で検査している。

## 新しいプロジェクトを始める（人間が行う）

```sh
# 1. .git を除いてコピーする
rsync -a --exclude .git --exclude tmp --exclude log \
  --exclude .claude/settings.local.json --exclude __pycache__ --exclude .DS_Store \
  <この雛形>/ <新しいプロジェクト>/
cd <新しいプロジェクト>

# 2. 計画を確かめてから初期化する（GitHub を使うなら yes、使わないなら no）
task init GITHUB=no -- --dry-run
task init GITHUB=no          # 確認のためディレクトリ名の入力を求められる

# 3. 要求を書き、git を始める
$EDITOR docs/request.md
git init -b main && git add -A && git commit -m "chore: 雛形から作成"
```

`task init` は `.claude/settings.json` を書き換え、ファイルをゴミ箱に移すため、**人間だけが端末から実行する**。
次の場合は何もせずに止まる: 雛形の構造が無い / すでに git リポジトリ（作業中のプロジェクトや雛形の原本）/ 端末からの実行でない（Claude から実行できない）/ 確認の入力が一致しない。

## ファイルの分類

| 分類 | ファイル | 初期化での扱い |
| --- | --- | --- |
| そのまま使う | `CLAUDE.md`, `docs/conventions/`, `docs/process/`, `docs/template.md`, `docs/tasks/README.md`, `docs/adr/0000-template.md`, `.claude/agents/`, `.claude/hooks/`, `.claude/settings.json`, `Taskfile.yaml`, `scripts/`, `tests/hooks/`, `tests/scripts/`, `template/` | 変更しない（settings.json の git push ルールだけ切り替える） |
| 初期版に戻す | `README.md`, `docs/MEMORY.md`, `docs/handoff.md`, `docs/project.md`, `docs/request.md`, `docs/tasks/0001-clarify-request.md` | 既存をゴミ箱に移し、`template/init/` の初期版を置く |
| 前のプロジェクト固有 | `docs/tasks/NNNN-*.md`, `docs/adr/NNNN-*.md`（0000 以外）, `docs/requirements/`, `docs/models/`, `docs/design/`, `schema/`, `src/`, `tests/mbt/` | ゴミ箱に移す |
| PC ごとに違う | `docs/conventions/environment.md`, 環境変数 `VERIFIER_IMAGE`（Taskfile の既定値を上書き） | 手で確認・修正する |

## 雛形そのものを改善するとき

- 改善はこのリポジトリで行い、タスクファイルとブランチで管理する（[git.md](conventions/git.md)）
- 雛形として残す部分に、特定のプロジェクトの内容を書かない。プロジェクト固有の内容は「初期版に戻す」ファイルに書く
- 初期化の対象を変えたら、この表と `scripts/init_project.py` を同時に直す（食い違うと `task test:scripts` が失敗する）
