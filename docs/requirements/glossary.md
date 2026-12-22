# 用語集

この仕様で使う言葉の正。書き方は [spec-method.md](../process/spec-method.md)。
「Alloy / Quint の対応」列は、形式検証（段階2）の後に加える。

【補】は、人間の回答になく Claude が補ったもの。一覧は [requirements.md](requirements.md#7-補った判断)。

## アクター

| 識別子 | 日本語名 | 役割 |
| --- | --- | --- |
| `Player` | プレイヤー | 操作する人間。1人だけ |
| `GameSystem` | システム | 生成、判定、モンスターの行動、保存を行う |

## 全体

| 識別子 | 日本語名 | 概要・主な属性 | 状態 |
| --- | --- | --- | --- |
| `Game` | ゲーム | roster, party, scenario, dungeon, turn | `GameMode` = `Town`（街）/ `Exploration`（移動）/ `Camp`（キャンプ）/ `Combat`（戦闘） |
| `Turn` | ターン | 移動画面の時間の単位 | - |
| `Round` | ラウンド | 戦闘の時間の単位。1ラウンド = 1ターン | - |
| `Expedition` | 冒険 | ダンジョンに入ってから街に戻るまで | - |
| `SaveData` | セーブデータ | JSON。formatVersion と Game 全体 | - |

## キャラクター

| 識別子 | 日本語名 | 概要・主な属性 | 状態 |
| --- | --- | --- | --- |
| `Character` | キャラクター | name, race, alignment, class, attributes, age, level, xp, hp, maxHp, mp（系統とレベル別）, gold, inventory, abrielUnlocked | `LifeStatus` = `Ok` / `Asleep` / `Paralyzed` / `Petrified` / `Dead` / `Ashes` / `Lost`。毒 `poisoned` と沈黙 `silenced` は別の属性 |
| `Roster` | 登録名簿 | 作成済みキャラクターの集まり | - |
| `Party` | パーティ | 並び順のあるキャラクターの列。position, activeEffects, keyItems | - |
| `Race` | 種族 | `Human` / `Elf` / `Dwarf` / `Gnome` / `Halfling` | - |
| `CharacterClass` | クラス | `Fighter` / `Mage` / `Priest` / `Thief` / `Bishop` / `Samurai` / `Lord` / `Ninja` | - |
| `Alignment` | 属性 | `Good` / `Neutral` / `Evil` | - |
| `Attributes` | 能力値 | strength, iq, piety, vitality, agility, luck | - |
| `Hidden` | 隠れている | THIEF / NINJA が戦闘中になれる状態。AC が良くなり、バックスタブができる | 隠れている / いない |
| `Backstab` | バックスタブ | 隠れた状態から行う、威力の高い攻撃 | - |
| `Cover` | かばう | FIGHTER が仲間を1人選び、そのラウンドの物理攻撃を代わりに受ける行動 | - |
| `Prayer` | 祈り | PRIEST がいると、休憩が安全で速くなる特徴 | - |
| `TurnUndead` | 退魔 | PRIEST / BISHOP / LORD がアンデッドを消し去る（解呪）、または近づけない特徴。商店で呪いを解く「解呪」とは別 | - |

- **行動可能**（`can_act`）: LifeStatus が `Ok` であること
- **戦闘不能**（`is_down`）: LifeStatus が `Paralyzed` / `Petrified` / `Dead` / `Ashes` / `Lost` のどれかであること。`Asleep` は含めない
- **全滅**（`wiped`）: パーティの全員が戦闘不能であること

## アイテムと呪文

| 識別子 | 日本語名 | 概要・主な属性 | 状態 |
| --- | --- | --- | --- |
| `Item` | アイテム | kind, name, spellEffect, cursed, curseKnown | `ItemLocation` = 所持 / 床 / 宝箱 / 商店 |
| `ItemKind` | 種別 | `Weapon` / `Armor` / `RangedWeapon` / `Ammo` / `Throwable` / `Potion` / `Scroll` / `MagicItem` / `Marker` | - |
| `CursedItem` | 呪われた品 | 同じ名前の通常品とは別の品。例: 「切り裂きの剣」と「切り裂きの剣(呪)」 | 呪いが判明 / 未判明 |
| `KeyItem` | キーアイテム | シナリオの条件を満たす品。`Item` とは別で、パーティ共有の専用枠に入る | 未入手 / 所持 / 使用済み |
| `Marker` | 目印 | 安い消費アイテム。ダンジョンに置くと MALOR の行き先になる（パンくず） | 所持 / 設置済み |
| `WarpDestination` | ワープ先 | MALOR で選べる場所。設置済みの目印か、シナリオが加えた場所 | - |
| `Spell` | 呪文 | school（`Mage` / `Priest`）, level 1〜7, usableIn, hasRange, hasArea, targetScope, duration | - |
| `EffectDuration` | 効果の長さ | `Instant` / `CombatOnly` / `ShortTurns` / `LongTurns` / `WholeExpedition`（冒険中） | - |
| `ActiveEffect` | 有効な効果 | spell, remainingTurns | 有効 / 消滅 |

## ダンジョン

| 識別子 | 日本語名 | 概要・主な属性 | 状態 |
| --- | --- | --- | --- |
| `Dungeon` | ダンジョン | floors。シナリオの状態とは分けた「形状」 | - |
| `Floor` | 階 | depth, cells, rooms | - |
| `Room` / `Corridor` | 部屋 / 道 | マスの集まり | - |
| `Cell` | マス | terrain, explored, item | `Lighting` = `Lit` / `Dark`（呪文で明るくなる暗闇）/ `DarkZone`（ならない暗闇） |
| `Door` | ドア | hidden, locked | 隠れている / 発見済み、施錠 / 解錠 |
| `Trap` | 罠 | trapType, position | 隠れている / 発見済み / 解除済み |
| `Chest` | 宝箱 | trapType（なしも可）, contents | 未開封 / 開封済み |
| `Stairs` / `Elevator` | 階段 / エレベーター | 接続する階、condition | 使用可 / 条件未達 |

## モンスターと戦闘

| 識別子 | 日本語名 | 概要・主な属性 | 状態 |
| --- | --- | --- | --- |
| `Monster` | モンスター | kind, hp, status, invisible | 生存 / 睡眠など / 死亡 |
| `MonsterGroup` | グループ | 同種のモンスターの並び | - |
| `MonsterParty` | モンスターパーティ | グループの列（最大4）、letter, position, lostSightTurns, friendly | `MonsterMode` = `IdleAsleep` / `IdleWandering` / `Hostile` |
| `Formation` | 編成 | モンスターパーティの組み合わせ | - |
| `LetterMap` | 文字の割り当て | 階ごとの、文字から編成への対応。シナリオが持つ | - |
| `Combat` | 戦闘 | participants, summoned, round | 進行中 / 勝利 / 離脱 / 全滅 |
| `Boss` | 最後のボス | シナリオの目的となる敵。ABRIEL を使う | - |

- **非戦闘モード**: `IdleAsleep` と `IdleWandering`。まとめて `Idle` と書く
- **戦闘モード**: `Hostile`。ゲームの状態である `Combat` とは別のもの
- **不確定名**: 正体が分かる前のモンスターの呼び名（例: 小さな人型の生物）。アイテムにはない

## シナリオ

| 識別子 | 日本語名 | 概要・主な属性 | 状態 |
| --- | --- | --- | --- |
| `Scenario` | シナリオ | goal, floorCount, letterMap, keyItems, events, conditions, warpDestinations | `Active`（進行中）/ `GoalMet`（目的を果たした）/ `Completed`（街に戻り達成）/ `Abandoned`（中断） |
| `ScenarioGoal` | 目的 | 魔法使いを倒す / 魔除けを取り戻す / 財宝を得る / 姫を助ける / 秘宝を取り戻す、など | 未達成 / 達成 |
| `OneTimeEvent` | イベントA | 一度だけ起きる | 未発生 / 発生済み |
| `RepeatableEvent` | イベントB | 何度も起きる（泉、強制送還など） | - |
| `PassageCondition` | 通行条件 | 階段・エレベーター・扉に付く条件 | 未達 / 達成 |

## 移動画面の記号

| 記号 | 意味 | 記号 | 意味 |
| --- | --- | --- | --- |
| `@` | プレイヤーのパーティ | `$` | 宝箱 |
| `.` | 床 | `)` | 武器（弾と投擲物を含む） |
| `-` `\|` | 壁 | `]` | 鎧 |
| `+` | ドア | `%` | その他のアイテム |
| `#` | 道 | `"` | キーアイテム |
| `^` | 罠 | `?` | イベントA |
| `>` `<` | 下り階段、上り階段 | `!` | イベントB |
| `~` | エレベーター | `_` | 設置した目印【補】 |
| `a`〜`z` | 少数のモンスターパーティ | `A`〜`Z` | 多数のモンスターパーティ |
| 空白 | 暗闇、未踏破 | | |
