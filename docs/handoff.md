# 引き継ぎ

書き方は [docs/conventions/memory-and-context.md](conventions/memory-and-context.md)。30行以内に保つ。

## 今の状態

段階3（設計）が終わり、ADR 0003〜0005 が「採用」になった（2026-12-23）。main に取り込み済み（PR #15）。
段階4（実装）はまだ始めていない。

## 次にやること

- ゲームの土台とセーブを作る: [Issue #5](https://github.com/a-tree/caerbannog/issues/5)
- データ表は、街とキャラクター（Issue #6）までに必要な分から作る: [Issue #4](https://github.com/a-tree/caerbannog/issues/4)

## 注意点

- 仕様は [docs/requirements/](requirements/requirements.md) を正とする。docs/request.md と食い違うときは仕様を優先する
- PR のマージは手元で行う（[git.md](conventions/git.md#pull-request-のマージgithub-を使う場合)）。GitHub のマージボタンは使わない
- GitHub の a-tree/caerbannog は公開リポジトリ（2026-12-22 時点）。push の前に、公開のままでよいか人間に確認する
- 条件の飛び越し（落とし穴とエレベーターでは防ぎ、呪文では認める）は、遊んでみて見直す可能性がある（ADR 0001）
- 検証の範囲外は ADR 0001 と 0002 の「検証の限界」にある。実装のテストで補う
- `task quint:verify` は30〜40分かかる。Docker のメモリーが約4GBなので、同時に1つだけ動かす
- 遊びながら調整する数値は `src/data/rules.json` にまとめてある（[data-tables.md](design/data-tables.md)）
- 階は 80×24 から始め、成果物を見て広い階（スクロール表示）に変える可能性がある
- `task test:mbt` は、Issue #5 で `tests/mbt/` を作るまで失敗する
