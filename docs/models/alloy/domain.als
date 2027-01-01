/*
 * The Cave of Caerbannog の構造モデル（ある瞬間のスナップショット）
 *
 * 仕様の正は docs/requirements/。検証の run / check は assertions.als にある。
 *
 * 約束
 * - fact に書くのは多重度や接続の形だけ。不変条件は pred にして、assertions.als から仮定・検査する
 * - 時間の流れは扱わない（Quint の担当）。形状の作り直しなどは、前後2つの Game の関係として表す
 * - 【仮定】は、仕様に書かれていないがモデル化のために置いたもの
 *
 * 抽象化
 * - マスの並びは表さない。Room は区画（glossary: Area）で、部屋と道を区別しない。
 *   Corridor で結ばれた Room どうしは、仕様では1つの区画になる（areaOf でまとめる）
 * - 施錠ドアと隠しドアは、INV-08 / INV-10 の前提どおり開けられるものとする（movesOf の ls で除外もできる）
 */
module domain

open util/ordering[Depth] as depths

-------------------------------------------------------------------------------
-- ダンジョンの形状
-------------------------------------------------------------------------------

/** 地下何階か。形状を作り直しても同じ階を指せるよう、Floor とは分ける */
sig Depth {}

/** 形状。シナリオの状態は持たない（glossary: Dungeon） */
sig Dungeon {
  floors: some Floor,
  entrance: one Room,                       // 地下1階の入口。上り階段もここにあり、街へ出る [REQ-16][REQ-44]
  keyItemAt: KeyItem -> lone Room,          // キーアイテムの置き場所
  collectionItemAt: CollectionItem -> lone Room,  // 収集品の置き場所
  eventAt: OneTimeEvent -> lone Room,       // イベントA のマスがある区画
  goalAt: lone Room,                        // 目的を果たす場所（ボスや宝の居場所）
  repeatableAt: RepeatableEvent -> Room,    // イベントB のマスがある区画
  warpAt: WarpDestination -> lone Room      // シナリオのワープ先が、この形状で指す場所
}

sig Floor { depth: one Depth, rooms: some Room }

sig Room {}

/** マス。area が空なら壁（通行できない） */
sig Cell { area: lone Room }

/** 区画の間の移動。向きがある。階段の行き先は、着く区画で表す */
abstract sig Link { from, to: one Room, condition: lone PassageCondition }

sig Corridor extends Link {}                // 道。両方向
sig Door extends Link {}                    // ドア。両方向
sig LockedDoor in Door {}                   // Door.locked
sig HiddenDoor in Door {}                   // Door.hidden
sig DownStairs extends Link {}              // `>`。1つ下の階へ
sig UpStairs extends Link {}                // `<`。1つ上の階へ
sig Pitfall extends Link {}                 // 落とし穴（Trap の一種）。1つ下の階への一方通行

/** エレベーター。止まる階ごとに条件が付く [REQ-45]「通行条件を満たす階へ移す」 */
sig Elevator { stops: some Room, stopCondition: Room -> lone PassageCondition }

/** r と同じ区画（道だけで行き来できる）にある Room */
fun areaOf[r: Room]: set Room { r.*(~(Corridor <: from).to + ~(Corridor <: to).from) }
fun floorOf[r: Room]: set Floor { rooms.r }
fun dungeonOf[r: Room]: set Dungeon { floors.(rooms.r) }
fun roomsOf[d: Dungeon]: set Room { d.floors.rooms }
fun linksOf[d: Dungeon]: set Link { from.(roomsOf[d]) }
fun elevatorsOf[d: Dungeon]: set Elevator { stops.(roomsOf[d]) }
fun conditionsIn[d: Dungeon]: set PassageCondition {
  linksOf[d].condition + Room.(elevatorsOf[d].stopCondition)
}

fact DungeonStructure {
  all f: Floor | one floors.f
  all r: Room | one rooms.r
  -- 1つの形状に同じ深さの階は1つ。地下1階から途切れず続く
  all d: Dungeon {
    all disj f, f2: d.floors | f.depth != f2.depth
    all x: d.floors.depth | depths/prevs[x] in d.floors.depth
    floorOf[d.entrance].depth = depths/first
    d.entrance + KeyItem.(d.keyItemAt) + CollectionItem.(d.collectionItemAt) + OneTimeEvent.(d.eventAt)
      + d.goalAt + RepeatableEvent.(d.repeatableAt) + WarpDestination.(d.warpAt) in roomsOf[d]
  }
}

fact LinkStructure {
  all l: Link | l.from != l.to and dungeonOf[l.from] = dungeonOf[l.to]
  all l: Corridor + Door | floorOf[l.from] = floorOf[l.to]
  all l: DownStairs + Pitfall | floorOf[l.to].depth = depths/next[floorOf[l.from].depth]
  all l: UpStairs | floorOf[l.from].depth = depths/next[floorOf[l.to].depth]
  -- 通行条件が付くのは階段・エレベーター・扉だけ（glossary: PassageCondition）
  no (Corridor + Pitfall).condition
  all e: Elevator {
    one dungeonOf[e.stops]
    some disj r, r2: e.stops | r != r2
    all disj r, r2: e.stops | floorOf[r] != floorOf[r2]
    e.stopCondition.PassageCondition in e.stops
  }
}

-------------------------------------------------------------------------------
-- シナリオ
-------------------------------------------------------------------------------

