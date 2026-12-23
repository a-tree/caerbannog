# 引き継ぎ

書き方は [docs/conventions/memory-and-context.md](conventions/memory-and-context.md)。30行以内に保つ。

## 今の状態

段階2（形式検証）が終わり、結果を人間に報告し、ADR 0001 と 0002 が「採用」になった（2026-12-23）。
成果物はブランチ `task/0002-formal-verification` にコミット済み。main への取り込みはこれから。

## 次にやること

- [Issue #2: 仕様を形式検証する](https://github.com/a-tree/caerbannog/issues/2) の Pull Request を作って取り込む
- 人間の確認を得てから、段階3（設計）に進む: [Issue #3](https://github.com/a-tree/caerbannog/issues/3)

## 注意点

- 仕様は [docs/requirements/](requirements/requirements.md) を正とする。docs/request.md と食い違うときは仕様を優先する
- PR のマージは手元で行う（[git.md](conventions/git.md#pull-request-のマージgithub-を使う場合)）。GitHub のマージボタンは使わない
- GitHub の a-tree/caerbannog は公開リポジトリ（2026-12-22 時点）。push の前に、公開のままでよいか人間に確認する
- 条件の飛び越し（落とし穴とエレベーターでは防ぎ、呪文では認める）は、遊んでみて見直す可能性がある（ADR 0001）
- 検証の範囲外は ADR 0001 と 0002 の「検証の限界」にある。実装のテストで補う
- `task quint:verify` は30〜40分かかる。Docker のメモリーが約4GBなので、同時に1つだけ動かす
