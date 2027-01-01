# 種族・クラス・能力値・レベルが効くところ

どれが何に効くかの索引。値と式はここに書かず、正の場所へリンクする。決まりの正は [requirements.md](../requirements/requirements.md)。

- 装備、呪文、使う品の効果は含めない
- 表の文書: [戦闘](combat.md)、[街](town-rules.md)、[データ表](data-tables.md)。表番号（T-01 など）の置き場所は [data-tables.md](data-tables.md)、`rules.json` は [src/data/rules.json](../../src/data/rules.json)
- 「—」は、効かないこと。種族は、下の列のほかには、能力値の初期値（T-01）だけに効く

## 攻撃

| 項目 | クラス | 能力値 | レベル | 値 | 式 |
| --- | --- | --- | --- | --- | --- |
| 命中 | 効く | 力 | 効く | T-03、T-12 の `damage` | [戦闘](combat.md#式) |
| 弓と石弓の命中 | さらに効く（REQ-128） | 命中と同じ | 命中と同じ | T-03 の `bowHit` | [戦闘](combat.md#式) |
| 投擲の命中とダメージ | 効く（REQ-259） | 力 | 命中だけ | T-03 の `throw…` | [戦闘](combat.md#式) |
| 毒の瓶を投げるときの命中 | 投擲の命中と同じ | 力 | 効く | T-03 の `throw…` | [melee.ts](../../src/domain/melee.ts) の `lobHit` |
| 攻撃の回数 | 効く | — | 効く | T-03 の `attacks…` | [戦闘](combat.md#式) |
| ダメージ | NINJA の素手だけ | 力 | — | T-12 の `damage` | [戦闘](combat.md#式) |
| 首切り | NINJA | — | 効く | T-12 の `beheading` | [戦闘](combat.md#打撃の効果) |
| バックスタブ | THIEF と NINJA だけ | 命中とダメージに同じ | 命中と回数に同じ | T-12 の `backstab` | [戦闘](combat.md#クラスごとの行動) |
| 解呪 | PRIEST、BISHOP、LORD だけ | — | 効く | T-12 の `dispel` | [戦闘](combat.md#クラスごとの行動) |
| 敵に呪文を防がれにくいこと | — | MAGE の呪文は知恵、PRIEST の呪文は信仰心 | 効く | `rules.json` の `foeResist` | REQ-238 |
| 移動画面の呪文の射程 | — | — | 効く | `rules.json` の `range` | [fieldSpells.ts](../../src/domain/fieldSpells.ts) |

## 防御

| 項目 | 種族 | クラス | 能力値 | レベル | 値 | 式 |
| --- | --- | --- | --- | --- | --- | --- |
| AC | — | LORD と、何も装備していない NINJA（REQ-150） | — | 何も装備していない NINJA だけ | T-03 の `acBonus`、`unarmoredNinja` | [街](town-rules.md#装備) |
| 抵抗（毒・麻痺・石化・首切り・ブレス・沈黙・一部の罠） | 効く | 効く | 運 | 効く | T-03 の `resistance` | [データ表](data-tables.md#罠と耐性の計算) |
| 呪文への耐性 | — | 効く（REQ-146） | — | 効く | T-03 の `spellResistance` | [戦闘](combat.md#呪文) |
| 敵の KATINO の眠りと BADI の即死を防ぐこと | — | — | — | 効く | T-08 の `memberResist` | [戦闘](combat.md#呪文) |
| HP の上限 | — | 効く | 生命力 | 効く | T-03 の `hpDie`、`extraHpDice`、`vitalityHp` | [街](town-rules.md#宿屋) |
| 隠れる | — | THIEF と NINJA だけ | 素早さ | 効く | T-12 の `hiding` | [戦闘](combat.md#クラスごとの行動) |
| かばう | — | FIGHTER だけ（REQ-151） | — | — | `rules.json` の `combat` | [戦闘](combat.md#クラスごとの行動) |

「抵抗」と「呪文への耐性」は別の判定。沈黙の呪文のように、どちらかで防げばよいものもある。

## 戦闘のほかの判定

| 項目 | クラス | 能力値 | レベル | 値 | 式 |
| --- | --- | --- | --- | --- | --- |
| 行動の順番 | — | 素早さ | — | T-12 の `initiative` | [戦闘](combat.md#式) |
| 正体を見破る | — | 知恵、信仰心 | 効く | T-12 の `identification` | [戦闘](combat.md#式) |
| 逃走 | — | — | パーティの合計 | `rules.json` の `combat` | [戦闘](combat.md#逃走の確率) |

## 探索と回復

| 項目 | クラス | 能力値 | レベル | 値 | 式 |
| --- | --- | --- | --- | --- | --- |
| 暗い所で見える距離 | 効く | — | — | T-15 の `sight` | [vision.ts](../../src/domain/vision.ts) |
| 罠と隠しドアを探す | 効く | — | THIEF と NINJA | T-15 の `search` | [search.ts](../../src/domain/search.ts) |
| 解錠 | THIEF と NINJA だけ（REQ-59） | — | 効く | T-15 の `unlock` | [unlock.ts](../../src/domain/unlock.ts) |
| 罠を解除する、宝箱の罠を外す | 効く | 失敗したときの作動だけ、素早さ | 効く | T-15 の `disarm`、`disarming` | [データ表](data-tables.md#罠と耐性の計算) |
| 宝箱の罠を見破る | 効く | 素早さ | — | T-15 の `inspect` | [データ表](data-tables.md#罠と耐性の計算) |
| ピットを避ける | — | 素早さ | — | T-10 | [データ表](data-tables.md#罠と耐性の計算) |
| 退魔 | PRIEST、BISHOP、LORD だけ（REQ-149） | — | 効く | T-16 | [repel.ts](../../src/domain/repel.ts) |
| 休憩の回復 | — | 生命力 | 効く | `rules.json` の `rest` | [rest.ts](../../src/domain/rest.ts) |
| 蘇生の成功 | — | 生命力 | — | 寺院は T-11、呪文は T-08 | [temple.ts](../../src/domain/temple.ts)、[spells.ts](../../src/domain/spells.ts) |
| 呪文の習得と MP | 効く | 習得だけ、知恵か信仰心 | 効く | T-07 | [街](town-rules.md#宿屋) |
| メイン依頼に進めるか（REQ-295） | — | — | パーティの1人以上が 13（死亡した者なども含む） | `rules.json` の `guild.advance` | [guild.ts](../../src/domain/guild.ts) |
| ギルドの一覧の、最初の小さな依頼の難しさ | — | — | パーティで最も高い者（死亡した者なども含む） | `rules.json` の `guild.minor` | [guild.ts](../../src/domain/guild.ts) |