abstract sig ScenarioElement {}
sig KeyItem extends ScenarioElement {}
/** 収集品。キーアイテムと違って使用済みにはならない。通行条件に使わないことは INV-39 で調べる */
sig CollectionItem extends ScenarioElement {}
/** grants: イベントがキーアイテムを与える */
sig OneTimeEvent extends ScenarioElement { grants: set KeyItem }

/** イベントB。構造に関わる2種類だけを表す（泉や強制送還は表さない） */
abstract sig RepeatableEvent {}
one sig TownWarp extends RepeatableEvent {}                                   // 街へのワープ地点 [REQ-157]
sig WarpRegistration extends RepeatableEvent { registers: one WarpDestination }  // ワープ先の登録 [REQ-139]

/** needs の全てが揃うと達成できる。【仮定】複数あるときは「かつ」。キーアイテムとイベント以外の条件はない */
sig PassageCondition { needs: some ScenarioElement }

/** 目的を果たすのに必要なキーアイテムやイベント。【仮定】INV-10 を調べるために置いた。空でもよい。
 *  収集の依頼では使わず、Scenario.collectionItems を全て集めることが目的になる [REQ-291] */
sig ScenarioGoal { goalNeeds: set ScenarioElement }

/** シナリオのワープ先。目印（Marker）は含まない */
sig WarpDestination {}

abstract sig ScenarioStatus {}
one sig Active, GoalMet, Completed, Reported, Abandoned extends ScenarioStatus {}

sig Letter {}
sig Formation {}

sig Scenario {
  goal: one ScenarioGoal,
  lastDepth: one Depth,                     // floorCount。最も深い階で表す
  letterMap: Depth -> Letter -> Formation,  // 1対1かどうかは INV-13 で調べる
  keyItems: set KeyItem,
  collectionItems: set CollectionItem,      // 空でなければ、収集（CommissionKind = Collection）の依頼
  events: set OneTimeEvent,
  conditions: set PassageCondition,
  warpDestinations: set WarpDestination
}

/** 小さな依頼（CommissionRank = Minor）の中身。依頼そのものと一覧は guild.als で扱う */
sig MinorScenario in Scenario {}

/** 通行条件の部分集合。INV-24 と REQ-124 で「どの条件を達成した状態か」を列挙するための道具。
 *  全ての部分集合が1つずつある。スコープは 2^(条件の数) にする */
sig ConditionSet { members: set PassageCondition }

fact AllConditionSets {
  all disj x, y: ConditionSet | x.members != y.members
  some x: ConditionSet | no x.members
  all x: ConditionSet, c: PassageCondition | some y: ConditionSet | y.members = x.members + c
}

fact ScenarioStructure {
  all x: KeyItem | one keyItems.x
  all x: CollectionItem | one collectionItems.x
  all x: OneTimeEvent | one events.x
  all x: PassageCondition | one conditions.x
  all x: WarpDestination | one warpDestinations.x
  all x: ScenarioGoal | one goal.x
  all s: Scenario {
    s.conditions.needs in s.keyItems + s.events + s.collectionItems  // 収集品を除くことは INV-39
    s.goal.goalNeeds in s.keyItems + s.events
    s.events.grants in s.keyItems           // 【仮定】イベントは収集品を与えない
  }
}

-------------------------------------------------------------------------------
-- キャラクターとアイテム
-------------------------------------------------------------------------------

abstract sig CharacterClass {}
one sig Fighter, Mage, Priest, Thief, Bishop, Samurai, Lord, Ninja extends CharacterClass {}

abstract sig LifeStatus {}
one sig Ok, Asleep, Paralyzed, Petrified, Dead, Ashes, Lost extends LifeStatus {}

sig Character { class: one CharacterClass, status: one LifeStatus }

fun downCharacters: set Character { status.(LifeStatus - Ok - Asleep) }            // is_down

sig Item {}
sig Marker in Item {}
sig EquipSlot {}                            // 装備部位。glossary に識別子がない
sig Chest {}

-------------------------------------------------------------------------------
-- モンスターと効果
-------------------------------------------------------------------------------

abstract sig MonsterMode {}
one sig IdleAsleep, IdleWandering, Hostile extends MonsterMode {}

sig MonsterGroup {}
sig MonsterParty { groups: some MonsterGroup, letter: one Letter, formation: one Formation }

fact MonsterStructure {
  all g: MonsterGroup | lone groups.g       // 召喚したグループはどの MonsterParty にも属さない
  all p: MonsterParty | #p.groups <= 4      // glossary: グループの列（最大4）
}

abstract sig EffectDuration {}
one sig CombatOnly, ShortTurns, LongTurns, WholeExpedition extends EffectDuration {}
sig ActiveEffect { duration: one EffectDuration }

-------------------------------------------------------------------------------
-- ゲーム全体のスナップショット
-------------------------------------------------------------------------------

abstract sig GameMode {}
one sig Town, Exploration, Camp, Combat extends GameMode {}

