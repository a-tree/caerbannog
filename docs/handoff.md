# 引き継ぎ

書き方は [docs/conventions/memory-and-context.md](conventions/memory-and-context.md)。30行以内に保つ。

## 今の状態

段階4（実装）を進めている。ゲームの土台とセーブ（Issue #5）が終わった。画面は仮のもので、街の施設、地図、移動、戦闘はまだない。

## 次にやること

- 街とキャラクターに必要な分のデータ表（T-01〜T-05, T-07, T-11）を作る: [Issue #4](https://github.com/a-tree/caerbannog/issues/4)
- 街とキャラクターを作る: [Issue #6](https://github.com/a-tree/caerbannog/issues/6)

## 注意点

- 仕様は [docs/requirements/](requirements/requirements.md) を正とする。docs/request.md と食い違うときは仕様を優先する
- PR のマージは手元で行う（[git.md](conventions/git.md#pull-request-のマージgithub-を使う場合)）。GitHub のマージボタンは使わない
- GitHub の a-tree/caerbannog は公開リポジトリ（2026-12-22 時点）。push の前に、公開のままでよいか人間に確認する
- 条件の飛び越し（落とし穴とエレベーターでは防ぎ、呪文では認める）は、遊んでみて見直す可能性がある（ADR 0001）
- 検証の範囲外は ADR 0001 と 0002 の「検証の限界」にある。実装のテストで補う
- `task quint:verify` は30〜40分かかる。Docker のメモリーが約4GBなので、同時に1つだけ動かす
- 遊びながら調整する数値は `src/data/rules.json` にまとめてある（[data-tables.md](design/data-tables.md)）
- 階は 80×24 から始め、成果物を見て広い階（スクロール表示）に変える可能性がある
- 操作を実装したら、`tests/mbt/traces.test.ts` の `PLANNED` から `ACTIONS` に移す
- 日本語入力の検知は、キーの模擬でしか確かめていない。Issue #6 の名前入力のときに、実際の日本語入力と Safari・Firefox で確かめる
