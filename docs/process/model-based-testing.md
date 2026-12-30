# モデルベーステスト（MBT）

Quint モデルから生成したトレースを、実装に対するテストの入力にする。
モデルが「正しい振る舞い」を、トレースが「具体的な操作の列」を与え、実装が同じ状態をたどるかを確かめる。

## 流れ

```mermaid
flowchart LR
  S[spec.qnt] -->|task quint:traces| T[traces/*.itf.json]
  T --> A[テストアダプタ tests/mbt/]
  A -->|action ごとに実装を呼ぶ| I[src/ の実装]
  A -->|各ステップの状態を比較| C{一致?}
```

## トレースの生成

- `task quint:traces` は `quint run --mbt` で正常系のトレースを `N` 本（既定 10）生成する
- `SEED` を固定しているので、同じモデルからは同じトレースが再生成される。モデルを変えたら再生成してコミットする。再生成すると、比べたい操作や戦闘の結果がトレースに出なくなることがある。`task test:mbt` がそれを見つけるので、Taskfile の `SEED` を選び直すか、出にくい操作を `escapeStep` に加える
- `task quint:traces:files` は、セーブ・読み込みと拒否に絞ったトレースを `traces-files/` に生成する。既定のトレースには、これらがほとんど現れないため。`task quint:traces:goal` は、ボスを倒して目的を果たす場面に絞り、`traces-goal/` に生成する。`task quint:traces:combat` は、打撃・増援・逃走・全滅に絞り、`traces-combat/` に生成する。`task quint:traces:escape` は、呪文で抜けることと、既定のトレースに現れにくい操作に絞り、`traces-escape/` に生成する
- 互いに独立なので、モデルを変えたら5つを同時に実行してよい
- モデルに違反があると生成は失敗し、既存の `traces/` は置き換わらない

## トレース（ITF 形式）の読み方

- ファイルは `{"#meta": ..., "vars": [...], "states": [...]}`
- `states` の各要素が1ステップ後の状態。モデルの変数に加えて次の2つが入る
  - `mbt::actionTaken`: そのステップで実行された action 名（最初は `init`）
  - `mbt::nondetPicks`: `nondet` で選ばれた値（action の入力パラメータ）。変数名ごとに `{"tag": "Some", "value": 値}` で入り、そのステップで選ばれなかった変数は `{"tag": "None", ...}`
  - `mbt::actionTaken` には `step` ではなく、実際に実行された内側の action 名（例: `inc`）が入る
- 値の表現
  - 整数: `{"#bigint": "3"}`
  - 集合: `{"#set": [...]}`、マップ: `{"#map": [[k, v], ...]}`、タプル: `{"#tup": [...]}`
  - 列挙・バリアント: `{"tag": "Rejected", "value": "max"}`（値のないものは `"value": {"#tup": []}`）

## テストアダプタ

- 置き場所: `tests/mbt/`
- 役割
  1. `traces/*.itf.json` を順に読む
  2. 各ステップの `mbt::actionTaken` に対応する実装の操作を、`mbt::nondetPicks` の引数で呼ぶ
  3. 実装の状態（または応答）をモデルの変数と比較する
- トレースを通して再生するのではなく、1ステップごとに、直前のモデルの状態を実装に移して同じ操作をし、結果を比べる。未実装の操作が途中にあっても、残りを確かめられる
- action 名と実装の操作の対応表は、アダプタのコード内（`tests/mbt/traces.test.ts` の `ACTIONS`）に1か所だけ置く。未実装の操作は、作る Issue の番号とともに `PLANNED` に書き、実装したら移す。出てくることの少ない操作は `RARE` に置き、出てきたときだけ比べる
- 異常系の action（`lastResult` が `Rejected` になるもの）も、実装がエラーを返すことを確かめる
- 実行は `task test:mbt` にまとめる