sig Game {
  mode: one GameMode,                       // [REQ-02]。INV-14 の「常に1つ」は多重度で表れる
  dungeon: one Dungeon,
  position: lone Cell,

  -- シナリオの状態 [INV-11]
  scenario: one Scenario,
  scenarioStatus: one ScenarioStatus,
  heldKeyItems: set KeyItem,                // 所持
  usedKeyItems: set KeyItem,                // 使用済み
  heldCollectionItems: set CollectionItem,  // 所持している収集品
  occurredEvents: set OneTimeEvent,         // 発生済み
  achieved: set PassageCondition,           // 達成済みの条件
  registeredWarps: set WarpDestination,     // 登録済みのワープ先

  -- キャラクターと持ち物
  roster: set Character,
  party: seq Character,
  inventory: Character -> Item,
  equipped: Character -> EquipSlot -> Item,
  shopStock: set Item,
  itemOnFloor: Item -> Cell,
  itemInChest: Item -> Chest,
  markerPlacedAt: Item -> Cell,
  abrielUnlocked: set Character,
  mageAtCompletion: set Character,          // 悪い魔法使いの討伐を果たしたパーティに MAGE としていた者と、
                                            // 規則を変える前のシナリオで使えるようになった者（履歴。検証用）

  -- モンスター・戦闘・効果
  monsters: set MonsterParty,               // 今いる階のモンスターパーティ
  monsterAt: MonsterParty -> lone Cell,
  monsterMode: MonsterParty -> lone MonsterMode,
  friendly: set MonsterParty,
  wasFriendly: set MonsterParty,            // 戦っている間だけ友好的でなくなった相手 [REQ-131][REQ-159]
  aliveGroups: set MonsterGroup,
  asleepGroups: set MonsterGroup,           // 生きている者が全員眠っているグループ [REQ-171]
  participants: set MonsterParty,
  summoned: set MonsterGroup,
  hiddenCharacters: set Character,
  activeEffects: set ActiveEffect
}

/** 検証用の計算結果。状態ではなく、fact AnalysisDefinition で game の形状とシナリオの状態から1通りに決まる。
 *  使う検査では exactly で Game と同じ数、使わない検査では 0 にする（計算を省くため）。
 *  行の ConditionSet は「その条件を達成した状態」を表す */
sig Analysis {
  game: disj one Game,
  onward: ConditionSet -> Room -> Room,     // その状態のまま、呪文なしで行ける（reachWith と同じ）
  returnable: ConditionSet -> Room,         // その状態でそこにいれば、呪文も全滅も使わずに街へ戻れる
  safeTarget: ConditionSet -> Room,         // [REQ-163] そこからも、そこから先に着けるどこからも戻れる
}
/** possible: パーティがその状態でそこにいることがあり得る（呪文も含む）。REQ-157 の判定に使う */
sig StateAnalysis extends Analysis {
  onwardWithSpells: ConditionSet -> Room -> Room,  // その状態のまま、呪文も使って行ける
  possible0, possible1, possible: ConditionSet -> Room
}

fact GameStructure {
  all g: Game {
    -- 形状の通行条件・品・イベント・ワープ先は、そのシナリオのもの
    conditionsIn[g.dungeon] in g.scenario.conditions
    g.dungeon.keyItemAt.Room in g.scenario.keyItems
    g.dungeon.collectionItemAt.Room in g.scenario.collectionItems
    g.dungeon.eventAt.Room in g.scenario.events
    g.dungeon.warpAt.Room + (g.dungeon.repeatableAt.Room & WarpRegistration).registers
      in g.scenario.warpDestinations
    g.occurredEvents in g.scenario.events
    g.achieved in g.scenario.conditions
    g.registeredWarps in g.scenario.warpDestinations
    no g.heldKeyItems & g.usedKeyItems
    g.markerPlacedAt.Cell in Marker
    -- モンスターの属性を持つのは、いるモンスターだけ
    g.monsterAt.Cell = g.monsters
    g.monsterMode.MonsterMode = g.monsters
    g.friendly + g.participants in g.monsters
    g.wasFriendly in g.participants
    no g.summoned & MonsterParty.groups
  }
}

-------------------------------------------------------------------------------
-- 到達可能性の計算
-------------------------------------------------------------------------------

/** 条件 A が達成済みのとき、リンク ls とエレベーター es でできる1回の移動 */
fun movesOf[ls: set Link, es: set Elevator, A: set PassageCondition]: Room -> Room {
  let ok = { l: ls | l.condition in A }, both = ok & (Corridor + Door) |
    ~(ok <: from).to + ~(both <: to).from
    + { a, b: Room | some e: es | a != b and a + b in e.stops and e.stopCondition[b] in A }
}

/** 品やイベント x を得られる区画。イベントが与える品は、そのイベントの区画 */
fun sitesOf[d: Dungeon, x: ScenarioElement]: set Room {
  d.keyItemAt[x] + d.collectionItemAt[x] + d.eventAt[x] + d.eventAt[grants.x]
}

/** すでに満たしている品とイベント。使用済みの品も数える [REQ-103] */
fun owned[g: Game]: set ScenarioElement {
  g.heldKeyItems + g.usedKeyItems + g.heldCollectionItems + g.occurredEvents
}

/** 区画 R を全て訪れたときに揃う品とイベント */
fun collected[g: Game, own: set ScenarioElement, R: set Room]: set ScenarioElement {
  own + { x: ScenarioElement | some sitesOf[g.dungeon, x] & R }
}

/** lim の条件だけを達成してよいとしたとき、区画 R を訪れて達成できる条件 */
fun achievable[g: Game, own: set ScenarioElement, lim: set PassageCondition, R: set Room]: set PassageCondition {
  g.achieved + { c: lim & g.scenario.conditions | c.needs in collected[g, own, R] }
}

fun expand[g: Game, own: set ScenarioElement, lim: set PassageCondition, ls: set Link, start, R: set Room]: set Room {
  start.*(movesOf[ls, elevatorsOf[g.dungeon], achievable[g, own, lim, R]])
}

/**
 * start から始めて「行ける所へ行く → 品とイベントを集める → 条件を達成する」を、
 * 増えなくなるまで繰り返したときに訪れられる区画（最小不動点）。呪文は使わない。
 * 1回ごとに条件が1つ以上増えるので、条件が3つ以下なら4回で止まる。check fixpointConverges で確かめる。
 */
