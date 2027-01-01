# 用語集

この仕様で使う言葉の正。書き方は [spec-method.md](../process/spec-method.md)。
「Alloy / Quint の対応」列は、形式検証のモデルでの名前。「-」はモデルで扱わないもの。「Quint:」の後が Quint の名前で、その前が Alloy の名前。

【補】は、人間の回答になく Claude が補ったもの。一覧は [requirements.md](requirements.md#7-補った判断)。

## アクター

| 識別子 | 日本語名 | 役割 |
| --- | --- | --- |
| `Player` | プレイヤー | 操作する人間。1人だけ |
| `GameSystem` | システム | 生成、判定、モンスターの行動、保存を行う |

## 全体

| 識別子 | 日本語名 | 概要・主な属性 | 状態 | Alloy / Quint の対応 |
| --- | --- | --- | --- | --- |
| `Game` | ゲーム | roster, party, scenario, commissionBoard, guildTrust, dungeon, turn | `GameMode` = `Town`（街）/ `Exploration`（移動）/ `Camp`（キャンプ）/ `Combat`（戦闘）。ゲームを始める前の画面は含めない | `Game`、`GameMode`。Quint: `Game`、`GameMode` |
| `Turn` | ターン | 移動画面の時間の単位。戦闘の1ラウンドと、キャンプで呪文かアイテムを使うことも、1ターン | - | Quint: `game.turn` |
| `Round` | ラウンド | 戦闘の時間の単位。1ラウンド = 1ターン | - | Quint: `game.combat.round` |
| `Expedition` | 冒険 | ダンジョンに入ってから街に戻るまで | - | - |
| `SaveData` | セーブデータ | JSON。formatVersion、settings、Game 全体 | - | Quint: `SaveData`（設定は扱わない） |
| `Settings` | 設定 | messageSeconds（メッセージ表示時間）。遊ぶ人が選び、規則には影響しない | - | - |

## キャラクター

| 識別子 | 日本語名 | 概要・主な属性 | 状態 | Alloy / Quint の対応 |
| --- | --- | --- | --- | --- |
| `Character` | キャラクター | name, race, alignment, class, attributes, age, level, xp, hp, maxHp, mp（系統とレベル別）, gold, inventory, abrielUnlocked, honored（称号「>」） | `LifeStatus` = `Ok` / `Asleep` / `Paralyzed` / `Petrified` / `Dead` / `Ashes` / `Lost`。毒 `poisoned` と沈黙 `silenced` は別の属性 | `Character`、`LifeStatus`、`Game.abrielUnlocked`。Quint: `Character`、`LifeStatus`（沈黙は扱わない） |
| `Roster` | 登録名簿 | 作成済みキャラクターの集まり | - | `Game.roster`。Quint: `game.roster` |
| `Party` | パーティ | 並び順のあるキャラクターの列。position, activeEffects, keyItems | - | `Game.party`（seq）。Quint: `game.party` |
| `Race` | 種族 | `Human` / `Elf` / `Dwarf` / `Gnome` / `Halfling` | - | - |
| `CharacterClass` | クラス | `Fighter` / `Mage` / `Priest` / `Thief` / `Bishop` / `Samurai` / `Lord` / `Ninja` | - | `CharacterClass`。Quint: `CharacterClass`（3つだけ） |
| `Alignment` | 属性 | `Good` / `Neutral` / `Evil` | - | - |
| `Generation` | 年代 | Teens, Twenties, Thirties, Forties。作成で選ぶもの。レベルの上昇では、選んだ年代ではなく、そのときの年齢の年代（10代まで〜60代から）を使う | - | - |
| `Attributes` | 能力値 | strength, iq, piety, vitality, agility, luck | - | - |
| `Hidden` | 隠れている | THIEF / NINJA が戦闘中になれる状態。敵に狙われず、バックスタブができる | 隠れている / いない | `Game.hiddenCharacters`。Quint: `combat.hiddenCharacters` |
| `Backstab` | バックスタブ | 隠れた状態から行う、威力の高い攻撃 | - | - |
| `Cover` | かばう | FIGHTER が仲間を1人選び、そのラウンドの物理攻撃を代わりに受ける行動 | - | - |
| `Prayer` | 祈り | PRIEST がいると、休憩した turn だけ、敵に気づかれる距離が縮む特徴 | - | - |
| `TurnUndead` | 退魔 | PRIEST / BISHOP / LORD がアンデッドを消し去る（解呪）、または近づけない特徴。商店で呪いを解く「解呪」とは別 | - | Quint: `isRepelled`（近づけない特徴だけ） |

- **行動可能**（`can_act`）: LifeStatus が `Ok` であること
- **戦闘不能**（`is_down`）: LifeStatus が `Paralyzed` / `Petrified` / `Dead` / `Ashes` / `Lost` のどれかであること。`Asleep` は含めない
- **全滅**（`wiped`）: パーティの全員が戦闘不能であること
- 戦闘不能と全滅は、Alloy では `downCharacters` と `wiped`

## アイテムと呪文

| 識別子 | 日本語名 | 概要・主な属性 | 状態 | Alloy / Quint の対応 |
| --- | --- | --- | --- | --- |
| `Item` | アイテム | kind, name, spellEffect, cursed, curseKnown, coated（毒を塗った武器） | `ItemLocation` = 所持 / 床 / 宝箱 / 商店 / 設置済み（目印だけ） | `Item`。場所は `inventory` / `itemOnFloor` / `itemInChest` / `shopStock` / `markerPlacedAt` |
| `ItemKind` | 種別 | `Weapon` / `Armor` / `RangedWeapon` / `Ammo` / `Throwable` / `Potion` / `Scroll` / `MagicItem` / `Marker` | - | - |
| `CursedItem` | 呪われた品 | 同じ名前の通常品とは別の品。例: 「切り裂きの剣」と「切り裂きの剣(呪)」 | 呪いが判明 / 未判明 | - |
| `KeyItem` | キーアイテム | 通行条件か目的に必要な品。`Item` とは別で、パーティ共有の専用枠に入る | 未入手 / 所持 / 使用済み | `KeyItem`、`heldKeyItems` / `usedKeyItems`（どちらにもなければ未入手）。Quint: `scenario.heldKeyItems` / `usedKeyItems` |
| `Marker` | 目印 | 安い消費アイテム。ダンジョンに置くと MALOR の行き先になる（パンくず）。ダンジョンを出ると消える | 所持 / 設置済み | `Marker`、`Game.markerPlacedAt`。Quint: `Character.markers`（所持）、`dungeon.markerPlacedAt`（設置済み） |
| `WarpDestination` | ワープ先 | MALOR で選べる場所。設置済みの目印か、シナリオが加えた場所。両方で同じ枠を使う。シナリオのワープ先は形状を作り直しても残る | シナリオのワープ先は 未登録 / 登録済み | `WarpDestination`、`Game.registeredWarps`、`WarpRegistration`。Quint: `scenario.registeredWarps` |
| `Spell` | 呪文 | school（`Mage` / `Priest`）, level 1〜7, usableIn, hasRange, hasArea, targetScope, duration | - | Quint: `Spell`（効果が残る3つだけ） |
| `EffectDuration` | 効果の長さ | `Instant` / `CombatOnly` / `ShortTurns` / `LongTurns` / `WholeExpedition`（冒険中） | - | `EffectDuration`（`Instant` は除く）。Quint: `EffectDuration` |
| `ActiveEffect` | 有効な効果 | spell, remainingTurns | 有効 / 消滅 | `ActiveEffect`。Quint: `game.activeEffects` |

## ダンジョン

| 識別子 | 日本語名 | 概要・主な属性 | 状態 | Alloy / Quint の対応 |
| --- | --- | --- | --- | --- |
| `Dungeon` | ダンジョン | floors。シナリオの状態とは分けた「形状」 | - | `Dungeon`。Quint: `Dungeon`、`Layout`（配置） |
| `Floor` | 階 | depth, cells, rooms | - | `Floor`、`Depth`（形状をまたいで同じ階を指す） |
| `Room` / `Corridor` | 部屋 / 道 | マスの集まり | - | `Area` の行を参照。道は `Corridor` |
| `Area` | 区画 | ドア、階段、エレベーター、落とし穴を通らずに行き来できるマスの集まり。必ずパーティをほかへ移すマス（街へのワープ地点、強制送還など）は通り抜けられないので、壁と同じに扱う | - | `Room`（モデルでは部屋と道を区別せず、区画を `Room` と呼ぶ）。道でつながるものは `areaOf` でまとめる。Quint: `areaOf` |
| `FreeCell` | 空きマス | モンスターパーティがいない、通行できるマス。パーティがいるマスも含む | - | - |
| `Cell` | マス | terrain, explored（知らない / 見た / 地図の呪文で知っただけ）, items（複数可） | `Lighting` = `Lit` / `Dark`（呪文で明るくなる暗闇）/ `DarkZone`（ならない暗闇） | `Cell`（`area` が空なら壁）。Quint: `Cell` |
| `Door` | ドア | hidden, locked | 隠れている / 発見済み、施錠 / 解錠 | `Door`、`LockedDoor`、`HiddenDoor` |
| `Trap` | 罠 | trapType（T-10）, position, dropsTo（落とし穴だけ）。トラバサミの残りは `Party` の heldTurns | 隠れている / 発見済み / 解除済み | `Pitfall`（落とし穴だけ） |
| `Chest` | 宝箱 | trapType（なしも可）, contents, mimic（化けたモンスターの種類。普通の宝箱にはない） | 未開封 / 開封済み | `Chest` |
| `Stairs` / `Elevator` | 階段 / エレベーター | 接続する階、condition。下り階段は1つ下の階の上り階段のマスへ、上り階段は1つ上の階の下り階段のマスへ着く。1対1でなくてよい（下り2つが上り1つに着くなど） | 使用可 / 条件未達 | `DownStairs` / `UpStairs`、`Elevator` |
| `ReturnPoint` | 帰還手段 | 上り階段か、街へのワープ地点（街に戻るイベントB）。LOKTOFEIT の行き先 | - | `returnPoints`、`TownWarp`。LOKTOFEIT で選べるものは `loktofeitTargets` |

## モンスターと戦闘

| 識別子 | 日本語名 | 概要・主な属性 | 状態 | Alloy / Quint の対応 |
| --- | --- | --- | --- | --- |
| `Monster` | モンスター | kind, hp, status, invisible, poison（1ターンのダメージと、残りのターン） | 生存 / 睡眠など / 死亡 | - |
| `MonsterGroup` | グループ | 同種のモンスターの並び | - | `MonsterGroup` |
| `MonsterParty` | モンスターパーティ | グループの列（最大4）、letter, position, lostSightTurns, lastSeen, friendly, mimic（宝箱に化けていた） | `MonsterMode` = `IdleAsleep` / `IdleWandering` / `Hostile`。友好的な相手は、戦っている間だけ `friendly` でなくなる | `MonsterParty`、`MonsterMode`、`Game.friendly`、`Game.wasFriendly`（戦闘の間だけ）。Quint: `MonsterParty`、`MonsterMode`、`game.monsters`、`combat.wasFriendly` |
| `StrongWanderer` | 強い徘徊者 | T-09 の出現階で2〜3段深い（なければ最も深い）編成の `MonsterParty`。置くときは必ず起きている | - | - |
| `Formation` | 編成 | モンスターパーティの組み合わせ | - | `Formation` |
| `LetterMap` | 文字の割り当て | 階ごとの、文字から編成への対応。シナリオが持つ | - | `Scenario.letterMap` |
| `Combat` | 戦闘 | participants, summoned, round | 進行中 / 勝利 / 離脱 / 全滅 | `Game.participants`、`Game.summoned`。Quint: `CombatState`、`CombatEnd` |
| `Boss` | 最後のボス | シナリオの目的となる敵。手下を1グループ連れ、目的の場所で待つ。目的によっては ABRIEL を使う | - | Quint: `BOSS` |

- **前列**: パーティの並び順で、戦闘不能でない先頭の3人
- **後列**: 前列より後ろの、戦闘不能でない者
- **射程**（戦闘）: 前から数えて、いくつ目の敵のグループまで武器が届くか。前列と後列で違う。値は T-05 の `range`。移動画面の射程（rules.json の `range`）とは別のもの
- **弾**: 弓で使う「矢」と、石弓で使う「太矢」
- **投げられる武器**: T-05 の `throwing` がある武器。投げると消えるか床に落ちるもの（短刀、ダーツ）と、手元に戻るもの（手裏剣、切り裂きの短刀、早業の短刀、盗賊の短刀）がある
- **塗った毒**: 毒の瓶で武器に塗った毒（`coated`）。移動画面の1回か、戦闘1回で落ちる
- **敵の毒**: 敵の1体が受けている毒（`poison`）。決まったターン数で治る。治すまで続く、味方の毒（`poisoned`）とは別のもの
- **移動速度**: 移動画面でモンスターパーティが動く速さ。`Slow`（遅い）/ `Normal`（普通）/ `Fast`（速い）。戦闘の順番を決める素早さとは別のもの
- **奇襲**: 気づいていない敵に、パーティから触れて始まる戦闘。最初のラウンドは敵が行動しない
- **不意打ち**: 宝箱に化けたモンスターに、正体を知らずに襲われて始まる戦闘。最初のラウンドは味方が行動できない。「奇襲」はパーティからのものだけを指す
- **魔法の壁**: CORTU が張る、相手側の呪文とブレスを防ぐもの。強さを持つ。パーティか、参加している敵の全体を守る
- **呪文を妨げる場**: BACORTU が作る、中の者の呪文を失敗させるもの。強さを持つ。パーティか、敵の1グループにかかる
- **魅了**: 戦闘で KATU が効いた敵の状態。行動せず、打撃が当たりやすい
- **非戦闘モード**: `IdleAsleep` と `IdleWandering`。まとめて `Idle` と書く
- **戦闘モード**: `Hostile`。ゲームの状態である `Combat` とは別のもの
- **不確定名**: 正体が分かる前のモンスターの呼び名（例: 小さな人型の生物）。アイテムにはない

## 依頼と冒険者ギルド

| 識別子 | 日本語名 | 概要・主な属性 | 状態 | Alloy / Quint の対応 |
| --- | --- | --- | --- | --- |
| `AdventurersGuild` | 冒険者ギルド | 街の施設。依頼を見る、受ける、結果を報告する、報酬を受け取る、中止する | - | - |
| `Commission` | 依頼 | client（依頼者）, title, background（背景）, kind, rank, difficulty, goal（目的と、標的か収集品）, reward。受けると、中身として `Scenario` を1つ持つ | [依頼の状態](#依頼の状態) | `Commission`、`Game.commission`（最後に受けた依頼）、`CommissionStatus`（`NoCommission` は受けたことがない状態） |
| `CommissionBoard` | 依頼の一覧 | 3件の `Commission`。受けている依頼も含む | 未作成 / 作成済み | `CommissionBoard`、`Game.commissionBoard`（空なら未作成） |
| `CommissionKind` | 依頼の種類 | `Collection`（収集）/ `Search`（捜索）/ `Rescue`（救出）/ `Slaying`（討伐） | - | - |
| `CommissionRank` | 依頼の格 | `Minor`（小さな依頼）/ `Main`（メイン依頼）/ `Omen`（予兆）/ `EvilWizard`（悪い魔法使いの討伐）/ `Epilogue`（おまけ）。C より前に受けた依頼は格を持たない | - | `CommissionRank`（おまけは `RabbitSlaying` と `BeastSlaying`。格を持たないものは、Alloy の `LegacyCommission`、Quint の `NoRank`）、`MinorScenario` |
| `Difficulty` | 難易度 | recommendedLevel（目安のレベル）, floorCount, strengthRange | - | - |
| `StrengthRange` | 強さの範囲 | 敵の出現階（T-09）と宝箱の段階（T-13）の、最も浅い値と最も深い値。どちらも原典の10段階なので、1組の値で両方を表す。階数とは別に持つ | - | - |
| `Reward` | 報酬 | gold, items | 未払い / 支払い済み | `Reward`（`decided` が偽なら未定） |
| `CollectionItem` | 収集品 | 収集の依頼で集める品。キーアイテムと同じ専用枠に入る。通行条件には使わず、必要なものの数の上限（ADR 0005）にも数えない。イベントAが渡すことはなく、床に置く | 未入手 / 所持 | `CollectionItem`、`heldCollectionItems`、`collectionItemAt` |
| `GuildTrust` | ギルドの信頼 | ゲームに1つ。段階、報告した依頼の数、解決した予兆 | [信頼の段階](#信頼の段階) | `TrustStage`、`Game.guildTrust`、`GuildTrust`、`Reports`（格ごとの報告の数） |

- **普通の依頼**: 小さな依頼とメイン依頼
- **マスターレベル**: レベル 13 以上
- **標的**: 普通のモンスターの討伐で、倒す相手。`Boss` ではなく、ボスの耐性や性質を持たない（REQ-304）

### 依頼の状態

受けている依頼の状態は、中身の `Scenario` の状態と同じ。

```mermaid
stateDiagram-v2
  [*] --> Offered: 一覧に載る
  Offered --> [*]: 入れ替え
  Offered --> Active: AcceptCommission
  Active --> GoalMet: 目的を果たす
  Active --> Abandoned: AbandonCommission
  GoalMet --> Completed: ReturnToTown（全滅を含む）
  Completed --> Reported: ReportCommission
```

| 状態 | 意味 | 居られる場所 | ダンジョンに入る | 中止 | 報告 | 別の依頼を受ける |
| --- | --- | --- | --- | --- | --- | --- |
| `Offered` | 一覧にあるだけ | - | - | - | - | 受けている依頼がなければ可 |
| `Active` | 受領中 | 街、ダンジョン | 可 | 街で可 | 不可 | 不可 |
| `GoalMet` | 目的を果たした | ダンジョン | - | 不可 | 不可 | 不可 |
| `Completed` | 街に戻った。報告待ち | 街 | 不可 | 不可 | 可 | 不可 |
| `Reported` | 報告済み | 街 | 不可 | 不可 | 不可 | 可 |
| `Abandoned` | 中止した | 街 | 不可 | 不可 | 不可 | 可 |

### 信頼の段階

段階は上から順に進み、下がらない。進む条件は、報告のときと、ギルドを開いたときに調べる（REQ-295）。件数は [rules.json](../../src/data/rules.json) の `guild` が正。

| 段階 | 次へ進む条件 | 一覧の3件 |
| --- | --- | --- |
| `Newcomer` 駆け出し | 小さな依頼を5件報告し、パーティの1人以上がマスターレベル | 小さな依頼 3 |
| `Trusted` 信頼 | メイン依頼を2件報告 | メイン依頼 1、小さな依頼 2 |
| `Omens` 予兆 | 予兆を3件報告 | 予兆 1、メイン依頼 1、小さな依頼 1 |
| `WizardHunt` 黒幕 | 悪い魔法使いの討伐を報告 | 悪い魔法使いの討伐 1、メイン依頼 1、小さな依頼 1 |
| `RabbitHunt` ティムの依頼 | キラーラビット討伐を報告 | キラーラビット討伐 1、悪い魔法使いの討伐 1、小さな依頼 1 |
| `BeastHunt` 国の依頼 | Legendary Black Beast of Arrrghhh 討伐を報告 | Legendary Black Beast of Arrrghhh 討伐 1、キラーラビット討伐 1、悪い魔法使いの討伐 1 |
| `Legend` 伝説 | - | `BeastHunt` と同じ |

## シナリオ

シナリオは依頼の中身。画面では「依頼」と呼ぶ。

| 識別子 | 日本語名 | 概要・主な属性 | 状態 | Alloy / Quint の対応 |
| --- | --- | --- | --- | --- |
| `Scenario` | シナリオ | goal, floorCount, strengthRange, letterMap, keyItems, collectionItems, events, conditions, warpDestinations | `Active`（進行中）/ `GoalMet`（目的を果たした）/ `Completed`（街に戻り、報告待ち）/ `Reported`（報告済み）/ `Abandoned`（中止）。新しいゲームで最初の依頼を受ける前は、シナリオがない | `Scenario`、`ScenarioStatus`、`lastDepth`（floorCount）。Quint: `Scenario`、`ScenarioStatus` |
| `ScenarioGoal` | 目的 | 品を集める / 品を探す / 人を助ける / 敵を倒す、など。部品は T-14 | 未達成 / 達成 | `ScenarioGoal` |
| `OneTimeEvent` | イベントA | 一度だけ起きる | 未発生 / 発生済み | `OneTimeEvent`、`Game.occurredEvents`。Quint: `scenario.occurredEvents` |
| `RepeatableEvent` | イベントB | 何度も起きる（泉、強制送還、街へのワープ地点、ワープ先の登録など） | - | `RepeatableEvent` |
| `PassageCondition` | 通行条件 | 階段・エレベーター・扉に付く条件。必要なものを揃えてその場所に来ると、自動で達成になる | 未達 / 達成 | `PassageCondition`、`Game.achieved`。Quint: `scenario.achieved` |

## 移動画面の記号

| 記号 | 意味 | 記号 | 意味 |
| --- | --- | --- | --- |
| `@` | プレイヤーのパーティ | `$` | 宝箱 |
| `.` | 床 | `)` | 武器（弾と投擲物を含む） |
| `-` `\|` | 壁 | `]` | 鎧 |
| `+` | ドア | `%` | その他のアイテム |
| `#` | 道 | `"` | キーアイテム、収集品 |
| `^` | 罠 | `?` | イベントA、まだ果たしていない目的の場所（ボスも標的もいない、収集のほかの目的だけ） |
| `>` `<` | 下り階段、上り階段 | `!` | イベントB |
| `~` | エレベーター | `_` | 設置した目印【補】 |
| `a`〜`z` | 少数のモンスターパーティ | `A`〜`Z` | 多数のモンスターパーティ |
| 空白 | まだ知らないマス（見たことも、地図の呪文で知ったこともない） | | |
