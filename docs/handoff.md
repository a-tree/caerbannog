# 引き継ぎ

書き方は [docs/conventions/memory-and-context.md](conventions/memory-and-context.md)。30行以内に保つ。

## 今の状態

段階1（仕様と要件）が終わり、人間が仕様を承認した（2026-12-22）。実装タスクは Issue に登録済み。
main に取り込み済み。段階2のブランチ `task/0002-formal-verification` を作ったところで、検証はまだ始めていない。

## 次にやること

- [Issue #2: 仕様を形式検証する](https://github.com/a-tree/caerbannog/issues/2)

## 注意点

- 仕様は [docs/requirements/](requirements/requirements.md) を正とする。docs/request.md と食い違うときは仕様を優先する
- PR のマージは手元で行う（[git.md](conventions/git.md#pull-request-のマージgithub-を使う場合)）。GitHub のマージボタンは使わない
- GitHub の a-tree/caerbannog は公開リポジトリ（2026-12-22 時点）。push の前に、公開のままでよいか人間に確認する