fun explorable[g: Game, own: set ScenarioElement, lim: set PassageCondition, ls: set Link, start: set Room]: set Room {
  let r1 = expand[g, own, lim, ls, start, none],
      r2 = expand[g, own, lim, ls, start, r1],
      r3 = expand[g, own, lim, ls, start, r2] |
    expand[g, own, lim, ls, start, r3]
}

fun solveFrom[g: Game, own: set ScenarioElement, lim: set PassageCondition, start: set Room]: set Room {
  explorable[g, own, lim, linksOf[g.dungeon], start]
}

/** 現在のシナリオの状態で、入口から順に解いて訪れられる区画 */
fun solvable[g: Game]: set Room { solveFrom[g, owned[g], PassageCondition, g.dungeon.entrance] }

/** explorable の繰り返しが止まっている（もう1回広げても増えない）。check fixpointConverges で確かめ、ほかの check の補題に使う */
pred converged[g: Game, own: set ScenarioElement, start: Room] {
  let R = solveFrom[g, own, PassageCondition, start] |
    expand[g, own, PassageCondition, linksOf[g.dungeon], start, R] = R
}

/** 収集の依頼（目的の場所はなく、最後の収集品を手に入れたその場で目的を果たす [REQ-291]） */
pred isCollection[g: Game] { some g.scenario.collectionItems }

/** 目的を果たせる: 目的の場所へ行け、必要なものも揃う。収集の依頼では、残りの収集品が全て揃う */
pred goalReachable[g: Game, own: set ScenarioElement, R: set Room] {
  isCollection[g] implies g.scenario.collectionItems in collected[g, own, R]
  else {
    some g.dungeon.goalAt and g.dungeon.goalAt in R
    g.scenario.goal.goalNeeds in collected[g, own, R]
  }
}

-------------------------------------------------------------------------------
-- 不変条件: ダンジョンとシナリオ
-------------------------------------------------------------------------------

fun belowOf[x: Depth]: set Depth { depths/next[x] }
fun firstDepth: Depth { depths/first }
fun depthsBelow[x: set Depth]: set Depth { depths/nexts[x] }
fun depthsUpTo[x: Depth]: set Depth { x + depths/prevs[x] }

pred inv07[g: Game] {  // [INV-07] 階数は 1〜10。5 Int 以上で使う
  g.dungeon.floors.depth = depthsUpTo[g.scenario.lastDepth]
  #depthsUpTo[g.scenario.lastDepth] >= 1
  #depthsUpTo[g.scenario.lastDepth] <= 10
}

pred inv08[g: Game] {  // [INV-08][REQ-27] 落とし穴も到達の手段に数える
  roomsOf[g.dungeon] in
    g.dungeon.entrance.*(movesOf[linksOf[g.dungeon], elevatorsOf[g.dungeon], PassageCondition])
}

pred inv09[g: Game] {  // [INV-09][REQ-29] 順に解いていけば、全ての通行条件を達成できる
  conditionsIn[g.dungeon] in achievable[g, owned[g], PassageCondition, solvable[g]]
}

pred inv10[g: Game] {  // [INV-10] 入口から始めて目的を果たせる
  g.scenarioStatus = Active implies goalReachable[g, owned[g], solvable[g]]
}

pred inv11[g, g2: Game] {  // [INV-11] 作り直しの前後。文面に挙がっている項目
  g2.scenario = g.scenario                 // 目的、文字の割り当て、強さの範囲（モデルでは表さない）
  g2.scenarioStatus = g.scenarioStatus
  g2.heldKeyItems = g.heldKeyItems
  g2.usedKeyItems = g.usedKeyItems
  g2.heldCollectionItems = g.heldCollectionItems
  g2.occurredEvents = g.occurredEvents
  g2.achieved = g.achieved
  g2.registeredWarps = g.registeredWarps
}

/** 入ると起きるイベントA [REQ-104] */
fun armedEvents[g: Game]: set OneTimeEvent { g.dungeon.eventAt.Room - g.occurredEvents }

pred inv12[g, g2: Game] {  // [INV-12] g で発生済みのイベントA は、後の g2 で起きない
  no g.occurredEvents & armedEvents[g2]
}

pred inv13[g: Game] {  // [INV-13]
  all x: Depth, l: Letter | lone g.scenario.letterMap[x][l]
  all p: g.monsters | p.formation = g.scenario.letterMap[currentDepth[g]][p.letter]
}

fun currentDepth[g: Game]: set Depth { floorOf[g.position.area].depth }

/** 街に出られる区画: 地下1階の入口か、街へのワープ地点 */
fun townExits[d: Dungeon]: set Room { d.entrance + d.repeatableAt[TownWarp] }

/** 区画 r から、品とイベント own を持って始めて、呪文も全滅も使わずに街へ戻れる */
pred canReturn[g: Game, own: set ScenarioElement, r: Room] {
  some townExits[g.dungeon] & solveFrom[g, own, PassageCondition, r]
}

/** 条件の集合 cs を達成するために必ず手に入れた品とイベント。イベントから得た品なら、同じイベントの他の品も持つ */
fun ownWith[g: Game, own: set ScenarioElement, cs: set PassageCondition]: set ScenarioElement {
  let need = own + (cs - g.achieved).needs,
      ev = (need & OneTimeEvent) + { e: g.dungeon.eventAt.Room | some e.grants & (need - own) } |
    need + ev + ev.grants
}

