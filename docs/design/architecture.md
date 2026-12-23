# アーキテクチャ

ゲームの規則と画面の分け方、1つの操作が処理される流れ、テストのつなぎ方を決める。
判断の理由は [ADR 0003](../adr/0003-tech-stack.md) と [ADR 0004](../adr/0004-pure-domain.md)。用語は [glossary.md](../requirements/glossary.md)。

## 層

```mermaid
flowchart LR
  main[main.tsx<br>組み立て] --> ui & infra
  ui[ui<br>画面とキー入力] --> app[application<br>ゲームの進行]
  infra[infrastructure<br>ファイル・乱数の種] --> app
  app --> domain[domain<br>ゲームの規則]
  data[data<br>データ表] --> domain
  main --> data
```

矢印は import してよい向き。

| 層 | 責任 | してはいけないこと |
| --- | --- | --- |
| `src/domain/` | 規則の全て。操作の可否、状態の変化、生成と判定、不変条件の検査 | DOM、React、`Math.random`、時刻を使う |
| `src/application/` | 今の `Game` を持ち、入力を1つずつ `domain` に渡す。大文字の移動の繰り返し、上書きの確認、セーブと読み込みの手順 | 規則を書く。ブラウザの機能を直接使う（必要なものは interface で宣言する） |
| `src/infrastructure/` | `application` の interface の実装。ダウンロード、ファイルの読み込み、形式の検証、乱数の種 | 規則を書く |
| `src/ui/` | 状態を表示し、キーとクリックを操作に変える | 可否を自分で判定する。規則の側に問い合わせて、選べない項目と理由を示す |
| `src/data/` | [データ表](data-tables.md) | 処理を書く |

境界は、ESLint の設定（`tests/architecture.test.ts` で検査）と、DOM の型を外した型チェック（`tsconfig.core.json`）で守る。

## 状態

- `Game` は変更不可の値として扱い、操作のたびに新しい `Game` を返す
- キャラクターやダンジョンなど保存するものの型は、[schema/save-data.schema.json](../../schema/save-data.schema.json) から生成したものを `domain` でもそのまま使う（同じ型を2度書かない）
- 保存しないものだけを `domain` で足す

| 項目 | 意味 |
| --- | --- |
| `mode` | `Exploration` と `Combat` を加えた4つ |
| `phase` | `Input` / `MonsterPhase` / `JoinPhase` / `WarpChoice` / `FriendlyChoice`。最初の4つは [types.qnt](../models/quint/types.qnt) と同じ。`FriendlyChoice` は「戦う / 見逃す」の選択待ち（REQ-131） |
| `combat` | 参加者、召喚、隠れている者、ラウンド、開始時の死亡者、`CombatOnly` の効果 |

- 区画の番号や、安全な行き先の表（[dungeon-generation.md](dungeon-generation.md)）は形状から計算できるので、`Game` にもセーブデータにも入れず、`Dungeon` ごとに計算結果を覚えておく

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

- `Command` は [操作ごとの契約](../requirements/requirements.md#操作ごとの契約dbc) の操作と1対1の型。例: `{ type: 'Move', direction, pickUp }`
- `execute` は操作そのもの、`advance` は `MonsterTurn` か `JoinCombat` を1つ進める。順序は [ADR 0002](../adr/0002-game-state-transitions.md) のとおり
- `context` は、`dice`（乱数）、`tables`（データ表）、`rules`（[数値の初期値](../requirements/requirements.md#5-数値の初期値) と人数などの上限）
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

- 実際のゲーム: `Game.rngState` から始まる疑似乱数（sfc32）。終わったときの内部状態を新しい `Game` に入れるので、同じ状態と同じ操作からは同じ結果になる。拒否したときは進めない
- `rngState` は保存する。読み込み直して同じ操作をすると、同じ結果になる（INV-21）
- テスト: 質問ごとに答えを決めておける `Dice` を使う

## 形式モデルとの突き合わせ（MBT）

[model-based-testing.md](../process/model-based-testing.md) のアダプタは、次の対応で作る。

| モデル | 実装 |
| --- | --- |
| action（`move` など） | `execute` に渡す `Command` |
| `monsterTurn`、`joinCombat` | `advance` |
| `nondetPicks` の `wander1`〜、`sights`、`wakes`、`hit` など | `Question` の種類ごとの `Dice` の答え |
| `MAX_PARTY` などの縮めた定数 | `context.rules` |
| 2階・各8マスの配置、3クラス、HP 2 | テスト用の `Dungeon` とデータ表 |
| `lastResult` の `Rejected(理由)` | `Rejected(理由)`。理由の名前はモデルに揃える |

`Game` の比較は、モデルにある項目だけを取り出して行う。

## シナリオと形状

`Scenario`（状態）と `Dungeon`（形状）は別の値で、互いを ID で参照する。生成の関数も分ける。

- `createScenario(context)`: 目的、キーアイテム、条件、階数、文字の割り当て
- `createDungeon(scenario, context)`: 形状と配置。`scenario` は読むだけで変えない（INV-11）

詳細は [dungeon-generation.md](dungeon-generation.md)。

## セーブと読み込み

- セーブ: `Game` から保存する項目を取り出し、`formatVersion` を付けた JSON をダウンロードさせる。乱数の種ではなく**形状そのもの**を保存する。生成の方法を後で変えても、古いセーブデータの形状が変わらないようにするため（REQ-112）
- 大きさの目安: 80×24・10階で、地図の部分が約 58 KB。120×60 なら約 216 KB
- 読み込み: 次の順に調べ、1つでも失敗したら今の状態を保って理由を示す（REQ-114）

```mermaid
flowchart LR
  F[ファイル] --> S{5 MB 以下?} --> J{JSON?} --> V{版が対応?} --> C{スキーマに合う?} --> I{不変条件を満たす?} --> G[Game]
```

- スキーマで表せない規則（ID の参照先がある、hp ≤ maxHp、地図の行の長さが幅と同じ、など）は `domain` の不変条件の検査で調べる。同じ検査を、テストで全ての操作の後にも行う
- 版を上げたら、古い版から新しい版に変換する関数を足す。最初の公開までは、版を上げずに変えてよい
