# アーキテクチャ

ゲームの規則と画面の分け方、1つの操作が処理される流れ、テストのつなぎ方を決める。
判断の理由は [ADR 0003](../adr/0003-tech-stack.md) と [ADR 0004](../adr/0004-pure-domain.md)。用語は [glossary.md](../requirements/glossary.md)。

## 層

```mermaid
flowchart LR
  main[main.tsx<br>組み立て] --> ui & infra & data
  ui[ui<br>画面とキー入力] --> app[application<br>ゲームの進行]
  infra[infrastructure<br>ファイル・乱数の種] --> app
  app --> domain[domain<br>ゲームの規則]
  ui & infra --> domain
  data[data<br>データ表]
```

矢印は import してよい向き。どの層も、生成した `generated` は使ってよい。データ表は `main.tsx` が読み込み、`context` として渡す。

| 層 | 責任 | してはいけないこと |
| --- | --- | --- |
| `src/domain/` | 規則の全て。操作の可否、状態の変化、生成と判定、不変条件の検査 | DOM、React、`Math.random`、時刻を使う |
| `src/application/` | 今の `Game` を持ち、入力を1つずつ `domain` に渡す。大文字の移動の繰り返し（止まるかどうかは `domain` に聞く）、上書きの確認、セーブと読み込みの手順 | 規則を書く。ブラウザの機能を直接使う（必要なものは interface で宣言する） |
| `src/infrastructure/` | `application` の interface の実装。ダウンロード、ファイルの読み込み、形式の検証、乱数の種 | 規則を書く |
| `src/ui/` | 状態を表示し、キーとクリックを操作に変える | 可否を自分で判定する。規則の側（`session.check` など）に問い合わせて、選べない項目と理由を示す。一覧が空かどうかだけは自分で見てよい |
| `src/data/` | [データ表](data-tables.md) | 処理を書く |

境界は、ESLint の設定（許す組み合わせだけを列挙。`tests/architecture.test.ts` で検査）と、DOM の型を外した型チェック（`tsconfig.core.json`）で守る。

## 状態

- `Game` は変更不可の値として扱い、操作のたびに新しい `Game` を返す
- キャラクターやダンジョンなど保存するものの型は、[schema/save-data.schema.json](../../schema/save-data.schema.json) から生成したものを `domain` でもそのまま使う（同じ型を2度書かない）
- 保存しないものだけを `domain` で足す

| 項目 | 意味 |
| --- | --- |
| `mode` | `Exploration` と `Combat` を加えた4つ |
| `phase` | 入力待ちか、処理の途中か（下の表） |
| `combat` | 参加者、敵のグループの並び（組をまたぐ）、召喚、隠れている者、姿を現して狙われる者、レベルを下げられた者、ラウンド、開始時の死亡者、`CombatOnly` の効果、奇襲したか、倒した敵の経験値、1体でも倒したか解呪で消した組、倒した組（報酬に使う）、キャンプを襲われる前の並び |

| `phase` | 持つ値 | 意味 |
| --- | --- | --- |
| `Input` | - | 操作を待つ |
| `MonsterPhase` | `rested`（休憩で進んだ turn か。祈りが効く。REQ-147） | `MonsterTurn` を待つ |
| `JoinPhase` | - | `JoinCombat` を待つ |
| `WarpChoice` | `warp`、`monstersNext`（選んだ後に `MonsterTurn` があるか。キャンプの呪文で着いたときはない） | ワープ先の登録を待つ。枠に空きがあれば `advance` が登録し、一杯なら選択を待つ（REQ-139, 161） |
| `FriendlyChoice` | `monsterParty`、`pickUp`（`m` で入ったか。入れ替わった後に拾うかを決める） | 「戦う / 見逃す / やめる」を待つ（REQ-131） |
| `BonusAllocation` | `name`、`race`、`alignment`、`generation`（年代。年齢は作成を終えるときに決まる）、`bonus`（決まったボーナス点） | 作成の途中で、配分とクラスを待つ（REQ-18） |

`FriendlyChoice` と `BonusAllocation` 以外は [types.qnt](../models/quint/types.qnt) と同じ。宝箱などの、その場のメニュー（REQ-176〜178）は、選ぶまで状態が変わらないので `phase` にせず、`ui` が出す。

- 区画の番号や、安全な行き先の表（[dungeon-generation.md](dungeon-generation.md)）は形状から計算できるので、`Game` にもセーブデータにも入れず、必要なときに計算する（区画は、10階でも1回 1 ms 未満）

## 1つの操作の流れ