/** start から始めて、条件の集合 cs だけを達成した状態になれる */
pred feasible[g: Game, own: set ScenarioElement, start: Room, cs: set PassageCondition] {
  cs in achievable[g, own, cs, solveFrom[g, own, cs, start]]
}

/** 条件の集合 cs を達成した状態で、start から行ける区画 */
fun reachWith[g: Game, start: Room, cs: set PassageCondition]: set Room {
  start.*(movesOf[linksOf[g.dungeon], elevatorsOf[g.dungeon], g.achieved + cs])
}

/** [INV-24] 入口から着けるどの区画からも、着いた時点の状態から街に戻れる。
 *  文面は「まだ条件を達成していない状態の入口が REQ-163（safeTarget）を満たす」ことと同じなので、そのまま使う。
 *  着いた時点の状態は「達成した条件に必要だった品だけを持つ」と、いちばん少なく見積もる（途中の品は拾わないことがある） */
pred inv24[g: Game] { all x: ConditionSet | no x.members implies x -> g.dungeon.entrance in safeTargetIn[g] }

/** パーティがあり得る状態: 条件の集合 x を達成し、区画 r にいる（呪文は使っていない） */
pred partyCanBe[g: Game, x: ConditionSet, r: Room] {
  feasible[g, owned[g], g.dungeon.entrance, x.members]
  r in reachWith[g, g.dungeon.entrance, x.members]
}

/** 条件の集合 x を達成した状態で持っている品とイベント */
fun ownAt[g: Game, x: ConditionSet]: set ScenarioElement { ownWith[g, owned[g], x.members] }

/** 状態 x での1回の移動。歩き・落とし穴・エレベーターに、REQ-163 に従う呪文を加える。
 *  - 戦闘中の MALOR: 同じ階のどこか。LOKTOFEIT の行き先もこの中に含まれる（街へのワープ地点なら街に出るので移動に数えない）
 *  - キャンプの MALOR: シナリオのワープ先。登録済みかを問わず全て数える（多めに見積もる）。
 *    目印への MALOR は oneMoreCondition で数える */
fun movesWithSpells[g: Game, x: ConditionSet]: Room -> Room {
  movesOf[linksOf[g.dungeon], elevatorsOf[g.dungeon], g.achieved + x.members]
    + { r: roomsOf[g.dungeon], r2: x.(safeTargetIn[g]) |
          floorOf[r] = floorOf[r2] or r2 in WarpDestination.(g.dungeon.warpAt) }
}

/** あり得る状態 P から、条件をちょうど1つ達成して着ける状態。
 *  - 達成するのは、最後の品かイベントを手に入れた区画にいるとき（全て持っているなら、どこでも）
 *  - 前に着いた区画には目印を置けたので、REQ-163 を満たすなら、達成した後に MALOR で戻れる */
fun oneMoreCondition[n: StateAnalysis, P: ConditionSet -> Room]: ConditionSet -> Room {
  let g = n.game | { x: ConditionSet, r: roomsOf[g.dungeon] | some y: ConditionSet, c: x.members - y.members {
      x.members = y.members + c
      c.needs in collected[g, ownAt[g, y], y.P]
      let missing = c.needs - ownAt[g, y],
          at = (no missing => y.P else y.P & { s: Room | some e: missing | s in sitesOf[g.dungeon, e] }) {
        some at
        r in (at + ({ z: ConditionSet | z.members in y.members }.P & x.(n.safeTarget))).(x.(n.onwardWithSpells))
      }
  } }
}

fun returnableIn[g: Game]: ConditionSet -> Room { (game.g).returnable }
fun safeTargetIn[g: Game]: ConditionSet -> Room { (game.g).safeTarget }
fun possibleIn[g: Game]: ConditionSet -> Room { (game.g).possible }

/** 条件は2つまで（3つ以上なら possible の段を増やす） */
fact AnalysisDefinition {
  all n: Analysis | let g = n.game {
    all x: ConditionSet | x.(n.onward) = roomsOf[g.dungeon] <:
      *(movesOf[linksOf[g.dungeon], elevatorsOf[g.dungeon], g.achieved + x.members])
    n.returnable = { x: ConditionSet, r: roomsOf[g.dungeon] | canReturn[g, ownAt[g, x], r] }
    n.safeTarget = { x: ConditionSet, r: roomsOf[g.dungeon] |
      all y: ConditionSet | x.members in y.members and feasible[g, ownAt[g, x], r, y.members]
        implies r.(y.(n.onward)) in y.(n.returnable) }
  }
  all n: StateAnalysis | let g = n.game {
    all x: ConditionSet | x.(n.onwardWithSpells) = roomsOf[g.dungeon] <: *(movesWithSpells[g, x])
    n.possible0 = { x: ConditionSet, r: roomsOf[g.dungeon] |
      no x.members and r in g.dungeon.entrance.(x.(n.onwardWithSpells)) }
    n.possible1 = n.possible0 + oneMoreCondition[n, n.possible0]
    n.possible = n.possible1 + oneMoreCondition[n, n.possible1]
  }
}

pred inv26[g, g2: Game] {  // [INV-26] 同じシナリオの間、入手済みの品はなくならない
  g2.scenario = g.scenario implies {
    g.heldKeyItems + g.usedKeyItems in g2.heldKeyItems + g2.usedKeyItems
    g.heldCollectionItems in g2.heldCollectionItems
  }
}

