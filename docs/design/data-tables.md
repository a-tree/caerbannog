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
- ID は英小文字・数字とハイフンにし、公開した後は変えない（セーブデータに入るため）
- 計算式と確率の規則（T-12 など）は、係数を JSON に、式を `src/domain/` に書く
- `domain` は JSON を直接読まず、`context.tables` で受け取る。テストでは小さな表に差し替える

## 調整する数値

遊びながら変える数値は、[src/data/rules.json](../../src/data/rules.json) の1か所にまとめる。

- 意味は [rules.schema.json](../../schema/tables/rules.schema.json) の `description` に書く（エディターで値の上に表示される）。本作独自の値なので、出典は付けない
- コードに数値を直接書かず、`context.rules` から読む
- 表の1行に属する値（ある呪文の威力など）はその表に、全体に効く値はここに書く
- 値を変えたら `task test` を実行する。範囲を外れた値はスキーマの検査で見つかる
- 次の上限は、壊れたファイルを拒否するためにセーブデータのスキーマにもある。これを超えて増やすときは [save-data.schema.json](../../schema/save-data.schema.json) も直す: 名簿 20 人、パーティ 6 人、敵のグループ 4、行き先の枠 8、階数 5〜10、階の幅と高さ 200、通行条件 4
