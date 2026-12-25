# データ表の置き場所と形式

[必要なデータ表](../requirements/requirements.md#6-必要なデータ表)（T-01〜T-16）を、どこにどう書くか。

- 1つの表を1つの JSON ファイルにする: `src/data/t05-items.json` など（番号と英語名）
- 表ごとのスキーマを `schema/tables/t05-items.schema.json` に置き、`task gen` で型を作る。全ての表がスキーマに合うことをテストで確かめる
- どの行も `sources`（出典の列）を持つ。同じ行でも項目によって出典が違うので、項目を挙げて書く。全ての項目に出典があることをテストで確かめる

```json
"sources": [
  { "fields": ["hp", "attacks"], "kind": "original", "work": "Wizardry I", "url": "…" },
  { "fields": ["bowHit"], "kind": "new", "note": "…" }
]
```

| `kind` | 意味 | ほかに書くこと |
| --- | --- | --- |
| `original` | 原典の値のまま | `work`（作品名）、`url` か資料名 |
| `adjusted` | 原典の値を変えた | 上に加えて `note`（何をなぜ変えたか） |
| `new` | 本作独自の値 | `note`（決め方） |

- 値が分からない行は書かない。仮の値を入れるときは `new` にし、`note` に仮だと書く
- 行どうしの参照は ID で行う。参照先があることをテストで確かめる
- 確率は % の数で、ダイスは `{ "count": 2, "sides": 8, "bonus": 1 }`（2d8+1）で書く
- T-05 と T-06 のアイテムは同じ ID の空間を使う。2つの表をまたいで重複しないことをテストで確かめる
- アイテムは3つの資料で照合した。違いがあるときの選び方は `note` に書く
- 呪われた品は `looksLike` の品と同じ名前にし、`originalName` は画面に出さない（REQ-120）
- 原典のワードナの護符、像、鍵、青いリボンはシナリオの品なので T-05 に入れず、T-14 で扱う
- シナリオの題材は T-14 の一覧にまとめ、シナリオを作るたびに選ぶ。行を足す・文や名前を変えるだけで題材を替えられる。必要な行の数は `task test` が確かめる。規則のテストは、専用の表（[tests/domain/parts.ts](../../tests/domain/parts.ts)）を使うので、題材を変えても影響を受けない
- T-14 の行を消すか ID を変えると、その行を使うセーブデータは読み込めなくなる
- 使うと壊れる品は、残り回数ではなく `breaks` の確率で表す
- ID は、用語集の識別子（`Human`、`Mage` など）があればそれを使い、なければ英小文字・数字とハイフンにする。公開した後は変えない（セーブデータに入るため）
- T-13 の宝箱の段階は、Wizardry I の報酬 10〜19。品の範囲は、原典の不具合で番号がずれているが、原典のままにした（切り裂きの剣は浅い段階に入る）。ただし、ずれのせいで出なくなっていた良い短剣・忍耐の兜・回復の薬は、番号の近い区分に加えた。どの品も店か宝箱で手に入ることを、テストで確かめる
- 計算式と確率の規則（T-12 など）は、係数を JSON に、式を `src/domain/` に書く
- `domain` は JSON を直接読まず、`context.tables` で受け取る。テストでは小さな表に差し替える

詳しい規則のうち、表に書けないものは [town-rules.md](town-rules.md) にある。

## 罠と耐性の計算

式は [traps.ts](../../src/domain/traps.ts) と [resistance.ts](../../src/domain/resistance.ts)、値は T-10 と T-03 の `resistance`。

- ピットに落ちる: 0〜24 の乱数 ＋ 階 が、素早さより大きいとき（Wizardry I）
- 矢が当たる: (AC ＋ 階 ＋ `hitBonus`) ÷ 20 の確率（Rogue の式の、本人のレベルを階に替えたもの）
- 防ぐ: 0〜19 の乱数が、20 − レベル ÷ 5 − 運 ÷ 6 − クラスと種族の修正 以上のとき（Wizardry I。原典では、モンスターの攻撃の毒や石化だけ「より大きい」とき）。呪文への耐性（REQ-146）は、別の表にする（Issue #10）
- 床の罠の解除に成功する: (レベル − 階 ＋ クラスの `disarm`) ÷ 70 の確率（Wizardry I。T-15。上限は `exploration.maxPercent`）。失敗したとき、0〜19 の乱数が担当者の素早さ以上なら作動する。式は [disarm.ts](../../src/domain/disarm.ts)
- 宝箱の罠を見破る: 素早さ × クラスの `inspect` % の確率（Wizardry I。T-15。上限は `exploration.maxPercent`）。失敗したときに作動する判定と、罠を外す判定は、床の罠の解除と同じ（調べるときの原典は、乱数が素早さ「より大きい」とき）。原典の、レベル ÷ 1000 の確率で罠が作動せずに開く規則は入れない。式は [chest.ts](../../src/domain/chest.ts)、罠の効果は [chestTraps.ts](../../src/domain/chestTraps.ts)
- 宝箱の罠のダメージのダイスの個数: 階と同じ（Wizardry I）
- 床の罠のダメージのダイスの個数: 1 ＋ (階 − 1) ÷ `trap.depthPerDie`
- 床の罠の最多: `placement.maxTraps` ＋ 階 ÷ `placement.depthPerTrap`

## 調整する数値

遊びながら変える数値は、[src/data/rules.json](../../src/data/rules.json) の1か所にまとめる。

- 意味は [rules.schema.json](../../schema/tables/rules.schema.json) の `description` に書く（エディターで値の上に表示される）。本作独自の値なので、出典は付けない
- コードに数値を直接書かず、`context.rules` から読む
- 表の1行に属する値（ある呪文の威力など）はその表に、全体に効く値はここに書く
- 値を変えたら `task test` を実行する。範囲を外れた値はスキーマの検査で見つかる
- 次の上限は、壊れたファイルを拒否するためにセーブデータのスキーマにもある。これを超えて増やすときは [save-data.schema.json](../../schema/save-data.schema.json) も直す: 名簿 20 人、パーティ 6 人、敵のグループ 4、行き先の枠 8、階数 5〜10、階の幅と高さ 200、通行条件 4