pred inv27[g: Game] {  // [INV-27] 5 Int 以上で使う
  plus[#g.markerPlacedAt, #g.registeredWarps] <= 8
  g.mode = Town implies no g.markerPlacedAt
}

pred inv37[g: Game] {  // [INV-37] 通行条件の数は階数 - 1 以下。5 Int 以上で使う
  plus[#g.scenario.conditions, 1] <= #depthsUpTo[g.scenario.lastDepth]
}

pred inv38[g: Game] {  // [INV-38] 小さな依頼は、シナリオのワープ先を持たない
  g.scenario in MinorScenario implies no g.scenario.warpDestinations
}

pred inv39[g: Game] {  // [INV-39] 収集品は、通行条件に必要なものに含まれない
  no g.scenario.conditions.needs & CollectionItem
}

-------------------------------------------------------------------------------
-- 関連する要件（ダンジョン）
-------------------------------------------------------------------------------

/** [REQ-28] 同じ階の中だけでは行き来できない区画がある */
pred req28[g: Game] {
  some f: g.dungeon.floors, disj r, r2: f.rooms |
    r2 not in r.*(movesOf[linksOf[g.dungeon] & (Corridor + Door), none, PassageCondition])
}

/** [REQ-123] 上り階段の条件に必要なものは、持っているか、その階にある */
pred req123[g: Game] {
  all u: linksOf[g.dungeon] & UpStairs, x: u.condition.needs - owned[g] |
    u.condition not in g.achieved implies some sitesOf[g.dungeon, x] & floorOf[u.from].rooms
}

/** 歩き（道・扉・階段）での移動。上り階段の条件は無視する */
fun walkMoves[g: Game, A: set PassageCondition]: Room -> Room {
  movesOf[linksOf[g.dungeon] & (Corridor + Door + DownStairs), none, A]
    + movesOf[linksOf[g.dungeon] & UpStairs, none, PassageCondition]
}

/** この形状にある、まだ達成できない（必要なものが揃っていない）条件 */
fun pendingConditions[g: Game]: set PassageCondition {
  { c: conditionsIn[g.dungeon] - g.achieved | some c.needs - owned[g] }
}

/** 条件の集合 cs のどれも達成しないまま着ける区画 S の中の x へ、同じ S の中の s から歩くなら cs のどれかが要る */
pred walkNeeds[g: Game, cs: set PassageCondition, s, x: Room] {
  let S = solveFrom[g, owned[g], PassageCondition - cs, g.dungeon.entrance] | s + x in S
  x in s.*(walkMoves[g, PassageCondition])
  x not in s.*(walkMoves[g, PassageCondition - cs])
}

/** [REQ-124] 落とし穴とエレベーターで通行条件を飛び越えられない。
 *  - 条件は1つずつでなく集合で見る（扉1か扉2の「どちらか」が要る場所を見逃さないため）
 *  - 入口から cs なしで歩いて行ける x は除く（歩いて行くのに cs が要る場所ではないため） */
pred req124[g: Game] {
  all y: ConditionSet | some y.members and y.members in pendingConditions[g] implies
    no s, x: roomsOf[g.dungeon] | walkNeeds[g, y.members, s, x]
      and x not in g.dungeon.entrance.*(walkMoves[g, PassageCondition - y.members])
}

/** 条件つきの下り階段 s の横に、同じ所へ落ちる落とし穴 p がある。s の手前には条件なしで着け、
 *  s の先へは、入口からも s の手前からも、条件なしでは歩いて行けない */
pred pitfallBesideStairs[g: Game, s: DownStairs, p: Pitfall] {
  s + p in linksOf[g.dungeon] and p.from = s.from and p.to = s.to
  some s.condition and s.condition in pendingConditions[g]
  s.from in solveFrom[g, owned[g], PassageCondition - s.condition, g.dungeon.entrance]
  no s.to & (g.dungeon.entrance + s.from).*(walkMoves[g, PassageCondition - s.condition])
}

/** REQ-124 の最初の案: 条件を1つずつ見る。入口から歩ける x も除かない */
pred req124Draft[g: Game] {
  no c: pendingConditions[g], s, x: roomsOf[g.dungeon] | walkNeeds[g, c, s, x]
}

/** [REQ-145] 前の依頼のキーアイテムも収集品も登録済みのワープ先も残っていない */
pred req145[g: Game] {
  g.heldCollectionItems in g.scenario.collectionItems
  g.heldKeyItems + g.usedKeyItems in g.scenario.keyItems
  g.registeredWarps in g.scenario.warpDestinations
}

/** 階段の着く先（glossary: Stairs）。下りは下の階の上り階段へ、上りは上の階の下り階段へ。1対1でなくてよい */
pred stairsLand[g: Game] {
  let ls = linksOf[g.dungeon] {
    (ls & DownStairs).to in (ls & UpStairs).from
    (ls & UpStairs).to in (ls & DownStairs).from
  }
}

/** 進み具合の記録に矛盾がない: 発生済みのイベントが与えた品と、達成済みの条件に必要だった品は入手済み。
 *  INV-26 と REQ-107（なくならない）から自然に従う前提 */
pred recordsConsistent[g: Game] {
  g.occurredEvents.grants in g.heldKeyItems + g.usedKeyItems
  g.achieved.needs in owned[g]
}

/** [REQ-155] 未入手の品（キーアイテムと収集品）と未発生のイベントA は1か所ずつ置き、入手・発生済みのものは置かない。
 *  イベントが与える品は、そのイベントの場所に置かれていると数える */
pred req155[g: Game] {
  let d = g.dungeon {
    all k: g.scenario.(keyItems + collectionItems) - owned[g] | one sitesOf[d, k]
    no d.(keyItemAt + collectionItemAt)[owned[g]]
    d.eventAt.Room = g.scenario.events - g.occurredEvents
  }
}

/** [REQ-156] シナリオのワープ先の場所と、登録するイベントB を必ず置く */
pred req156[g: Game] {
  all w: g.scenario.warpDestinations | some g.dungeon.warpAt[w] and some g.dungeon.repeatableAt[registers.w]
}

/** 帰還手段（glossary: ReturnPoint）がある区画。上り階段か、街へのワープ地点。地下1階では入口も [REQ-44] */
fun returnPoints[g: Game, f: Floor]: set Room {
  (UpStairs.from + townExits[g.dungeon]) & f.rooms
}

/** LOKTOFEIT で行ける帰還手段 [REQ-98]: REQ-163 を満たすもの。
 *  街へのワープ地点は、着いたらそのまま街に戻るので、いつでも満たす */
fun loktofeitTargets[g: Game, x: ConditionSet, f: Floor]: set Room {
  returnPoints[g, f] & (x.(safeTargetIn[g]) + g.dungeon.repeatableAt[TownWarp])
}

/** [REQ-294] 小さな依頼では、シナリオのワープ先と、それを登録するイベントB を置かない */
pred req294[g: Game] {
  g.scenario in MinorScenario implies no g.dungeon.warpAt and no g.dungeon.repeatableAt.Room & WarpRegistration
}

/** [REQ-157] どの階にも帰還手段があり、パーティがその階にいるどの時点でも（呪文で着いた後も）、1つ以上が REQ-163 を満たす */
pred req157[g: Game] {
  req157Exists[g]
  all x: ConditionSet, r: x.(possibleIn[g]) | some loktofeitTargets[g, x, floorOf[r]]
}

/** REQ-157 の前半だけ: どの階にも帰還手段がある */
pred req157Exists[g: Game] { all f: g.dungeon.floors | some returnPoints[g, f] }

/** REQ-157 を、呪文を使わずにあり得る状態だけで判定したもの（比べるために置く） */
pred req157WithoutSpells[g: Game] {
  req157Exists[g]
  all x: ConditionSet, r: roomsOf[g.dungeon] | partyCanBe[g, x, r] implies some loktofeitTargets[g, x, floorOf[r]]
}

/** [REQ-33] 生成結果の合否。INV-07 と INV-37 は規模の問題なので別に見る。
 *  INV-37〜39 は、形状ではなくシナリオを作るときに守る */
pred validShape[g: Game] {
  inv08[g] and inv09[g] and inv10[g] and inv24[g] and req123[g] and req124[g]
  req155[g] and req156[g] and req157[g]
}

/** 1つの規則だけを外した合否を作るための部品。INV-24、REQ-123、REQ-124、REQ-157 を含まない */
pred validBase[g: Game] { inv08[g] and inv09[g] and inv10[g] and req155[g] and req156[g] }

/** シナリオの途中で、記録に矛盾がなく、階段の着く先が正しい */
pred activeState[g: Game] { g.scenarioStatus = Active and recordsConsistent[g] and stairsLand[g] }

/** 反例の探索を速くするための絞り込み: 目的の場所が入口にあり、目的に必要な品もない */
pred goalAtEntrance[g: Game] { g.dungeon.goalAt = g.dungeon.entrance and no g.scenario.goal.goalNeeds }

/** [REQ-163] 状態 x のパーティを、呪文で r へ移してよい */
pred req163[g: Game, x: ConditionSet, r: Room] { x -> r in safeTargetIn[g] }

-------------------------------------------------------------------------------
-- 不変条件: キャラクター・持ち物・状態
-------------------------------------------------------------------------------

pred inv01[g: Game] { #g.roster <= 20 }  // [INV-01] 6 Int 以上で使う

pred inv02[g: Game] {  // [INV-02]
  #g.party <= 6
  not g.party.hasDups
  g.party.elems in g.roster
}

/** アイテム i がある場所の数を、重なりなしで調べる */
pred inv04[g: Game] {  // [INV-04] 所持 / 床 / 宝箱 / 商店 / 設置済み（目印）のうち高々1か所
  all i: Item {
    lone g.inventory.i
    lone i.(g.itemOnFloor)
    lone i.(g.itemInChest)
    lone i.(g.markerPlacedAt)
    lone (i.(g.itemOnFloor) + i.(g.itemInChest) + g.inventory.i + (i & g.shopStock))
    some i.(g.markerPlacedAt) implies
      no i.(g.itemOnFloor) + i.(g.itemInChest) + g.inventory.i + (i & g.shopStock)
  }
}

pred inv05[g: Game] {  // [INV-05]
  all c: Character | EquipSlot.(c.(g.equipped)) in c.(g.inventory)
  all c: Character, s: EquipSlot | lone s.(c.(g.equipped))
  all c: Character, i: Item | lone c.(g.equipped).i
}

pred inv14[g: Game] {  // [INV-14]
  some g.position iff g.mode in Exploration + Camp + Combat
}

pred inv15[g: Game] {  // [INV-15]
  all c: g.position + MonsterParty.(g.monsterAt) | some c.area and dungeonOf[c.area] = g.dungeon
  all c: Cell | lone (g.monsterAt).c
  no g.position & MonsterParty.(g.monsterAt)
  noFullArea[g]
}

/** [INV-15][REQ-164] どの区画にも空きマスがある。
 *  【仮定】空きマス = モンスターパーティがいないマス。パーティ自身がいるマスも空きに数える */
pred noFullArea[g: Game] { all r: roomsOf[g.dungeon] | some freeCells[g] & area.(areaOf[r]) }

/** モンスターパーティがいないマス */
fun freeCells[g: Game]: set Cell { area.Room - MonsterParty.(g.monsterAt) }

/** ラウンドの開始時のスナップショットとして見る */
pred inv16[g: Game] {  // [INV-16]
  g.participants.(g.monsterMode) in Hostile
  g.mode = Combat implies {
    some g.participants.groups & g.aliveGroups
    some g.party.elems - downCharacters
  }
}

pred wiped[g: Game] { g.party.elems in downCharacters }  // 全滅（glossary）

pred inv22[g: Game] {  // [INV-22]
  g.mode != Combat implies no (g.activeEffects & duration.CombatOnly) and no g.summoned
  g.mode = Town implies no g.activeEffects
}

pred inv25[g: Game] { g.abrielUnlocked in g.mageAtCompletion }  // [INV-25] 討伐を果たして街に戻った時点で MAGE だった者。今のクラスは問わない

pred inv28[g: Game] { no g.friendly & (g.monsterMode).Hostile }  // [INV-28]

pred inv29[g: Game] { #(g.participants.groups) <= 4 }  // [INV-29] 召喚した味方は数えない

pred inv30[g: Game] {  // [INV-30]
  g.hiddenCharacters in class.(Thief + Ninja) - downCharacters
  some g.hiddenCharacters implies g.mode = Combat
}

/** 参加しているのは戦闘中だけ（glossary: Combat.participants） */
pred participantsOnlyInCombat[g: Game] { g.mode != Combat implies no g.participants }

/** 1つのスナップショットで成り立つべき、キャラクターと状態の不変条件（INV-01 を除く） */
pred stateInvariants[g: Game] {
  inv02[g] and inv04[g] and inv05[g] and inv14[g] and inv15[g] and inv16[g]
  inv22[g] and inv25[g] and inv27[g] and inv28[g] and inv29[g] and inv30[g]
  participantsOnlyInCombat[g]
}

-------------------------------------------------------------------------------
-- 契約（DbC）の前後関係。「事後条件に書いていない項目は変化しない」に従う
-------------------------------------------------------------------------------

pred sameParty[g, g2: Game] { g2.roster = g.roster and g2.party = g.party }
pred sameDungeonState[g, g2: Game] { g2.dungeon = g.dungeon and inv11[g, g2] and g2.markerPlacedAt = g.markerPlacedAt }
pred sameMonsters[g, g2: Game] {
  g2.monsters = g.monsters and g2.monsterAt = g.monsterAt and g2.aliveGroups = g.aliveGroups
}

/** [REQ-158] 到着先 c にモンスターパーティがいれば、同じ区画の空きマスに着く（「最も近い」は表さない） */
pred arriveAt[g, g2: Game, c: Cell] {
  sameParty[g, g2] and sameDungeonState[g, g2] and sameMonsters[g, g2]
  g2.mode = Exploration and one g2.position
  c in freeCells[g] implies g2.position = c
    else g2.position in freeCells[g] & area.(areaOf[c.area])
}

/** StartCombat: 友好的だったことを記録し、friendly でなくす [REQ-131] */
pred startCombat[g, g2: Game, p: MonsterParty] {
  g.mode = Exploration and p in g.monsters and g2.mode = Combat
  sameParty[g, g2] and sameDungeonState[g, g2] and sameMonsters[g, g2]
  g2.position = g.position
  g2.monsterMode = g.monsterMode ++ p -> Hostile
  g2.participants = p
  g2.friendly = g.friendly - p
  g2.wasFriendly = g.friendly & p
}

/** 生き残りの全員が眠っているモンスターパーティ [REQ-171] */
fun allAsleep[g: Game]: set MonsterParty {
  { p: g.monsters | some p.groups & g.aliveGroups and p.groups & g.aliveGroups in g.asleepGroups }
}

/** LeaveCombat [REQ-159][REQ-160]。逃走・MALOR・LOKTOFEIT・勝利で、ダンジョンに残る場合 */
pred leaveCombat[g, g2: Game] {
  g.mode = Combat and g2.mode = Exploration
  sameParty[g, g2] and sameDungeonState[g, g2]
  -- 全滅したモンスターパーティは階から消える
  g2.monsters = { p: g.monsters | p in g.participants implies some p.groups & g.aliveGroups }
  g2.aliveGroups = g.aliveGroups and g2.asleepGroups = g.asleepGroups
  g2.monsterAt = g2.monsters <: g.monsterAt
  let back = g.wasFriendly & g2.monsters, asleep = allAsleep[g] & g.participants & g2.monsters {
    g2.friendly = (g.friendly & g2.monsters) + back
    g2.monsterMode = (g2.monsters <: g.monsterMode) ++ back -> IdleWandering ++ asleep -> IdleAsleep
  }
  no g2.participants and no g2.summoned and no g2.hiddenCharacters and no g2.wasFriendly
  g2.activeEffects = g.activeEffects - duration.CombatOnly
  one g2.position and g2.position in freeCells[g] & area.(roomsOf[g.dungeon])
  g2.inventory = g.inventory and g2.equipped = g.equipped and g2.shopStock = g.shopStock
  g2.itemOnFloor = g.itemOnFloor and g2.itemInChest = g.itemInChest
  g2.abrielUnlocked = g.abrielUnlocked and g2.mageAtCompletion = g.mageAtCompletion
}

/** [REQ-24][REQ-154] 訓練所での削除。パーティにいる者は拒否する */
pred deleteCharacter[g, g2: Game, c: Character] {
  g.mode = Town and g2.mode = Town and c in g.roster and c not in g.party.elems
  g2.roster = g.roster - c
  g2.party = g.party
}
