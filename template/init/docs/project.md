# プロジェクト設定

このファイルは Claude Code の毎セッションで読み込まれる。

| 項目 | 値 | 影響するところ |
| --- | --- | --- |
| GitHub | {{GITHUB}} | タスク管理と変更の取り込み方（[docs/conventions/git.md](conventions/git.md)）、git push の設定（[docs/conventions/safety.md](conventions/safety.md)） |
| 採用言語・フレームワーク | 未定 | 参考ナレッジ（[docs/conventions/development.md](conventions/development.md)）、Taskfile の test / lint / gen / test:mbt。決めるのは段階3（[docs/process/workflow.md](process/workflow.md)） |

GitHub の値を途中で変えるときは、人間が `.claude/settings.json` の git push の3つのパターンを deny と ask の間で移す（[docs/conventions/safety.md](conventions/safety.md)）。`task init` は成果物をゴミ箱に移すので、やり直さない。
