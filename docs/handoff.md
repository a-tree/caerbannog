# 引き継ぎ

書き方は [docs/conventions/memory-and-context.md](conventions/memory-and-context.md)。30行以内に保つ。

## 今の状態

段階4（実装）を進めている。ゲームの土台とセーブ（#5）、街とキャラクターのデータ表（T-01〜05, 07, 11）、訓練所と酒場（#18）、商店と装備（#19）、呪いの感知と持ち物を捨てる（#22）、宿屋と寺院（#20）、区画の計算とダンジョンの合否判定（#26）、1つの階の部屋と道の生成（#28）、階段・エレベーター・落とし穴でのつなぎ（#30）、シナリオの配置と作り直し（#32）、ダンジョンに入る・歩く・見る・拾う規則（#34）、階段・エレベーター・落とし穴・イベント・街への帰還（#36）、移動画面と休憩（#38）、シナリオの生成・開始・中断・達成（#44。ボスのいない目的だけ）、探索と技能での解錠（#46）、名前の変更（#48）、キャンプの仲間の確認と並べ替え（#50）、毒と戦闘以外での全滅（#52）が終わった。新しいゲームから、ダンジョンを歩いて目的を果たすところまで遊べる。落とし穴以外の罠、モンスター、戦闘はまだない。

## 次にやること

- Rogue の薬・巻物・杖をどこまで入れるか、人間と決める（別チャットで話すことになっている）: [Issue #4](https://github.com/a-tree/caerbannog/issues/4)
- ダンジョン生成の残り（モンスター・罠・宝箱の配置）は、T-09, T-10, T-13 ができてから: [Issue #7](https://github.com/a-tree/caerbannog/issues/7)
- T-10 の床の罠6種を作る（種類・対象・耐性は 2026-12-24 に人間が決めた。Issue #4 の最後のコメント）: [Issue #4](https://github.com/a-tree/caerbannog/issues/4)
- 残りの罠・罠の解除・宝箱は T-10 を作ってから: [Issue #8](https://github.com/a-tree/caerbannog/issues/8)。キャンプの残り（呪文、アイテムの使用、効果の解除）は、呪文と一緒に作る: [Issue #11](https://github.com/a-tree/caerbannog/issues/11)
- クリアしたパーティに付く「>」の称号（人間の要望、2026-12-23）を仕様に加える。付く者と表示する場所を人間に確かめる: [Issue #12](https://github.com/a-tree/caerbannog/issues/12)

## 注意点

- 仕様は [docs/requirements/](requirements/requirements.md) を正とする。docs/request.md と食い違うときは仕様を優先する
- PR のマージは手元で行う（[git.md](conventions/git.md#pull-request-のマージgithub-を使う場合)）。GitHub のマージボタンは使わない
- GitHub の a-tree/caerbannog は公開リポジトリ。公開のままでよいことは人間が確認した（2026-12-23）。push の前の確認は毎回要る
- 条件の飛び越し（落とし穴とエレベーターでは防ぎ、呪文では認める）は、遊んでみて見直す可能性がある（ADR 0001）
- 検証の範囲外は ADR 0001 と 0002 の「検証の限界」にある。実装のテストで補う
- `task quint:verify` は30〜40分かかる。Docker のメモリーが約4GBなので、同時に1つだけ動かす
- 遊びながら調整する数値は `src/data/rules.json` にまとめてある（[data-tables.md](design/data-tables.md)）
- データ表の照合には [得物屋24時間](https://emonoya.net/top.html) を使う（人間の指定）。LORD の AC と目印の価格は仮の値
- 階は 80×24 から始め、成果物を見て広い階（スクロール表示）に変える可能性がある
- シナリオの題材は、今は Wizardry I の品と独自のイベント。人間は後で全て独自にもしたいので、`src/data/t14-scenario-parts.json` だけで差し替えられる形を保つ
- ボスのいる目的（T-14 に行を足し、`reachGoal` の対象外の分を作る）と文字の割り当て（`letterMap`）は、T-09 と戦闘ができてから
- 操作を実装したら、`tests/mbt/traces.test.ts` の `PLANNED` から `ACTIONS` に移す