```mermaid
sequenceDiagram
  participant U as ui
  participant A as application
  participant D as domain
  U->>A: Command
  A->>D: execute(game, command, context)
  alt 拒否
    D-->>A: Rejected(理由)
    A-->>U: 理由を表示。状態は同じ
  else 受理
    D-->>A: Accepted(game, 出来事)
    loop phase が Input か選択待ちになるまで
      A->>D: advance(game, context)
      D-->>A: game, 出来事
    end
    A-->>U: 新しい game と出来事
  end
```

- `Command` は、プレイヤーの操作を表す型。例: `{ type: 'Move', direction, pickUp }`
  - [操作ごとの契約](../requirements/requirements.md#操作ごとの契約dbc) にある、プレイヤーが始める操作
  - 作成の契約（`CreateCharacter`）は、`StartCreation`（名前・種族・属性・年代）、`CreateCharacter`（配分・クラス）、`CancelCreation`（やめる）の3つに分ける。間にボーナス点の抽選があるため
  - 契約の表にない操作: パーティから外す、削除（REQ-09, 24）、戦闘の各行動（REQ-83）、選択待ちへの答え（戦う、見逃す、やめる、登録を見送る）
- `execute` は操作そのもの、`advance` は `MonsterTurn`、`JoinCombat`、枠に空きがあるときのワープ先の登録のどれかを1つ進める。順序は [ADR 0002](../adr/0002-game-state-transitions.md) のとおり
- `context` は、`dice`（乱数）、`tables`（データ表）、`rules`（[rules.json](../../src/data/rules.json)）、`createDungeon`（形状の生成と配置。テストでは決まった形状を返すものに差し替える）
- 拒否は例外ではなく戻り値で表す。例外は、起きるはずのない状態（プログラムの誤り）だけに使う
- 「出来事」は、画面の表示に使う記録（命中、罠の作動など）。状態の変化は `game` だけで決まり、出来事を読み飛ばしても困らない
- 上の処理は途中で中断しない1回の呼び出しで終わるので、1つの入力が2回処理されることはない（REQ-07）。大文字の移動の途中や、演出の間に届いた入力は捨てる

## 乱数

`domain` は、乱数を `Dice` に「何のための抽選か」を伝えて求める。

```ts
interface Dice {
  chance(question: Question, probability: number): boolean
  pick<T>(question: Question, candidates: readonly T[]): T
  roll(question: Question, min: number, max: number): number
}
type Question = { kind: 'Wake'; monsterParty: number } | { kind: 'Hit'; attacker: number } // など
```

- 実際のゲーム: 疑似乱数（sfc32。`domain` に置く）。`application` が、`execute` と `advance` を呼ぶたびに次を行う
  1. `game.rngState` から新しい `Dice` を作る
  2. 呼び出しが終わったら、`Dice` の内部状態を、返ってきた `game` の `rngState` に入れる。拒否なら何もしない
- `Dice` を次の呼び出しに使い回さない。乱数の状態は、いつも `Game` の1か所だけにある
- React の状態を更新する関数の中では、`execute` を呼ばない（開発時に2回呼ばれるため）。`application` が `Game` を持ち、`ui` は変化を購読する
- `rngState` は保存する。読み込み直して同じ操作をすると、同じ結果になる（INV-21）
- テスト: 質問ごとに答えを決めておける `Dice` を使う

## 視界

実装は [vision.ts](../../src/domain/vision.ts)。規則は [requirements.md](../requirements/requirements.md#視界)。

- 見えるマスは `Game` に入れず、`visibleCells` でそのつど求める（階の全体で 80×24 なら 1〜4 ms）。今見えていないマスは、階の `explored` で分かる（`0` は知らない、`1` は見たことがある、`2` は DUMAPIC などの地図で知っただけ）
- マスの中心を結ぶ直線が、壁とドアを通らなければ見える。モンスターの視認（REQ-75）にも、同じ `hasLineOfSight` を使う
- 壁とドアは、線ではなく「見えている明るい床に隣り合うか」で決める。線だけだと、手前の壁に遮られて、同じ壁の先が見えなくなるため
- `explored` は、`Exploration` で入力を待つ状態になるたびに書く（入ったとき、モンスターの行動の後、キャンプを出たとき。キャンプを襲われたときも書く）。効果が切れる前や階を移る前に見えていた所も、残らず記録される。`DarkZone` では立ったマスだけを書き、落とし穴のマスは落ちるときに書く
- 地図の呪文（`mapFloor`）は、岩でない `0` のマスと、壁に見えていた隠しドアのマスを `2` にする。`2` のマスには、地形・階段・エレベーターだけを描く。見えるか立つかすれば `1` になる

## 形式モデルとの突き合わせ（MBT）

[model-based-testing.md](../process/model-based-testing.md) のアダプタは、次の対応で作る。

| モデル | 実装 |
| --- | --- |
| action（`move` など） | `execute` に渡す `Command` |
| `moveIntoMonster`、`passFriendly` | 友好的な相手なら2つの `Command`: `Move` と、`FriendlyChoice` への答え |
| action の引数 `layout` | `context.createDungeon` が返す形状 |
| `monsterTurn`、`joinCombat`、`reinforcementWaits`、`registerWarp` | `advance` |
| `fleeFails` | `Flee`。モデルでは拒否（`NoFleeCell`）だが、実装では受理して `FleeFailed` を知らせる |
| `nondetPicks` の `wander1`〜、`sights`、`wakes`、`hit` など | `Question` の種類ごとの `Dice` の答え |
| `MAX_PARTY` などの縮めた定数 | `context.rules` |
| 2階・各8マスの配置、3クラス、HP 2 | テスト用の `Dungeon` とデータ表 |
| `lastResult` の `Rejected(理由)` | `Rejected(理由)`。理由の名前はモデルに揃える |

`Game` の比較は、モデルにある項目だけを取り出して行う。

## シナリオと形状

`Scenario`（状態）と `Dungeon`（形状）は別の値で、互いを ID で参照する。生成の関数も分ける。

- `createBoard(game, context)`: 依頼の一覧。信頼の段階ごとの格の表（`BOARD_RANKS`）に合う3件。依頼ごとに、格、目的、依頼者、背景、階数、強さの範囲、目安のレベル、報酬、集める品か標的を決める（[guild.ts](../../src/domain/guild.ts)）。受けた依頼は、一覧が新しくなっても残るように、`Scenario` にも写しておく
- `createScenario(commission, context)`: 受けた依頼の目的と階数に合う、キーアイテム、条件、文字の割り当て（[scenario.ts](../../src/domain/scenario.ts)、[encounters.ts](../../src/domain/encounters.ts)）
- `createDungeon(scenario, context)`: 形状と配置。宝箱の品とモンスターには `context.nextId` から番号を付け、呼ぶ側（`renewDungeon`）が `nextId` を進める。`scenario` は読むだけで変えない（INV-11）

詳細は [dungeon-generation.md](dungeon-generation.md)。

## セーブと読み込み

- セーブ: `Game` から保存する項目を取り出し、`formatVersion` と設定（`settings`）を付けた JSON をダウンロードさせる。乱数の種ではなく**形状そのもの**を保存する。生成の方法を後で変えても、古いセーブデータの形状が変わらないようにするため（REQ-112）
- 大きさの目安: 80×24・10階で、地図の部分が約 58 KB。120×60 なら約 216 KB
- 読み込み: 次の順に調べ、1つでも失敗したら今の状態を保って理由を示す（REQ-114）

```mermaid
flowchart LR
  F[ファイル] --> S{5 MB 以下?} --> J{JSON?} --> V{版が対応?} --> C{スキーマに合う?} --> N{要素の数が上限以下?} --> I{不変条件を満たす?} --> G[Game]
```

- 要素の数を先に調べるのは、多すぎると安全な状態の計算が終わらず、画面が固まるため
- ID で表を引くときは `Map` を使う（ファイルの値をオブジェクトの添字にしない）
- スキーマで表せない規則（ID の参照先がある、hp ≤ maxHp、地図の行の長さが幅と同じ、など）は `domain` の不変条件の検査で調べる。同じ検査を、テストで全ての操作の後にも行う
- 版を上げたら、古い版から新しい版に変換する関数を足す。最初の公開までは、版を上げずに変えてよい。変換は [save-upgrade.ts](../../src/infrastructure/save-upgrade.ts)。版2で、続けて休憩した回数をなくし、`fromRest` を `strongWanderer` に変えた。休憩で現れるはずだった編成は強すぎるので除くため、版1のシナリオには強い徘徊者が現れない（Issue #125）。版3で、設定を足した（Issue #135）。版4で、称号を足した。前に達成した者は分からないので、版3までの者は称号を持たない（Issue #12）。版5で、冒険者ギルドを足した。前の `Completed` は `Reported` にし、途中のシナリオの依頼者と報酬は、街でギルドを開いたときに決める（Issue #183）。版6で、小さな依頼と、収集品と標的を足した。受けている依頼はそのまま続け、一覧は空にして、次にギルドを開いたときに作り直す（Issue #184）。版7で、信頼の段階と、依頼の格を足した。報告した数は小さな依頼として引き継ぎ、受けている依頼は格を持たない（`rank` が null）。称号を得られるかは、受けたときに決めた `honors` のまま（Issue #185）
- 設定（REQ-254）は規則に影響しないので、`Game` には入れず、`session` が `Game` と並べて持つ
