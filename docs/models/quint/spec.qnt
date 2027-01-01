// The Cave of Caerbannog の状態遷移モデル。仕様の正は docs/requirements/。
//
// 約束
// - 1ターンは「プレイヤーの操作 → monsterTurn →（戦闘中なら）joinCombat か reinforcementWaits」の順に、別々の action で進む。
//   途中かどうかは game.phase が表す
// - 操作ごとに「拒否する理由」を返す xxxReason を1つ書き、成功する action と拒否される action の両方がそれを使う。
//   両方のガードが必ず裏返しになる
// - 【仮定】は、仕様に書かれていないがモデルのために置いたもの
// - 前後2つの状態にまたがる不変条件は、直前の状態 prev と検証用の記録 hist で調べる
//
// 検査の仕方
// - 不変条件: task quint:run（既定は 20 ステップ）。シナリオの達成まで見るには -- --max-steps=60 か -- --init=initNearBoss
// - task quint:verify は、このファイルでは Apalache が途中で止まる。全ての動作を調べる検査は core.qnt で行う
//
// 仕様の値から縮めた定数は「定数」の節にまとめてある
module spec {
  import types.* from "./types"

  // ===========================================================================
  // 定数（カッコ内は仕様の値）
  // ===========================================================================
  pure val CHARACTERS = Set(1, 2, 3)          // 名簿（20人以下）
  pure val MAX_PARTY = 2                      // (6)
  pure val MAX_HP = 2
  pure val MAX_MP = 2
  pure val MAX_ITEMS = 3                      // 1人が持てる目印と弾の合計
  pure val MAX_ENEMY_GROUPS = 2               // (4) [INV-29]
  pure val MAX_WARPS = 2                      // (8) [INV-27]
  pure val LOST_SIGHT_LIMIT = 2               // (20) [REQ-78]
  pure val SHORT_TURNS = 2                    // (20) [REQ-94]
  pure val FORMAT_VERSION = 1

  pure val MONSTERS = Set(1, 2, 3, 4)
  pure val MONSTER_ORDER = [1, 2, 3, 4]    // 1回の monsterTurn で動く順
  pure val UNDEAD = 3                         // 退魔の対象になるアンデッド
  pure val BOSS = 4
  pure def groupsOf(m: int): int = if (m == 2 or m == BOSS) 2 else 1

  // ===========================================================================
  // 地図: 2階、各階 4x2 マス。x = 0 の2マスと x = 1〜3 の6マスが別の区画で、(0,0) と (1,0) の間がドア
  // ===========================================================================
  pure def at(d: int, x: int, y: int): Cell = { depth: d, x: x, y: y }
  pure val TOWN_CELL: Cell = at(0, 0, 0)
  pure val ENTRANCE: Cell = at(1, 0, 0)       // 地下1階の入口。街への上り階段もここ [REQ-16][REQ-44]
  pure val DOWN_STAIRS: Cell = at(1, 3, 0)    // 通行条件 "C1" つきの下り階段
  pure val UP_STAIRS: Cell = at(2, 0, 0)      // 条件のない上り階段
  pure val CELLS: Set[Cell] =
    tuples(1.to(2), 0.to(3), 0.to(1)).map(t => at(t._1, t._2, t._3))
  pure val DIRS: Set[(int, int)] =
    tuples((-1).to(1), (-1).to(1)).filter(d => d != (0, 0))

  pure def abs(i: int): int = if (i < 0) -i else i
  pure def maxOf(i: int, j: int): int = if (i > j) i else j
  pure def minOf(i: int, j: int): int = if (i < j) i else j
  pure def cheb(a: Cell, b: Cell): int = maxOf(abs(a.x - b.x), abs(a.y - b.y))
  pure def areaOf(c: Cell): (int, int) = (c.depth, if (c.x == 0) 0 else 1)
  pure def isDoorPair(a: Cell, b: Cell): bool =
    a.depth == b.depth and a.y == 0 and b.y == 0 and a.x + b.x == 1

  /** 隣のマスで、壁やドアの外側に遮られず動ける */
  pure def adjacent(a: Cell, b: Cell): bool =
    CELLS.contains(b) and a.depth == b.depth and cheb(a, b) == 1 and (areaOf(a) == areaOf(b) or isDoorPair(a, b))
  pure def neighbors(c: Cell): Set[Cell] = CELLS.filter(n => adjacent(c, n))
  pure def stepTo(c: Cell, d: (int, int)): Cell = at(c.depth, c.x + d._1, c.y + d._2)

  /** 歩いて行く距離。別の区画へはドアを通る */
  pure def dist(a: Cell, b: Cell): int =
    if (a.depth != b.depth) 99
    else if (areaOf(a) == areaOf(b)) cheb(a, b)
    else {
      pure val da = at(a.depth, if (a.x == 0) 0 else 1, 0)
      pure val db = at(b.depth, if (b.x == 0) 0 else 1, 0)
      cheb(a, da) + 1 + cheb(db, b)
    }

  /** 視認できる位置関係。抽象化: 同じ区画なら必ず見え、閉じたドアの向こうは見えない */
  pure def inSight(a: Cell, b: Cell): bool = areaOf(a) == areaOf(b)

  pure def code(c: Cell): int = c.depth * 100 + c.x * 10 + c.y
  /** 目標 goal に最も近いマス。同じ距離ならマスの番号が小さい方。cs は空でないこと */
  pure def nearest(cs: Set[Cell], goal: Cell): Cell = {
    pure def key(c: Cell): int = dist(c, goal) * 1000 + code(c)
    cs.fold(TOWN_CELL, (best, c) => if (best == TOWN_CELL or key(c) < key(best)) c else best)
  }
  /** 追跡で動くマス。同じ距離なら、まっすぐ向かう方 */
  pure def straightest(cs: Set[Cell], goal: Cell): Cell = {
    pure val best = dist(nearest(cs, goal), goal)
    pure def gap(c: Cell): int = (c.x - goal.x) * (c.x - goal.x) + (c.y - goal.y) * (c.y - goal.y)
    pure def key(c: Cell): int = gap(c) * 1000 + code(c)
    cs.filter(c => dist(c, goal) == best)
      .fold(TOWN_CELL, (chosen, c) => if (chosen == TOWN_CELL or key(c) < key(chosen)) c else chosen)
  }

  // 配置。形状を作り直すたびに、このどれかになる [REQ-26][REQ-121][REQ-155][REQ-156]
  pure val LAYOUTS = Set(1, 2, 3, 4)
  pure def layoutOf(i: int): Layout =
    if (i == 1) {
      keyItemAt: at(1, 2, 1), eventAt: at(1, 1, 1), trapAt: at(1, 2, 0), townWarpAt: at(2, 3, 1),
      warpAt: Map(1 -> at(2, 1, 0), 2 -> at(1, 3, 1)),
      registrationAt: Map(1 -> at(1, 0, 1), 2 -> at(2, 1, 1)),
      monsterAt: Map(1 -> at(1, 3, 1), 2 -> at(1, 2, 1), 3 -> at(1, 1, 1), 4 -> at(2, 3, 0)),
      friendly: Set(3), asleep: Set(2)
    } else if (i == 2) {
      keyItemAt: at(1, 1, 1), eventAt: at(1, 0, 1), trapAt: at(1, 3, 1), townWarpAt: at(2, 0, 1),
      warpAt: Map(1 -> at(2, 3, 1), 2 -> at(1, 2, 0)),
      registrationAt: Map(1 -> at(1, 1, 0), 2 -> at(1, 2, 1)),
      monsterAt: Map(1 -> at(1, 2, 0), 2 -> at(1, 3, 1), 3 -> at(1, 2, 1), 4 -> at(2, 2, 1)),
      friendly: Set(1), asleep: Set()
    } else if (i == 4) {
      // キーアイテムが条件つきの階段の上にあり [REQ-167]、入口がふさがれてイベントA のマスに着く [REQ-166]
      keyItemAt: DOWN_STAIRS, eventAt: at(1, 0, 1), trapAt: at(1, 1, 1), townWarpAt: at(2, 2, 1),
      warpAt: Map(1 -> at(2, 1, 1), 2 -> DOWN_STAIRS),
      registrationAt: Map(1 -> at(1, 2, 1), 2 -> at(2, 1, 0)),
      monsterAt: Map(1 -> ENTRANCE, 2 -> at(1, 1, 0), 3 -> at(1, 3, 1), 4 -> at(2, 3, 1)),
      friendly: Set(1), asleep: Set(2)
    } else {
      keyItemAt: at(1, 0, 1), eventAt: at(1, 2, 0), trapAt: at(2, 1, 1), townWarpAt: at(1, 3, 1),
      warpAt: Map(1 -> at(2, 2, 0), 2 -> at(2, 0, 1)),
      registrationAt: Map(1 -> at(1, 1, 1), 2 -> at(1, 2, 1)),
      monsterAt: Map(1 -> at(1, 0, 0), 2 -> at(1, 1, 0), 3 -> at(1, 2, 1), 4 -> at(2, 1, 0)),
      friendly: Set(2), asleep: Set(1, 3)
    }

  // ===========================================================================
  // 状態
  // ===========================================================================
  var game: Game
  var lastAction: str                         // 直前に行った操作の名前
  var lastResult: Result                      // その結果。異常系は Rejected(理由)
  var saved: SaveData                         // 手元のセーブファイル（初期値は開始時の状態）
  // ここから下は検証用
  var prev: Game                              // 直前の game
  var savedGame: Game                         // セーブした瞬間の game の写し
  var savedHist: History
  var hist: History

  // ===========================================================================
  // キャラクター
  // ===========================================================================
  pure def isDead(c: Character): bool = Set(Dead, Ashes, Lost).contains(c.status)
  pure def isDown(c: Character): bool = c.status != Ok and c.status != Asleep      // 戦闘不能
  pure def canAct(c: Character): bool = c.status == Ok                             // 行動可能

  pure def partySet(g: Game): Set[int] = g.party.foldl(Set(), (s, c) => s.union(Set(c)))
  pure def deadOf(g: Game): Set[int] = CHARACTERS.filter(c => isDead(g.roster.get(c)))
  pure def wiped(g: Game): bool = partySet(g).forall(c => isDown(g.roster.get(c)))  // 全滅
  pure def ableIn(g: Game): Set[int] = partySet(g).filter(c => canAct(g.roster.get(c)))
  pure def ableOf(g: Game, k: CharacterClass): Set[int] = ableIn(g).filter(c => g.roster.get(c).class == k)
  pure def updChar(g: Game, c: int, f: Character => Character): Game =
    { ...g, roster: g.roster.setBy(c, f) }
  pure def itemsOf(c: Character): int = c.markers + c.ammo

  pure def loseHp(c: Character): Character =
    if (isDead(c)) c
    else if (c.hp <= 1) { ...c, hp: 0, status: Dead }
    else { ...c, hp: c.hp - 1 }
  pure def gainHp(c: Character): Character =
    if (isDead(c)) c else { ...c, hp: minOf(c.hp + 1, MAX_HP) }

  pure def applyHarm(c: Character, h: Harm): Character =
    if (isDead(c)) c
    else match h {
      | NoHarm => c
      | Wound => loseHp(c)
      | PoisonHarm => { ...c, poisoned: true }
      | SleepHarm => if (c.status == Ok) { ...c, status: Asleep } else c
      | ParalyzeHarm => if (isDown(c)) c else { ...c, status: Paralyzed }
      | PetrifyHarm => { ...c, status: Petrified }
    }

  // ===========================================================================
  // モンスターと効果
  // ===========================================================================
  pure def without(ms: int -> MonsterParty, gone: Set[int]): int -> MonsterParty =
    ms.keys().exclude(gone).mapBy(m => ms.get(m))
  pure def updMonster(g: Game, m: int, f: MonsterParty => MonsterParty): Game =
    { ...g, monsters: g.monsters.setBy(m, f) }
  pure def hereOf(g: Game): Set[int] =
    g.monsters.keys().filter(m => g.monsters.get(m).position.depth == g.position.depth)
  /** 戦闘で全滅した組は、抜けるまで残すが（経験値を数えるため）、マスはふさがない */
  pure def monsterOn(g: Game, c: Cell): Set[int] =
    living(g, g.monsters.keys()).filter(m => g.monsters.get(m).position == c)
  pure def monsterCells(g: Game): Set[Cell] = living(g, g.monsters.keys()).map(m => g.monsters.get(m).position)
  pure def monsterFree(g: Game): Set[Cell] = CELLS.exclude(monsterCells(g))
  pure def living(g: Game, ms: Set[int]): Set[int] =
    ms.filter(m => g.monsters.keys().contains(m) and g.monsters.get(m).hp > 0)
  pure def groupCount(g: Game, ms: Set[int]): int = ms.fold(0, (n, m) => n + g.monsters.get(m).hp)

  /** [REQ-164][INV-15] モンスター m がマス c に動いても、その区画にモンスターのいないマスが残る */
  pure def keepsRoom(g: Game, m: int, c: Cell): bool =
    monsterFree({ ...g, monsters: without(g.monsters, Set(m)) }).exclude(Set(c))
      .exists(f => areaOf(f) == areaOf(c))

  /** [REQ-158] 到着先にモンスターがいれば、同じ区画の最も近い空きマス */
  pure def landing(g: Game, c: Cell): Cell =
    nearest(monsterFree(g).filter(f => areaOf(f) == areaOf(c)), c)

  pure def hasEffect(g: Game, s: Spell): bool = g.activeEffects.exists(e => e.spell == s)
  pure def dropSpell(es: Set[ActiveEffect], s: Spell): Set[ActiveEffect] = es.filter(e => e.spell != s)
  pure def effectOf(s: Spell): ActiveEffect = match s {
    | Mogref => { spell: Mogref, duration: CombatOnly, remainingTurns: 0 }
    | Sopic => { spell: Sopic, duration: ShortTurns, remainingTurns: SHORT_TURNS }
    | Masopic => { spell: Masopic, duration: WholeExpedition, remainingTurns: 0 }
  }
  pure def addEffect(g: Game, s: Spell): Game =
    { ...g, activeEffects: dropSpell(g.activeEffects, s).union(Set(effectOf(s))) }

  /** [REQ-94] 1ターンぶん短くし、期限が来たものを消す */
  pure def tickEffects(es: Set[ActiveEffect]): Set[ActiveEffect] =
    es.map(e => if (e.duration == ShortTurns) { ...e, remainingTurns: e.remainingTurns - 1 } else e)
      .filter(e => e.duration != ShortTurns or e.remainingTurns > 0)

  /** モンスター m に1体ぶんの損害。眠っている者は、戦闘では打撃を受けても目覚めない（遠隔攻撃では目覚める）。
   *  ボスを倒した時点で目的を果たしたとみなす（同時に全滅しても同じ）[REQ-143] */
  pure def damageMonster(g: Game, m: int): Game = {
    pure val g1 = updMonster(g, m, p => { ...p, hp: maxOf(p.hp - 1, 0) })
    if (m == BOSS and g1.monsters.get(m).hp == 0)
      { ...g1, scenario: { ...g1.scenario, status: GoalMet } }
    else g1
  }

  // ===========================================================================
  // ダンジョンの生成と作り直し [REQ-26][REQ-121][REQ-122][REQ-155]
  // ===========================================================================
  pure def keyItemsOwned(s: Scenario): Set[str] = s.heldKeyItems.union(s.usedKeyItems)

  pure def regenerate(g: Game, lay: int): Game = {
    pure val l = layoutOf(lay)
    // 倒したボスは復活させない [REQ-121]
    pure val ids = if (g.scenario.status == Active) Set(1, 2, 3, 4) else Set(1, 2, 3)
    { ...g,
      dungeon: {
        layout: lay,
        hasKeyItem: not(keyItemsOwned(g.scenario).contains("K1")),
        hasEventA: not(g.scenario.occurredEvents.contains("E1")),
        itemOnFloor: CELLS.mapBy(c => 0),
        markerPlacedAt: Set()
      },
      monsters: ids.mapBy(m => {
        position: l.monsterAt.get(m), hp: groupsOf(m), lostSightTurns: 0, dazed: false,
        friendly: l.friendly.contains(m), asleep: l.asleep.contains(m),
        mode: if (l.asleep.contains(m)) IdleAsleep else IdleWandering
      })
    }
  }

  pure val NO_COMBAT: CombatState = {
    participants: Set(), wasFriendly: Set(), summoned: 0, hiddenCharacters: Set(),
    round: 0, deadAtStart: Set(), formation: []
  }
  pure def newScenario(id: int): Scenario = {
    id: id, status: Active, heldKeyItems: Set(), usedKeyItems: Set(),
    occurredEvents: Set(), achieved: Set(), registeredWarps: Set()
  }

  // ===========================================================================
  // 操作の部品（契約の表の StartCombat / LeaveCombat / ReturnToTown / PartyWipe など）
  // ===========================================================================
  pure def outcome(g: Game, e: CombatEnd): Outcome = { game: g, end: e, before: g, eventFired: false }

  /** [REQ-82][REQ-130][REQ-131] */
  pure def startCombat(g: Game, m: int): Game = {
    ...g, mode: Combat,
    activeEffects: dropSpell(g.activeEffects, Masopic),
    monsters: g.monsters.setBy(m, p => { ...p, mode: Hostile, friendly: false, lostSightTurns: 0 }),
    combat: { ...NO_COMBAT,
      participants: Set(m),
      wasFriendly: if (g.monsters.get(m).friendly) Set(m) else Set(),
      deadAtStart: deadOf(g).intersect(partySet(g)) }
  }

  /** [REQ-159][REQ-160][REQ-171] 戦闘の終わりの共通処理。倒した敵は階から消える。
   *  全員が眠っている相手は IdleAsleep、友好的だった相手は友好的に戻る */
  pure def leaveCombat(g: Game): Game = {
    pure val gone = g.combat.participants.exclude(living(g, g.combat.participants))
    pure val back = g.combat.wasFriendly.exclude(gone)
    { ...g, mode: Exploration, combat: NO_COMBAT,
      party: if (g.combat.formation == []) g.party else g.combat.formation,                // [REQ-279]
      activeEffects: g.activeEffects.filter(e => e.duration != CombatOnly),
      monsters: g.monsters.keys().exclude(gone).mapBy(m => {
        pure val p = g.monsters.get(m)
        pure val q = if (back.contains(m)) { ...p, mode: IdleWandering, friendly: true, lostSightTurns: 0 } else p
        if (g.combat.participants.contains(m) and p.asleep) { ...q, mode: IdleAsleep, lostSightTurns: 0 } else q
      })
    }
  }

  /** [REQ-73][REQ-89][REQ-170] 倒した相手を階から除き、生存者（戦闘不能でない者）に、倒した組の数だけ経験値を与える */
  pure def reward(g: Game, gone: Set[int]): Game =
    if (gone == Set()) g
    else { ...g, monsters: without(g.monsters, gone), roster: g.roster.keys().mapBy(c => {
      pure val ch = g.roster.get(c)
      if (partySet(g).contains(c) and not(isDown(ch))) { ...ch, xp: ch.xp + gone.size() } else ch
    }) }

  /** [REQ-170][REQ-87][REQ-214] 逃走か呪文で戦闘を抜ける。倒した敵の分の経験値が入り（全滅では入らない）、参加していた敵は1ターン動けない */
  pure def escapeCombat(g: Game): Game = {
    pure val left = leaveCombat(reward(g, g.combat.participants.exclude(living(g, g.combat.participants))))
    { ...left, monsters: left.monsters.keys().mapBy(m =>
      { ...left.monsters.get(m), dazed: g.combat.participants.contains(m) }) }
  }

  /** [REQ-26][REQ-44][REQ-96][REQ-143][REQ-141] パーティの眠りと毒も治る（死亡者の毒も）。沈黙はモデルに持たない */
  pure def returnToTown(g: Game, lay: int): Game = {
    pure val done = g.scenario.status == GoalMet
    pure val g1 = { ...g,
      mode: Town, phase: Input, position: TOWN_CELL, activeEffects: Set(), combat: NO_COMBAT,
      scenario: { ...g.scenario, status: if (done) Completed else g.scenario.status },
      roster: g.roster.keys().mapBy(c => {
        pure val ch = g.roster.get(c)
        if (not(partySet(g).contains(c))) ch
        else { ...ch, poisoned: false, status: if (ch.status == Asleep) Ok else ch.status,
          abrielUnlocked: ch.abrielUnlocked or (done and ch.class == Mage) }
      })
    }
    regenerate(g1, lay)
  }

  pure def goTown(g: Game, e: CombatEnd, lay: int): Outcome =
    { game: returnToTown(g, lay), end: e, before: g, eventFired: false }

  /** [REQ-108][REQ-109][REQ-110] deadBefore は、すでに死亡していた者 */
  pure def partyWipe(g: Game, deadBefore: Set[int], lay: int): Outcome = {
    pure val g1 = { ...g, roster: g.roster.keys().mapBy(c => {
      pure val ch = g.roster.get(c)
      if (not(partySet(g).contains(c))) ch
      else if (deadBefore.contains(c)) { ...ch, gold: ch.gold / 2 }
      else { ...ch, gold: ch.gold / 2, status: Ok, hp: 1, poisoned: false }
    }) }
    pure val g2 = if (g1.mode == Combat) leaveCombat(g1) else g1
    { game: returnToTown(g2, lay), end: Wiped, before: g, eventFired: false }
  }

  /** [REQ-160][INV-30] 戦闘不能になった者は、隠れている状態が解ける */
  pure def revealDown(g: Game): Game = { ...g, combat: { ...g.combat,
    hiddenCharacters: g.combat.hiddenCharacters.filter(c => not(isDown(g.roster.get(c)))) } }

  /** ターンの終わり: turn、効果の期限、毒。毒は1ターンに hp を 1 減らす [REQ-174] */
  pure def endTurn(g: Game): Game = revealDown({
    ...g, turn: g.turn + 1, activeEffects: tickEffects(g.activeEffects),
    roster: g.roster.keys().mapBy(c => {
      pure val ch = g.roster.get(c)
      if (partySet(g).contains(c) and ch.poisoned) loseHp(ch) else ch
    })
  })

  type Arrival = { game: Game, prompt: Set[int], toTown: bool, eventFired: bool }

  /** 足元の物を拾う [REQ-37][REQ-39][REQ-41][REQ-173]
   *  【仮定】弾は、空きのある者がいれば全部まとめて渡す */
  pure def takeItems(g: Game): Game = {
    pure val c = g.position
    pure val g1 =
      if (g.dungeon.hasKeyItem and layoutOf(g.dungeon.layout).keyItemAt == c)
        { ...g,
          dungeon: { ...g.dungeon, hasKeyItem: false },
          scenario: { ...g.scenario, heldKeyItems: g.scenario.heldKeyItems.union(Set("K1")) } }
      else g
    pure val n = g1.dungeon.itemOnFloor.get(c)
    pure val takers = partySet(g1).filter(p => itemsOf(g1.roster.get(p)) + n <= MAX_ITEMS)
    if (n > 0 and takers != Set()) {
      pure val taker = takers.fold(99, (a, b) => minOf(a, b))
      { ...updChar(g1, taker, ch => { ...ch, ammo: ch.ammo + n }),
        dungeon: { ...g1.dungeon, itemOnFloor: g1.dungeon.itemOnFloor.set(c, 0) } }
    } else g1
  }

  /** 通行条件のある階段の上で、キーアイテムが揃っていれば自動で達成する [REQ-167] */
  pure def achieve(g: Game): Game =
    if (g.position == DOWN_STAIRS and g.scenario.heldKeyItems.contains("K1"))
      { ...g, scenario: { ...g.scenario,
        heldKeyItems: g.scenario.heldKeyItems.exclude(Set("K1")),
        usedKeyItems: g.scenario.usedKeyItems.union(Set("K1")),
        achieved: g.scenario.achieved.union(Set("C1")) } }
    else g

  /** マスに着いたときの処理。拾得 → 罠 → イベントの順 [REQ-37][REQ-41][REQ-55][REQ-104][REQ-105]
   *  歩き以外（階段、逃走、呪文、位置の入れ替え）で着いたときも、罠とイベントは同じように起きる [REQ-166]
   *  pickUp は、歩いたときと入れ替えのときだけ真（m なら偽）[REQ-173] */
  pure def arrive(g: Game, c: Cell, pickUp: bool, victim: int, trapHarm: Harm): Arrival = {
    pure val l = layoutOf(g.dungeon.layout)
    pure val g0 = { ...g, position: c }
    pure val g2 = if (pickUp) takeItems(g0) else g0
    // 罠
    pure val g3 = if (l.trapAt == c) updChar(g2, victim, ch => applyHarm(ch, trapHarm)) else g2
    // 罠で全滅したら、イベントは起きない
    if (wiped(g3)) { game: g3, prompt: Set(), toTown: false, eventFired: false }
    else {
      // イベントA: お金を 1 もらう一度きりのイベント [REQ-104]
      pure val fires = g3.dungeon.hasEventA and l.eventAt == c
        and not(g3.scenario.occurredEvents.contains("E1"))
      pure val g4 =
        if (fires)
          { ...updChar(g3, g3.party[0], ch => { ...ch, gold: ch.gold + 1 }),
            dungeon: { ...g3.dungeon, hasEventA: false },
            scenario: { ...g3.scenario, occurredEvents: g3.scenario.occurredEvents.union(Set("E1")) } }
        else g3
      // イベントB: ワープ先の登録と、街へのワープ地点 [REQ-105][REQ-139][REQ-157]
      {
        game: achieve(g4), eventFired: fires, toTown: l.townWarpAt == c,
        prompt: Set(1, 2).filter(w => l.registrationAt.get(w) == c
          and not(g4.scenario.registeredWarps.contains(w)))
      }
    }
  }

  /** 着いた後を片付ける。usesTurn なら turn を進めて monsterTurn へ */
  pure def settle(a: Arrival, end: CombatEnd, usesTurn: bool, deadBefore: Set[int], lay: int): Outcome = {
    pure val g = a.game
    if (wiped(g))
      partyWipe(if (usesTurn) { ...g, turn: g.turn + 1 } else g, deadBefore, lay)
    else if (a.toTown)
      { ...goTown(if (usesTurn) { ...g, turn: g.turn + 1 } else g, end, lay), eventFired: a.eventFired }
    else {
      pure val g1 = if (usesTurn) endTurn(g) else g
      if (wiped(g1)) { ...partyWipe(g1, deadBefore, lay), eventFired: a.eventFired }
      else {
        pure val following = if (usesTurn) MonsterPhase else Input
        pure val g2 = { ...g1, mode: Exploration,
          phase: a.prompt.fold(following, (acc, w) => WarpChoice({ warp: w, monstersNext: usesTurn })) }
        { game: g2, end: end, before: g2, eventFired: a.eventFired }
      }
    }
  }

  /** [REQ-125] 別の階へ移ると、元の階の追跡が切れる */
  pure def changeFloor(g: Game, c: Cell): Game =
    if (c.depth == g.position.depth) g
    else { ...g, monsters: g.monsters.keys().mapBy(m => {
      pure val p = g.monsters.get(m)
      if (p.position.depth == g.position.depth)
        { ...p, mode: if (p.mode == Hostile) IdleWandering else p.mode, lostSightTurns: 0, dazed: false }
      else p
    }) }

  // ===========================================================================
  // MonsterTurn [REQ-74〜80][REQ-149][REQ-164]
  // ===========================================================================
  pure def isRepelled(g: Game, m: int): bool = m == UNDEAD and ableOf(g, Priest) != Set()

  type MonsterChoice = { wander: int -> (int, int), sights: Set[int], wakes: Set[int] }

  pure def moveMonster(g: Game, m: int, ch: MonsterChoice): Game = {
    pure val p = g.monsters.get(m)
    // 退魔: 近づく動きだけを止める。【仮定】徘徊で近づくことも止める [REQ-149]
    pure val free = neighbors(p.position).filter(c =>
      c != g.position and monsterOn(g, c) == Set() and keepsRoom(g, m, c)
      and (isRepelled(g, m) implies dist(c, g.position) >= dist(p.position, g.position)))
    if (p.mode == Hostile) {
      // キャンプ中でも襲う [REQ-278]
      if (g.mode != Combat and adjacent(p.position, g.position) and not(isRepelled(g, m)))
        startCombat(g, m)                                       // 相手のマスへ入ろうとした [REQ-82]
      else {
        pure val closer = free.filter(c => dist(c, g.position) < dist(p.position, g.position))
        if (closer == Set()) g
        else updMonster(g, m, q => { ...q, position: straightest(closer, g.position) })
      }
    } else {
      pure val dest = stepTo(p.position, ch.wander.get(m))
      if (free.contains(dest)) updMonster(g, m, q => { ...q, position: dest }) else g
    }
  }

  /** 視認と見失い [REQ-75][REQ-78][REQ-79][REQ-80] */
  pure def updateSight(g: Game, m: int, ch: MonsterChoice): Game = {
    pure val p = g.monsters.get(m)
    pure val seen = inSight(p.position, g.position)
    if (p.mode == Hostile) {
      if (seen) updMonster(g, m, q => { ...q, lostSightTurns: 0 })
      else if (p.lostSightTurns + 1 >= LOST_SIGHT_LIMIT)
        updMonster(g, m, q => { ...q, mode: IdleWandering, lostSightTurns: 0 })
      else updMonster(g, m, q => { ...q, lostSightTurns: q.lostSightTurns + 1 })
    }
    else if (p.mode == IdleWandering and seen and not(p.friendly) and ch.sights.contains(m)
        and (hasEffect(g, Masopic) implies m == BOSS))           // ボスには効きにくいだけで、気づかれうる
      updMonster(g, m, q => { ...q, mode: Hostile, lostSightTurns: 0 })
    else g
  }

  pure def monsterActs(g: Game, m: int, ch: MonsterChoice): Game =
    if (not(hereOf(g).contains(m))) g
    else {
      pure val p = g.monsters.get(m)
      // 眠っている間は動かず、視認もしない。確率で目覚める。参加中でも、逃げられた直後でも同じ [REQ-172]
      // 目覚めても、そのターンは動かず、追跡もしない [REQ-129]
      if (p.asleep)
        updMonster(g, m, q => if (ch.wakes.contains(m))
          { ...q, dazed: false, asleep: false, mode: if (q.mode == IdleAsleep) IdleWandering else q.mode }
          else { ...q, dazed: false })
      else if (g.combat.participants.contains(m)) g
      else if (p.dazed) updMonster(g, m, q => { ...q, dazed: false })   // 逃げられたラウンドの番 [REQ-87]
      else updateSight(moveMonster(g, m, ch), m, ch)
    }

  /** 戦闘に加われる位置にいる、まだ参加していない Hostile */
  pure def besieging(g: Game): Set[int] =
    hereOf(g).exclude(g.combat.participants).filter(m => {
      pure val p = g.monsters.get(m)
      p.mode == Hostile and not(p.asleep) and adjacent(p.position, g.position)
        and not(isRepelled(g, m))                               // 増援にも加えない [REQ-149][REQ-85]
    })
  pure def fitsIn(g: Game, m: int): bool =
    groupCount(g, g.combat.participants) + g.monsters.get(m).hp <= MAX_ENEMY_GROUPS

  /** キャンプ中に戦闘に入ったら、並びが乱れ、味方の行動できないラウンドが続く。swap は、並びが入れ替わるか [REQ-278] */
  pure def runMonsterTurn(g: Game, ch: MonsterChoice, wakers: Set[int], swap: bool): Game = {
    pure val g1 = { ...g, roster: g.roster.keys().mapBy(c => {
      pure val r = g.roster.get(c)
      // turn が進むたびに、眠っている者は確率で目覚める。モンスターが動くより先 [REQ-172]
      if (wakers.contains(c) and r.status == Asleep) { ...r, status: Ok } else r
    }) }
    pure val g2 = MONSTER_ORDER.foldl(g1, (acc, m) => monsterActs(acc, m, ch))
    if (g.mode == Camp and g2.mode == Combat)
      { ...g2, phase: AmbushPhase, combat: { ...g2.combat, formation: g.party },
        party: if (swap and g.party.length() == 2) [g.party[1], g.party[0]] else g.party }
    else { ...g2, phase: if (g2.mode == Combat and besieging(g2) != Set()) JoinPhase else Input }
  }

  // ===========================================================================
  // 操作の記録
  // ===========================================================================
  pure def nextHist(g: Game, h: History, o: Outcome): History = {
    eventACount:
      (if (o.game.scenario.id != g.scenario.id) 0 else h.eventACount) + (if (o.eventFired) 1 else 0),
    deadAtCombatStart:
      if (o.game.mode == Combat and g.mode != Combat) deadOf(o.game) else h.deadAtCombatStart,
    // 戦闘の中での全滅は戦闘の開始時、それ以外はターンの開始時で判定する [REQ-109][REQ-110]
    wipeRef:
      if (o.end != Wiped) h.wipeRef
      else if (o.before.mode == Combat) h.deadAtCombatStart
      else deadOf(g),
    end: o.end, before: o.before
  }

  action commit(name: str, o: Outcome): bool = all {
    prev' = game, game' = o.game, lastAction' = name, lastResult' = Accepted,
    hist' = nextHist(game, hist, o),
    saved' = saved, savedGame' = savedGame, savedHist' = savedHist,
  }
  action done(name: str, g: Game): bool = commit(name, outcome(g, Ongoing))

  /** 拒否: 状態も turn も変えずに理由を示す [REQ-06] */
  action reject(name: str, why: Reason): bool = all {
    why != Pass,
    prev' = game, game' = game, lastAction' = name, lastResult' = Rejected(why),
    hist' = { ...hist, end: Ongoing, before: game },
    saved' = saved, savedGame' = savedGame, savedHist' = savedHist,
  }

  val ready: bool = game.phase == Input
  val inTown: bool = ready and game.mode == Town
  val exploring: bool = ready and game.mode == Exploration
  /** 行動可能な者がいて、休憩以外もできる [REQ-168] */
  val acting: bool = exploring and ableIn(game) != Set()
  val camping: bool = ready and game.mode == Camp
  val fighting: bool = ready and game.mode == Combat
  val members: Set[int] = partySet(game)
  val livingMembers: Set[int] = partySet(game).filter(c => not(isDead(game.roster.get(c))))

  // ===========================================================================
  // 街の操作
  // ===========================================================================
  // [REQ-09][REQ-10] 列の末尾に加える
  pure def addReason(g: Game, c: int): Reason =
    if (partySet(g).contains(c)) AlreadyInParty
    else if (g.party.length() >= MAX_PARTY) PartyFull
    else Pass
  action addToParty(c: int): bool = all {
    inTown, addReason(game, c) == Pass,
    done("AddToParty", { ...game, party: game.party.append(c) }),
  }
  action rejectAddToParty(c: int): bool = all { inTown, reject("AddToParty", addReason(game, c)) }

  action removeFromParty(c: int): bool = all {                             // [REQ-09]
    inTown, members.contains(c),
    done("RemoveFromParty", { ...game, party: game.party.select(x => x != c) }),
  }

  // [REQ-11][REQ-12][REQ-180] 目印か弾を、1個 1 のお金で買う
  pure def buyReason(g: Game, c: int): Reason =
    if (g.roster.get(c).status != Ok) NotOk
    else if (g.roster.get(c).gold < 1) NoGold
    else if (itemsOf(g.roster.get(c)) >= MAX_ITEMS) NoRoom
    else Pass
  action buyItem(c: int, isMarker: bool): bool = all {
    inTown, members.contains(c), buyReason(game, c) == Pass,
    done(if (isMarker) "BuyMarker" else "BuyAmmo", updChar(game, c, ch => {
      ...ch, gold: ch.gold - 1,
      markers: ch.markers + (if (isMarker) 1 else 0), ammo: ch.ammo + (if (isMarker) 0 else 1) })),
  }
  action rejectBuyItem(c: int): bool = all {
    inTown, members.contains(c), reject("BuyItem", buyReason(game, c)) }

  // [REQ-13][REQ-14] 対象の状態は契約の文面どおり。毒と Asleep は入っていない
  pure def healReason(g: Game, target: int, payer: int): Reason =
    if (not(Set(Paralyzed, Petrified, Dead, Ashes).contains(g.roster.get(target).status))) NotTreatable
    else if (g.roster.get(payer).gold < 1) NoGold
    else Pass
  action healAtTemple(target: int, payer: int, success: bool): bool = all {
    inTown, healReason(game, target, payer) == Pass,
    // 失敗するのは蘇生だけ [REQ-13]
    success or isDead(game.roster.get(target)),
    done("HealAtTemple", updChar(updChar(game, payer, p => { ...p, gold: p.gold - 1 }), target, ch =>
      if (success) { ...ch, status: Ok, hp: maxOf(ch.hp, 1) }
      else { ...ch, status: if (ch.status == Dead) Ashes else Lost })),
  }
  action rejectHealAtTemple(target: int, payer: int): bool = all {
    inTown, reject("HealAtTemple", healReason(game, target, payer)) }

  // [REQ-15] 抽象化: 部屋は1種類で全回復。年齢とレベルは扱わない
  pure def innReason(g: Game, c: int): Reason =
    if (g.roster.get(c).status != Ok) NotOk else if (g.roster.get(c).gold < 1) NoGold else Pass
  action restAtInn(c: int): bool = all {
    inTown, members.contains(c), innReason(game, c) == Pass,
    done("RestAtInn", updChar(game, c, ch => { ...ch, gold: ch.gold - 1, hp: MAX_HP, mp: MAX_MP })),
  }
  action rejectRestAtInn(c: int): bool = all {
    inTown, members.contains(c), reject("RestAtInn", innReason(game, c)) }

  action changeClass(c: int, k: CharacterClass): bool = all {              // [REQ-23][REQ-141]
    inTown, game.roster.get(c).status == Ok, game.roster.get(c).class != k,
    done("ChangeClass", updChar(game, c, ch => { ...ch, class: k })),
  }

  // [REQ-16][REQ-17]
  pure def enterReason(g: Game): Reason =
    if (ableIn(g) == Set()) NoAbleMember
    else if (g.scenario.status == Completed) NotReported
    else if (g.scenario.status != Active) NoActiveCommission
    else Pass
  // 着いたマスの罠とイベントは起きず、物も拾わない [REQ-166][REQ-173]
  action enterDungeon: bool = all {
    inTown, enterReason(game) == Pass,
    done("EnterDungeon", { ...game, mode: Exploration, position: landing(game, ENTRANCE) }),
  }
  action rejectEnterDungeon: bool = all { inTown, reject("EnterDungeon", enterReason(game)) }

  /** 受けている依頼があるか。報告待ちを含む [INV-33] */
  pure def isOngoing(g: Game): bool = Set(Active, GoalMet, Completed).contains(g.scenario.status)
  // [REQ-25][REQ-103][REQ-106][REQ-145][REQ-286]
  pure def acceptReason(g: Game): Reason = if (isOngoing(g)) CommissionAccepted else Pass
  action acceptCommission(layout: int): bool = all {
    inTown, acceptReason(game) == Pass,
    done("AcceptCommission", regenerate({ ...game, scenario: newScenario(game.scenario.id + 1) }, layout)),
  }
  action rejectAcceptCommission: bool = all { inTown, reject("AcceptCommission", acceptReason(game)) }

  // [REQ-106][REQ-288][REQ-290] 報酬のお金と品は guild.qnt で扱い、ここでは状態だけを変える
  pure def reportReason(g: Game): Reason =
    if (not(isOngoing(g))) NothingToReport
    else if (g.scenario.status != Completed) NotCompleted
    else if (g.party == []) NobodyInParty
    else Pass
  action reportCommission: bool = all {
    inTown, reportReason(game) == Pass,
    done("ReportCommission", { ...game, scenario: { ...game.scenario, status: Reported } }),
  }
  action rejectReportCommission: bool = all { inTown, reject("ReportCommission", reportReason(game)) }

  // [REQ-144]
  pure def abandonReason(g: Game, confirmed: bool): Reason =
    if (g.scenario.status != Active) NoActiveCommission
    else if (not(confirmed)) NeedsConfirmation
    else Pass
  action abandonCommission: bool = all {
    inTown, abandonReason(game, true) == Pass,
    done("AbandonCommission", { ...game, scenario: { ...game.scenario, status: Abandoned } }),
  }
  action rejectAbandonCommission(confirmed: bool): bool = all {
    inTown, reject("AbandonCommission", abandonReason(game, confirmed)) }

  // ===========================================================================
  // 移動の操作
  // ===========================================================================
  // [REQ-35〜41][REQ-55][REQ-104][REQ-105]
  action move(dir: (int, int), pickUp: bool, victim: int, trapHarm: Harm, layout: int): bool = {
    val dest = stepTo(game.position, dir)
    all {
      acting, adjacent(game.position, dest), monsterOn(game, dest) == Set(),
      commit(if (pickUp) "Move" else "MoveNoPickUp", settle(arrive(game, dest, pickUp, victim, trapHarm), Ongoing, true, deadOf(game), layout)),
    }
  }
  // [REQ-131] 空きマスのない区画ができる入れ替え
  action rejectPassFriendly(m: int): bool = all {
    acting, game.monsters.get(m).friendly, adjacent(game.position, game.monsters.get(m).position),
    not(keepsRoom(game, m, game.position)), reject("PassFriendly", NoRoom),
  }
  action rejectMove(dir: (int, int)): bool = all {                         // [REQ-40]
    acting, not(adjacent(game.position, stepTo(game.position, dir))),
    reject("Move", Blocked),
  }

  // [REQ-82][REQ-131] 敵のマスへ入ろうとした。友好的な相手なら「戦う」を選んだ場合。
  // 接触そのものは turn を進めない。最初のラウンドが turn を進める
  action moveIntoMonster(m: int): bool = all {
    acting, adjacent(game.position, game.monsters.get(m).position),
    // Idle の相手にも、パーティから入れば戦闘になる [REQ-82]
    done("StartCombat", startCombat(game, m)),
  }

  // [REQ-131] 友好的な相手を「見逃す」。位置を入れ替える。
  // 入れ替えで空きマスのない区画ができるときは拒否する。歩いたときと同じく床の物を拾う（m なら拾わない）[REQ-173]
  action passFriendly(m: int, pickUp: bool, victim: int, trapHarm: Harm, layout: int): bool = {
    val p = game.monsters.get(m)
    all {
      acting, p.friendly, adjacent(game.position, p.position),
      keepsRoom(game, m, game.position),
      commit(if (pickUp) "PassFriendly" else "PassFriendlyNoPickUp", settle(
        arrive(updMonster(game, m, q => { ...q, position: game.position }), p.position, pickUp, victim, trapHarm),
        Ongoing, true, deadOf(game), layout)),
    }
  }

  // [REQ-42〜44][REQ-125] turn が 1 進む
  pure def stairsReason(g: Game, down: bool): Reason =
    if (g.position != DOWN_STAIRS and g.position != UP_STAIRS and g.position != ENTRANCE) NotOnStairs
    else if (down != (g.position == DOWN_STAIRS)) NotOnStairs
    else if (down and not(g.scenario.achieved.contains("C1"))) ConditionUnmet
    else Pass
  action useStairs(down: bool, layout: int): bool = {
    val target = if (down) UP_STAIRS else DOWN_STAIRS
    all {
      acting, stairsReason(game, down) == Pass,
      if (game.position == ENTRANCE)
        commit("UseStairs", goTown({ ...game, turn: game.turn + 1 }, Ongoing, layout))
      else {
        val moved = changeFloor(game, target)
        commit("UseStairs", settle(
          arrive(moved, landing(moved, target), false, game.party[0], NoHarm), Ongoing, true, deadOf(game), layout))
      },
    }
  }
  action rejectUseStairs(down: bool): bool = all { acting, reject("UseStairs", stairsReason(game, down)) }

  // [REQ-168] 行動可能な者がいなければ、休憩のほかは拒否。読み込みと新しいゲーム（loadGame / newGame）は受け付ける
  action rejectWithoutAble(op: str): bool = all {
    exploring, ableIn(game) == Set(), reject(op, NoAbleMember) }

  pure def turnOnly(g: Game, lay: int): Outcome =
    settle({ game: g, prompt: Set(), toTown: false, eventFired: false }, Ongoing, true, deadOf(g), lay)

  // [REQ-39][REQ-41][REQ-167] `,` で足元の物を拾う。階段の上で必要なものが揃えば、その場で達成になる
  // turn が 1 進む。拾える物がなければ拒否する [REQ-39]
  pure def pickUpReason(g: Game): Reason = {
    pure val n = g.dungeon.itemOnFloor.get(g.position)
    if (takeItems(g) != g) Pass else if (n > 0) NoRoom else NothingToPick
  }
  action pickUpItem(layout: int): bool = all {
    acting, pickUpReason(game) == Pass, commit("PickUp", turnOnly(achieve(takeItems(game)), layout)) }
  action rejectPickUp: bool = all { acting, reject("PickUp", pickUpReason(game)) }

  // [REQ-46][REQ-47] 休憩。MP は回復しない。祈り（REQ-147）は、気づくかどうかの非決定に含まれる
  pure def healedParty(g: Game): Game = { ...g, roster: g.roster.keys().mapBy(c =>
    if (partySet(g).contains(c)) gainHp(g.roster.get(c)) else g.roster.get(c)) }
  action rest(layout: int): bool = all { exploring, commit("Rest", turnOnly(healedParty(game), layout)) }

  // [REQ-63][REQ-68〜70][REQ-72][REQ-76][REQ-130]
  pure def rangedReason(g: Game, c: int): Reason =
    if (not(canAct(g.roster.get(c)))) CannotAct else if (g.roster.get(c).ammo < 1) NoAmmo else Pass
  action rangedAttack(c: int, target: int, hit: bool, layout: int): bool = {
    val g0 = { ...updChar(game, c, ch => { ...ch, ammo: ch.ammo - 1 }),
      activeEffects: dropSpell(game.activeEffects, Masopic) }
    val spot = game.monsters.get(target).position
    all {
      acting, rangedReason(game, c) == Pass, inSight(game.position, spot),
      if (hit) {
        val g1 = updMonster(damageMonster(g0, target), target,
          p => { ...p, asleep: false, mode: Hostile, friendly: false, lostSightTurns: 0 })
        commit("RangedHit", turnOnly(reward(g1, Set(target).exclude(living(g1, Set(target)))), layout))
      }
      // 外れたら床に落ちる。相手は気づかない
      else commit("RangedMiss", turnOnly({ ...g0, dungeon: { ...g0.dungeon,
        itemOnFloor: g0.dungeon.itemOnFloor.setBy(spot, n => n + 1) } }, layout)),
    }
  }
  action rejectRangedAttack(c: int): bool = all { acting, reject("RangedAttack", rangedReason(game, c)) }

  // [REQ-64][REQ-72][REQ-76][REQ-93][REQ-129] 遠隔の KATINO
  pure def castReason(g: Game, c: int, k: CharacterClass): Reason =
    if (not(canAct(g.roster.get(c)))) CannotAct
    else if (g.roster.get(c).class != k) WrongClass
    else if (g.roster.get(c).mp < 1) NoMp
    else Pass
  pure def payMp(g: Game, c: int): Game = updChar(g, c, ch => { ...ch, mp: ch.mp - 1 })
  action castSpellInField(c: int, target: int, sleep: SleepResult, layout: int): bool = {
    val g0 = { ...payMp(game, c), activeEffects: dropSpell(game.activeEffects, Masopic) }
    all {
      acting, castReason(game, c, Mage) == Pass,
      inSight(game.position, game.monsters.get(target).position),
      commit("CastKatino", turnOnly(updMonster(g0, target, p =>
        if (sleep == AllAsleep)                                // REQ-129 が REQ-76 に優先する
          // 友好的な相手なら、友好的なまま
          { ...p, mode: IdleAsleep, asleep: true, lostSightTurns: 0 }
        else { ...p, mode: Hostile, asleep: false, friendly: false, lostSightTurns: 0 }), layout)),
    }
  }
  action rejectCastSpell(c: int): bool = all { acting, reject("CastKatino", castReason(game, c, Mage)) }

  // [REQ-48][REQ-126]
  pure def campReason(g: Game): Reason =
    if (hereOf(g).exists(m => g.monsters.get(m).mode == Hostile
      and not(g.monsters.get(m).asleep) and inSight(g.monsters.get(m).position, g.position)
      and not(isRepelled(g, m)))) SeenByHostile
    else Pass
  action enterCamp: bool = all { acting, campReason(game) == Pass, done("EnterCamp", { ...game, mode: Camp }) }
  action rejectEnterCamp: bool = all { acting, reject("EnterCamp", campReason(game)) }

  // ===========================================================================
  // ワープ先の登録 [REQ-139][REQ-161]
  // ===========================================================================
  pure def slotsUsed(g: Game): int =
    g.dungeon.markerPlacedAt.size() + g.scenario.registeredWarps.size()
  pure def closeChoice(g: Game, monstersNext: bool): Game =
    { ...g, phase: if (monstersNext) MonsterPhase else Input }
  pure def register(g: Game, w: int): Game = { ...g, scenario: { ...g.scenario,
    registeredWarps: g.scenario.registeredWarps.union(Set(w)) } }

  action registerWarp: bool = match game.phase {
    | WarpChoice(w) => all {
        slotsUsed(game) < MAX_WARPS,
        done("RegisterWarp", closeChoice(register(game, w.warp), w.monstersNext)),
      }
    | _ => all { false, done("", game) }
  }
  // 枠が一杯: 目印を1つ消して登録する
  action registerWarpOverMarker(evict: Cell): bool = match game.phase {
    | WarpChoice(w) => all {
        slotsUsed(game) >= MAX_WARPS, game.dungeon.markerPlacedAt.contains(evict),
        done("RegisterWarpEvict", closeChoice(register({ ...game, dungeon: { ...game.dungeon,
          markerPlacedAt: game.dungeon.markerPlacedAt.exclude(Set(evict)) } }, w.warp), w.monstersNext)),
      }
    | _ => all { false, done("", game) }
  }
  // 枠が一杯: 登録済みのワープ先を1つ消して登録する
  action registerWarpOverWarp(evictWarp: int): bool = match game.phase {
    | WarpChoice(w) => all {
        slotsUsed(game) >= MAX_WARPS, game.scenario.registeredWarps.contains(evictWarp),
        done("RegisterWarpEvict", closeChoice(register({ ...game, scenario: { ...game.scenario,
          registeredWarps: game.scenario.registeredWarps.exclude(Set(evictWarp)) } }, w.warp), w.monstersNext)),
      }
    | _ => all { false, done("", game) }
  }
  // 枠が一杯: 登録を見送る
  action declineWarp: bool = match game.phase {
    | WarpChoice(w) => all {
        slotsUsed(game) >= MAX_WARPS,
        done("DeclineWarp", closeChoice(game, w.monstersNext)),
      }
    | _ => all { false, done("", game) }
  }

  // ===========================================================================
  // キャンプの操作
  // ===========================================================================
  /** 呪文か品を使った後。turn が進み、毒と効果の期限も進んで、モンスターの番になる [REQ-277] */
  pure def campTurn(g: Game, deadBefore: Set[int], lay: int): Outcome = {
    pure val g1 = endTurn(g)
    if (wiped(g1)) partyWipe(g1, deadBefore, lay) else outcome({ ...g1, phase: MonsterPhase }, Ongoing)
  }

  // [REQ-169] turn は進まない
  action leaveCamp: bool = all { camping, done("LeaveCamp", { ...game, mode: Exploration }) }

  // [REQ-136][REQ-137]
  pure def placeReason(g: Game, c: int): Reason =
    if (g.roster.get(c).markers < 1) NoMarker
    else if (slotsUsed(g) >= MAX_WARPS) WarpSlotsFull
    else if (g.dungeon.markerPlacedAt.contains(g.position)) AlreadyPlaced
    else Pass
  action placeMarker(c: int, layout: int): bool = all {
    camping, placeReason(game, c) == Pass,
    commit("PlaceMarker", campTurn({ ...updChar(game, c, ch => { ...ch, markers: ch.markers - 1 }),
      dungeon: { ...game.dungeon,
        markerPlacedAt: game.dungeon.markerPlacedAt.union(Set(game.position)) } }, deadOf(game), layout)),
  }
  action rejectPlaceMarker(c: int): bool = all { camping, reject("PlaceMarker", placeReason(game, c)) }

  // [REQ-162]
  action removeMarker(cell: Cell): bool = all {
    camping, game.dungeon.markerPlacedAt.contains(cell),
    done("RemoveWarp", { ...game, dungeon: { ...game.dungeon,
      markerPlacedAt: game.dungeon.markerPlacedAt.exclude(Set(cell)) } }),
  }
  action removeWarp(w: int): bool = all {
    camping, game.scenario.registeredWarps.contains(w),
    done("RemoveWarp", { ...game, scenario: { ...game.scenario,
      registeredWarps: game.scenario.registeredWarps.exclude(Set(w)) } }),
  }
  action rejectRemoveWarp(w: int): bool = all {
    camping, not(game.scenario.registeredWarps.contains(w)), reject("RemoveWarp", NothingToRemove) }

  // [REQ-97][REQ-140] キャンプの MALOR。移ってキャンプを出るので、turn は進まない
  pure def destinations(g: Game): Set[Cell] =
    g.dungeon.markerPlacedAt.union(
      g.scenario.registeredWarps.map(w => layoutOf(g.dungeon.layout).warpAt.get(w)))
  pure def malorReason(g: Game, c: int): Reason =
    if (castReason(g, c, Mage) != Pass) castReason(g, c, Mage)
    else if (destinations(g) == Set()) NoDestination
    else Pass
  action castMalorInCamp(c: int, destination: Cell, victim: int, trapHarm: Harm, layout: int): bool = {
    val g0 = changeFloor(payMp(game, c), destination)
    all {
      camping, malorReason(game, c) == Pass, destinations(game).contains(destination),
      commit("CastMalor", settle(arrive(g0, landing(g0, destination), false, victim, trapHarm),
        SpellExit, false, deadOf(game), layout)),
    }
  }
  action rejectCastMalor(c: int): bool = all { camping, reject("CastMalor", malorReason(game, c)) }

  // [REQ-98] 現在の階で最も近い帰還手段。抽象化: このモデルの帰還手段は全て REQ-163 を満たす
  pure def returnPoint(g: Game): Cell = {
    pure val stairs = if (g.position.depth == 1) ENTRANCE else UP_STAIRS
    pure val warp = layoutOf(g.dungeon.layout).townWarpAt
    nearest(Set(stairs, warp).filter(c => c.depth == g.position.depth), g.position)
  }
  // 街へのワープ地点なら、そこにモンスターがいても街に戻る [REQ-158]
  pure def loktofeitArrival(g: Game, victim: int): Arrival = {
    pure val rp = returnPoint(g)
    if (rp == layoutOf(g.dungeon.layout).townWarpAt)
      { game: g, prompt: Set(), toTown: true, eventFired: false }
    else arrive(g, landing(g, rp), false, victim, NoHarm)
  }
  action castLoktofeitInCamp(c: int, layout: int): bool = all {
    camping, castReason(game, c, Priest) == Pass,
    commit("CastLoktofeit",
      settle(loktofeitArrival(payMp(game, c), c), SpellExit, false, deadOf(game), layout)),
  }
  action rejectCastLoktofeit(c: int): bool = all {
    camping, reject("CastLoktofeit", castReason(game, c, Priest)) }

  // [REQ-93][REQ-277] キャンプでの補助と回復
  action castBuffInCamp(c: int, spell: Spell, layout: int): bool = all {
    camping, castReason(game, c, Mage) == Pass,
    commit("CastBuff", campTurn(addEffect(payMp(game, c), spell), deadOf(game), layout)),
  }
  action castHealInCamp(c: int, target: int, layout: int): bool = all {
    camping, castReason(game, c, Priest) == Pass,
    commit("CastHeal", campTurn(updChar(payMp(game, c), target, gainHp), deadOf(game), layout)),
  }
  action cancelEffect(spell: Spell): bool = all {                          // [REQ-49]
    camping, hasEffect(game, spell),
    done("CancelEffect", { ...game, activeEffects: dropSpell(game.activeEffects, spell) }),
  }

  // [REQ-99][REQ-141] 抽象化: 効果の表（T-08）がまだないので、唱えられるかどうかだけを見る
  pure def abrielReason(g: Game, c: int): Reason =
    if (not(g.roster.get(c).abrielUnlocked)) NotUnlocked
    else if (not(canAct(g.roster.get(c)))) CannotAct
    else if (g.roster.get(c).mp < 1) NoMp
    else Pass
  action castAbriel(c: int, layout: int): bool = all {
    camping, abrielReason(game, c) == Pass, commit("CastAbriel", campTurn(payMp(game, c), deadOf(game), layout)) }
  action rejectCastAbriel(c: int): bool = all { camping, reject("CastAbriel", abrielReason(game, c)) }

  // ===========================================================================
  // 戦闘 [REQ-83][REQ-84][REQ-91]
  // 抽象化: 1ラウンドで効果のある行動は、味方1人・召喚1体・敵1回だけにする
  // ===========================================================================
  pure def tacticReason(g: Game, c: int, t: Tactic): Reason = {
    pure val ch = g.roster.get(c)
    if (not(canAct(ch))) CannotAct
    else match t {
      | CastKatino => castReason(g, c, Mage)
      | CastMogref => castReason(g, c, Mage)
      | CastSocordi => castReason(g, c, Mage)
      | Hide =>
          if (ch.class != Thief) WrongClass
          else if (g.combat.hiddenCharacters.contains(c)) AlreadyHidden else Pass         // [REQ-133]
      | Backstab => if (g.combat.hiddenCharacters.contains(c)) Pass else NotHidden        // [REQ-135]
      | _ => Pass
    }
  }

  /** 味方1人の行動。行動できなくなっていれば無効 [REQ-91] */
  pure def allyActs(g: Game, c: int, t: Tactic, target: int, works: bool): Game =
    if (not(canAct(g.roster.get(c))) or t == Defend) g
    else {
      pure val g0 =
        if (t == CastKatino or t == CastMogref or t == CastSocordi) payMp(g, c)
        else if (t == Backstab) { ...g, combat: { ...g.combat,                           // [REQ-134]
          hiddenCharacters: g.combat.hiddenCharacters.exclude(Set(c)) } }
        else g
      if (t == CastMogref) addEffect(g0, Mogref)
      else if (t == CastSocordi) { ...g0, combat: { ...g0.combat, summoned: 1 } }          // [REQ-100]
      else if (not(works)) g0
      else if (t == Hide) { ...g0, combat: { ...g0.combat,
        hiddenCharacters: g0.combat.hiddenCharacters.union(Set(c)) } }
      else if (living(g0, Set(target)) == Set()) g0                                        // 対象が死亡済み
      else if (t == CastKatino) updMonster(g0, target, p => { ...p, asleep: true })
      else damageMonster(g0, target)
    }

  pure def summonActs(g: Game, target: int, hits: bool): Game =
    if (g.combat.summoned == 0 or not(hits) or living(g, Set(target)) == Set()) g
    else damageMonster(g, target)

  /** 敵の行動。起きている敵が生きていなければ何も起きない */
  pure def enemyActs(g: Game, victim: int, harm: Harm): Game =
    if (living(g, g.combat.participants).filter(m => not(g.monsters.get(m).asleep)) == Set()) g
    else revealDown(updChar(g, victim, ch => applyHarm(ch, harm)))

  /** 双方の行動が終わった後の判定。全滅 → 勝利 → 続行の順（相打ちは全滅を優先）*/
  pure def judge(g: Game, lay: int): Outcome = {
    pure val g1 = endTurn(g)                  // 毒は勝敗の判定の前に効く [REQ-174]
    if (wiped(g1)) partyWipe(g1, g1.combat.deadAtStart, lay)
    else if (living(g1, g1.combat.participants) == Set()) {            // EndCombat [REQ-89]
      pure val g2 = leaveCombat(reward(g1, g1.combat.participants))
      outcome({ ...updChar(g2, g2.party[0], ch => { ...ch, gold: ch.gold + 1 }), phase: MonsterPhase }, Victory)
    }
    else outcome({ ...g1, phase: MonsterPhase, combat: { ...g1.combat, round: g1.combat.round + 1 } }, Ongoing)
  }

  action resolveRound(c: int, tactic: Tactic, target: int, works: bool, summonHits: bool,
      enemyFirst: bool, victim: int, harm: Harm, layout: int): bool = all {
    fighting, tacticReason(game, c, tactic) == Pass, game.combat.participants.contains(target),
    commit("ResolveRound", judge(
      if (enemyFirst) summonActs(allyActs(enemyActs(game, victim, harm), c, tactic, target, works), target, summonHits)
      else enemyActs(summonActs(allyActs(game, c, tactic, target, works), target, summonHits), victim, harm),
      layout)),
  }
  // [REQ-83] 行動可能な者がいなければ、コマンドを待たずに解決する
  action roundWithoutCommand(victim: int, harm: Harm, layout: int): bool = all {
    fighting, ableIn(game) == Set(),
    commit("ResolveRound", judge(enemyActs(game, victim, harm), layout)),
  }
  action rejectTactic(c: int, tactic: Tactic): bool = all {
    fighting, reject("ResolveRound", tacticReason(game, c, tactic)) }

  // [REQ-87] 参加中のどの敵とも隣り合わない、隣の空きマス
  pure def fleeCells(g: Game): Set[Cell] = neighbors(g.position).intersect(monsterFree(g)).filter(c =>
    living(g, g.combat.participants).forall(m => not(adjacent(c, g.monsters.get(m).position))))

  // そのラウンドの monsterTurn が「動けない1ターン」にあたる。成功したラウンドでは敵は行動しない [REQ-87]
  action flee(dest: Cell, victim: int, trapHarm: Harm, layout: int): bool = {
    val fled = escapeCombat(game)
    all {
      fighting, ableIn(game) != Set(), fleeCells(game).contains(dest),
      commit("Flee", settle(arrive(fled, dest, false, victim, trapHarm), Fled, true, deadOf(game), layout)),
    }
  }
  // [REQ-88] 失敗か、逃げる先がない。味方の行動は失われるが、ラウンドは進むので状態は変わる
  action fleeFails(victim: int, harm: Harm, layout: int): bool = {
    val o = judge(enemyActs(game, victim, harm), layout)
    all {
      fighting, ableIn(game) != Set(),
      prev' = game, game' = o.game, lastAction' = "FleeFails", lastResult' = Rejected(NoFleeCell),
      hist' = nextHist(game, hist, o),
      saved' = saved, savedGame' = savedGame, savedHist' = savedHist,
    }
  }

  // [REQ-138] 戦闘中の MALOR: 同じ階の無作為な空きマスへ
  action castMalorInCombat(c: int, dest: Cell, victim: int, trapHarm: Harm, layout: int): bool = {
    val g0 = escapeCombat(payMp(game, c))
    all {
      fighting, castReason(game, c, Mage) == Pass,
      dest.depth == game.position.depth, dest != game.position, monsterOn(game, dest) == Set(),
      commit("CastMalor", settle(arrive(g0, dest, false, victim, trapHarm), SpellExit, true, deadOf(game), layout)),
    }
  }
  action castLoktofeitInCombat(c: int, layout: int): bool = all {          // [REQ-98]
    fighting, castReason(game, c, Priest) == Pass,
    commit("CastLoktofeit",
      settle(loktofeitArrival(escapeCombat(payMp(game, c)), c), SpellExit, true, deadOf(game), layout)),
  }

  // ===========================================================================
  // ターンの続き
  // ===========================================================================
  action monstersAct(wander: int -> (int, int), sights: Set[int], wakes: Set[int], wakers: Set[int], swap: bool): bool = all {
    game.phase == MonsterPhase,
    done("MonsterTurn", runMonsterTurn(game, { wander: wander, sights: sights, wakes: wakes }, wakers, swap)),
  }
  // [REQ-278] キャンプを襲われ、味方が行動できないラウンド。加われるほかの組は、この後に加わる
  action ambushRound(victim: int, harm: Harm, layout: int): bool = all {
    game.phase == AmbushPhase, commit("AmbushRound", judge(enemyActs(game, victim, harm), layout)),
  }
  action joinCombat(m: int): bool = all {                                  // [REQ-85]
    game.phase == JoinPhase, besieging(game).contains(m), fitsIn(game, m),
    done("JoinCombat", {
      val g1 = { ...game, combat: { ...game.combat, participants: game.combat.participants.union(Set(m)) } }
      { ...g1, phase: if (besieging(g1) == Set()) Input else JoinPhase }
    }),
  }
  // [REQ-90] 残りは上限を超えるので、移動画面で待つ
  action reinforcementWaits: bool = all {
    game.phase == JoinPhase, besieging(game).forall(m => not(fitsIn(game, m))),
    prev' = game, game' = { ...game, phase: Input }, lastAction' = "JoinCombat",
    lastResult' = Rejected(EnemyGroupsFull), hist' = { ...hist, end: Ongoing, before: game },
    saved' = saved, savedGame' = savedGame, savedHist' = savedHist,
  }

  // ===========================================================================
  // セーブと読み込み [REQ-111〜116]
  // ===========================================================================
  pure def toSaveData(g: Game): SaveData = {
    formatVersion: FORMAT_VERSION, mode: g.mode, turn: g.turn, position: g.position,
    dungeon: g.dungeon, scenario: g.scenario, roster: g.roster, party: g.party,
    activeEffects: g.activeEffects, monsters: g.monsters
  }
  pure def fromSaveData(s: SaveData): Game = {
    mode: s.mode, turn: s.turn, position: s.position, phase: Input, combat: NO_COMBAT,
    dungeon: s.dungeon, scenario: s.scenario, roster: s.roster, party: s.party,
    activeEffects: s.activeEffects, monsters: s.monsters
  }
  action saveGame: bool = all {
    inTown or camping,
    saved' = toSaveData(game), savedGame' = game, savedHist' = hist,
    prev' = game, game' = game, lastAction' = "SaveGame", lastResult' = Accepted,
    hist' = { ...hist, end: Ongoing, before: game },
  }
  action rejectSaveGame: bool = all {                                      // [REQ-113]
    exploring or fighting, reject("SaveGame", WrongMode) }
  action downloadInterrupted: bool = all {                                 // [REQ-115]
    inTown or camping, reject("SaveGame", DownloadFailed) }

  // [REQ-112][REQ-116] 進行中のゲームは常にあるものとし、確認済みのときだけ読み込む。Combat 中でもよい
  action loadGame: bool = all {
    ready,
    prev' = game, game' = fromSaveData(saved), lastAction' = "LoadGame", lastResult' = Accepted,
    hist' = { ...savedHist, end: Ongoing, before: fromSaveData(saved) },
    saved' = saved, savedGame' = savedGame, savedHist' = savedHist,
  }
  action rejectLoadGame(broken: bool): bool = all {                        // [REQ-114][REQ-116]
    ready, reject("LoadGame", if (broken) BrokenFile else NeedsConfirmation) }

  // [REQ-165] 新しいゲーム。上書きは確認済み。
  // 抽象化: 名簿の人数は変えられないので、空の名簿の代わりに、作りたての3人とパーティなしにする
  action newGame(layout: int): bool = {
    val g = regenerate({ ...START, party: [], scenario: { ...newScenario(0), status: NoScenario } }, layout)
    all {
      ready,
      prev' = game, game' = g, lastAction' = "NewGame", lastResult' = Accepted,
      hist' = { eventACount: 0, deadAtCombatStart: Set(), wipeRef: Set(), end: Ongoing, before: g },
      saved' = saved, savedGame' = savedGame, savedHist' = savedHist,
    }
  }
  action rejectNewGame: bool = all { ready, reject("NewGame", NeedsConfirmation) }

  // ===========================================================================
  // どの状態でも起きる異常系
  // ===========================================================================
  // [REQ-07] 処理の途中に届いた入力（連打など）
  action rejectBusyInput: bool = all { not(ready), reject("AnyInput", Busy) }
  // [REQ-06] 今の GameMode では使えない操作
  action rejectWrongMode(op: str): bool = all {
    ready,
    or {
      op == "EnterDungeon" and game.mode != Town,
      op == "Move" and game.mode != Exploration,
      op == "PlaceMarker" and game.mode != Camp,
      op == "ResolveRound" and game.mode != Combat,
    },
    reject(op, WrongMode),
  }

  // ===========================================================================
  // 初期化と1ステップ
  // ===========================================================================
  pure val START: Game = {
    mode: Town, phase: Input, turn: 0, position: TOWN_CELL,
    dungeon: { layout: 1, hasKeyItem: true, hasEventA: true, itemOnFloor: Map(), markerPlacedAt: Set() },
    scenario: newScenario(1),
    roster: CHARACTERS.mapBy(c => {
      class: if (c == 1) Mage else if (c == 2) Priest else Thief,
      status: Ok, poisoned: false, hp: MAX_HP, mp: MAX_MP, xp: 0, gold: 3,
      markers: if (c == 1) 1 else 0, ammo: 1, abrielUnlocked: false }),
    party: [1, 2], activeEffects: Set(), monsters: Map(), combat: NO_COMBAT
  }
  action startWith(g: Game): bool = startFrom(g, g)
  /** file は、手元のセーブファイルの状態。街かキャンプのもの [INV-21] */
  action startFrom(g: Game, file: Game): bool = {
    val h = { eventACount: 0, deadAtCombatStart: Set(), wipeRef: Set(), end: Ongoing, before: g }
    all {
      game' = g, prev' = g, lastAction' = "init", lastResult' = Accepted,
      saved' = toSaveData(file), savedGame' = file, hist' = h, savedHist' = { ...h, before: file },
    }
  }
  pure val PARTIES = Set([1, 2], [1, 3], [2, 3])

  /** 新しいゲームだけから始める。途中の状態に頼らない検査では --init=initNewGame を使う */
  action initNewGame = {
    nondet layout = LAYOUTS.oneOf()
    nondet party = PARTIES.oneOf()
    startWith(regenerate({ ...START, party: party }, layout))
  }
  /** 地下1階で通行条件を達成して街に戻った後の状態からも始める。
   *  短いステップ数で最後のボスまで届かせるため。操作で着ける状態であることは reachProgressedTown で確かめる */
  action init = {
    nondet layout = LAYOUTS.oneOf()
    nondet party = PARTIES.oneOf()
    nondet progressed = Set(true, false).oneOf()
    startWith(regenerate({ ...START, party: party, scenario:
      if (progressed) { ...START.scenario, usedKeyItems: Set("K1"), achieved: Set("C1") } else START.scenario
    }, layout))
  }

  /** 目的を果たした後（達成、ABRIEL、次のシナリオ）を重点的に調べるための初期状態: 地下2階に着いてキャンプ中。
   *  --init=initNearBoss のときだけ使う。新しいゲームから着ける状態とは限らないので、到達性の根拠にはしない */
  action initNearBoss = {
    nondet layout = LAYOUTS.oneOf()
    nondet party = PARTIES.oneOf()
    startWith({ ...regenerate({ ...START, party: party,
      scenario: { ...START.scenario, usedKeyItems: Set("K1"), achieved: Set("C1") } }, layout),
      mode: Camp, position: UP_STAIRS })
  }

  pure val HARMS = Set(NoHarm, Wound, PoisonHarm, SleepHarm, ParalyzeHarm, PetrifyHarm)
  pure val TRAP_HARMS = Set(Wound, PoisonHarm, ParalyzeHarm)
  pure val TACTICS = Set(Strike, CastKatino, CastSocordi, CastMogref, Hide, Backstab, Defend)
  pure val CLASSES = Set(Mage, Priest, Thief)

  action townStep = all {
    inTown,
    {
      nondet c = CHARACTERS.oneOf()
      nondet payer = CHARACTERS.oneOf()
      nondet layout = LAYOUTS.oneOf()
      nondet flag = Set(true, false).oneOf()
      nondet k = CLASSES.oneOf()
      any {
        enterDungeon, enterDungeon, enterDungeon, acceptCommission(layout),
        any {
          addToParty(c), removeFromParty(c), buyItem(c, flag), healAtTemple(c, payer, flag), restAtInn(c),
          changeClass(c, k), abandonCommission, reportCommission,
        },
      }
    },
  }

  // 同じ分岐を並べているところは、選ばれやすさを変えるだけで、できることは変えない
  /** シナリオを進めるために次に向かうマス。move の選ばれやすさを変えるために使う */
  val objective: Cell =
    if (game.position.depth == 1)
      (if (game.scenario.achieved == Set() and game.dungeon.hasKeyItem) layoutOf(game.dungeon.layout).keyItemAt
       else if (game.scenario.status == Active) DOWN_STAIRS else ENTRANCE)
    else if (game.monsters.keys().contains(BOSS)) game.monsters.get(BOSS).position
    else UP_STAIRS

  action exploreStep = all {
    exploring,
    {
      nondet layout = LAYOUTS.oneOf()
      nondet victim = CHARACTERS.filter(c => livingMembers.contains(c)).oneOf()
      nondet trapHarm = TRAP_HARMS.oneOf()
      any {
        { nondet dir = DIRS.filter(d => adjacent(game.position, stepTo(game.position, d))).oneOf()
          nondet pickUp = Set(true, false).oneOf()
          move(dir, pickUp, victim, trapHarm, layout) },
        { nondet dir = DIRS.filter(d => adjacent(game.position, stepTo(game.position, d))
            and dist(stepTo(game.position, d), objective) < dist(game.position, objective)).oneOf()
          nondet pickUp = Set(true, false).oneOf()
          move(dir, pickUp, victim, trapHarm, layout) },
        { nondet dir = DIRS.filter(d => adjacent(game.position, stepTo(game.position, d))
            and dist(stepTo(game.position, d), objective) < dist(game.position, objective)).oneOf()
          nondet pickUp = Set(true, false).oneOf()
          move(dir, pickUp, victim, trapHarm, layout) },
        { nondet m = hereOf(game).filter(m => adjacent(game.position, game.monsters.get(m).position)).oneOf()
          nondet pickUp = Set(true, false).oneOf()
          any { moveIntoMonster(m), passFriendly(m, pickUp, victim, trapHarm, layout) } },
        useStairs(true, layout), useStairs(true, layout), useStairs(true, layout), useStairs(false, layout),
        rest(layout),
        { nondet c = members.oneOf()
          nondet target = hereOf(game).oneOf()
          nondet hit = Set(true, false).oneOf()
          nondet sleep = Set(AllAsleep, SomeAwake).oneOf()
          any { rangedAttack(c, target, hit, layout), castSpellInField(c, target, sleep, layout) } },
        enterCamp, pickUpItem(layout),
      }
    },
  }

  action campStep = all {
    camping,
    {
      nondet c = members.oneOf()
      nondet target = CHARACTERS.filter(x => livingMembers.contains(x)).oneOf()
      nondet layout = LAYOUTS.oneOf()
      nondet trapHarm = TRAP_HARMS.oneOf()
      nondet w = Set(1, 2).oneOf()
      nondet spell = Set(Sopic, Masopic).oneOf()
      any {
        leaveCamp, placeMarker(c, layout), removeWarp(w),
        { nondet cell = game.dungeon.markerPlacedAt.oneOf()
          removeMarker(cell) },
        { nondet destination = destinations(game).oneOf()
          castMalorInCamp(c, destination, target, trapHarm, layout) },
        castLoktofeitInCamp(c, layout),
        castBuffInCamp(c, spell, layout), castHealInCamp(c, target, layout), cancelEffect(spell),
        castAbriel(c, layout), castAbriel(c, layout), castAbriel(c, layout),
      }
    },
  }

  action combatStep = all {
    fighting,
    {
      nondet c = members.oneOf()
      nondet victim = CHARACTERS.filter(x => livingMembers.contains(x)).oneOf()
      nondet harm = HARMS.oneOf()
      nondet trapHarm = TRAP_HARMS.oneOf()
      nondet layout = LAYOUTS.oneOf()
      any {
        { nondet tactic = TACTICS.oneOf()
          nondet target = game.combat.participants.oneOf()
          nondet works = Set(true, false).oneOf()
          nondet summonHits = Set(true, false).oneOf()
          nondet enemyFirst = Set(true, false).oneOf()
          resolveRound(c, tactic, target, works, summonHits, enemyFirst, victim, harm, layout) },
        // 決着のつくラウンドを選ばれやすくする
        { nondet target = game.combat.participants.oneOf()
          resolveRound(c, Strike, target, true, true, false, victim, harm, layout) },
        resolveRound(c, Defend, game.combat.participants.fold(0, maxOf), false, false, false, victim, SleepHarm, layout),
        { nondet dest = fleeCells(game).oneOf()
          flee(dest, victim, trapHarm, layout) },
        { nondet dest = monsterFree(game).filter(x => x.depth == game.position.depth).oneOf()
          castMalorInCombat(c, dest, victim, trapHarm, layout) },
        castLoktofeitInCombat(c, layout),
        fleeFails(victim, harm, layout),
        roundWithoutCommand(victim, harm, layout),
      }
    },
  }

  action turnStep = any {
    monsterTurn, ambushStep,
    { nondet m = besieging(game).filter(x => fitsIn(game, x)).oneOf()
      joinCombat(m) },
    reinforcementWaits,
  }
  action ambushStep = all {
    game.phase == AmbushPhase,
    {
      nondet victim = CHARACTERS.filter(x => livingMembers.contains(x)).oneOf()
      nondet harm = HARMS.oneOf()
      nondet layout = LAYOUTS.oneOf()
      ambushRound(victim, harm, layout)
    },
  }
  // 段階の条件を nondet より先に書く。後に書くと、成り立たない段階で全ての選び方を試して終わらなくなる
  action monsterTurn = all {
    game.phase == MonsterPhase,
    {
      nondet wander1 = DIRS.oneOf()
      nondet wander2 = DIRS.oneOf()
      nondet wander3 = DIRS.oneOf()
      nondet wander4 = DIRS.oneOf()
      nondet sights = MONSTERS.powerset().oneOf()
      nondet wakes = MONSTERS.powerset().oneOf()
      nondet wakers = CHARACTERS.powerset().oneOf()
      nondet swap = Set(true, false).oneOf()
      monstersAct(Map(1 -> wander1, 2 -> wander2, 3 -> wander3, 4 -> wander4), sights, wakes, wakers, swap)
    },
  }

  action warpStep = any {
    registerWarp, declineWarp,
    { nondet evict = game.dungeon.markerPlacedAt.oneOf()
      registerWarpOverMarker(evict) },
    { nondet evictWarp = game.scenario.registeredWarps.oneOf()
      registerWarpOverWarp(evictWarp) },
  }

  action fileStep = any { saveGame, loadGame }

  // めったに来ない状況なので、ほかの拒否と分けて選ばれやすくする
  action rareRejectStep = {
    nondet fieldOp = Set("Move", "UseStairs", "RangedAttack", "CastKatino", "EnterCamp", "StartCombat",
      "PickUp", "PassFriendly").oneOf()
    any {
      rejectWithoutAble(fieldOp),
      { nondet m = hereOf(game).filter(x => game.monsters.get(x).friendly).oneOf()
        rejectPassFriendly(m) },
    }
  }

  action rejectStep = {
    nondet c = members.union(Set(1)).oneOf()
    nondet other = CHARACTERS.oneOf()
    nondet flag = Set(true, false).oneOf()
    nondet dir = DIRS.oneOf()
    nondet w = Set(1, 2).oneOf()
    nondet tactic = TACTICS.oneOf()
    nondet layout = LAYOUTS.oneOf()
    nondet op = Set("EnterDungeon", "Move", "PlaceMarker", "ResolveRound").oneOf()
    any {
      rejectAddToParty(other), rejectBuyItem(c), rejectHealAtTemple(other, c), rejectRestAtInn(c),
      rejectEnterDungeon, rejectAcceptCommission, rejectAbandonCommission(flag), rejectReportCommission,
      rejectMove(dir),
      rejectUseStairs(flag), rejectRangedAttack(c), rejectCastSpell(c), rejectEnterCamp, rejectPickUp,
      rejectPlaceMarker(c), rejectRemoveWarp(w), rejectCastMalor(c), rejectCastLoktofeit(c), rejectCastAbriel(c),
      rejectTactic(c, tactic),
      rejectSaveGame, downloadInterrupted, rejectLoadGame(flag), rejectBusyInput, rejectWrongMode(op),
      rejectNewGame, newGame(layout),
    }
  }

  /** step の一部だけを行う。モンスターに見つからず、罠も踏まずに歩くだけで、reachProgressedTown に着けることを示すために使う
   *  （--init=initNewGame --step=quietStep --observation=reachProgressedTown） */
  action quietStep = any {
    enterDungeon, all { game.scenario.achieved != Set(), useStairs(false, 1) },
    all {
      acting,
      { nondet dir = DIRS.filter(d => adjacent(game.position, stepTo(game.position, d))
          and stepTo(game.position, d) != layoutOf(game.dungeon.layout).trapAt).oneOf()
        move(dir, true, game.party[0], NoHarm, 1) },
    },
    all {
      game.phase == MonsterPhase,
      { nondet wander1 = DIRS.oneOf()
        nondet wander2 = DIRS.oneOf()
        monstersAct(Map(1 -> wander1, 2 -> wander2, 3 -> wander1, 4 -> wander2), Set(), MONSTERS, Set(), false) },
    },
  }

  /** セーブ・読み込みと、どの状態でも起きる拒否に絞る。step だけでは、めったにトレースに現れないため
   *  （task quint:traces:files）。実装との突き合わせに使う */
  action filesStep = {
    nondet flag = Set(true, false).oneOf()
    nondet op = Set("EnterDungeon", "Move", "PlaceMarker", "ResolveRound").oneOf()
    nondet layout = LAYOUTS.oneOf()
    any {
      any { enterDungeon, enterCamp, leaveCamp, rest(layout), turnStep },
      any { enterDungeon, enterCamp, leaveCamp, rest(layout), turnStep },
      any { fileStep, rejectSaveGame, downloadInterrupted, rejectLoadGame(flag), rejectNewGame,
        rejectBusyInput, rejectWrongMode(op) },
    }
  }

  /** ボスを倒して街に戻るまでと、その途中のセーブに絞る。step だけでは、目的を果たす場面がトレースに現れないため
   *  （task quint:traces:goal。--init=initNearBoss と使う） */
  action goalStep = {
    nondet layout = LAYOUTS.oneOf()
    nondet dir = DIRS.oneOf()
    any {
      leaveCamp,
      move(dir, true, game.party[0], NoHarm, layout),
      all { game.scenario.status == Active, moveIntoMonster(BOSS) },
      all { fighting,
        { nondet target = game.combat.participants.oneOf()
          resolveRound(game.party[0], Strike, target, true, false, false, game.party[0], NoHarm, layout) } },
      all { game.scenario.status == GoalMet, any { useStairs(false, layout), enterCamp, saveGame } },
      all { game.scenario.status == Completed, any { saveGame, loadGame, reportCommission } },
      all { game.scenario.status == Reported, any { saveGame, loadGame, rejectReportCommission } },
      turnStep, warpStep,
    }
  }

  /** 目的を果たした後の、報告と次の依頼までを重点的に調べる（--init=initNearBoss --step=reportStep）。goalStep のトレースは変えない */
  action reportStep = {
    nondet layout = LAYOUTS.oneOf()
    nondet c = CHARACTERS.oneOf()
    any {
      all { game.party != [], goalStep },
      all { inTown, any {
        acceptCommission(layout), rejectAcceptCommission, rejectReportCommission, rejectEnterDungeon,
        addToParty(c), removeFromParty(c), changeClass(c, Priest) } },
    }
  }

  /** 戦闘（打撃、増援、逃走、全滅）を重点的に調べるための初期状態: 地下1階で、何組かに追われている。
   *  --init=initSkirmish のときだけ使う。PRIEST のいないパーティにする（退魔の追跡と戦闘は tests/domain/repel.test.ts で確かめる） */
  action initSkirmish = {
    nondet layout = LAYOUTS.oneOf()
    nondet hunters = Set(1, 2, 3).powerset().oneOf()
    nondet hp = Set(1, 2).oneOf()
    nondet start = monsterFree(regenerate(START, layout)).filter(c => c.depth == 1 and c.x > 0).oneOf()
    val g = regenerate({ ...START, party: [1, 3] }, layout)
    startFrom({ ...g, mode: Exploration, position: start,
      roster: g.roster.keys().mapBy(c => { ...g.roster.get(c), hp: hp }),
      monsters: g.monsters.keys().mapBy(m =>
        if (hunters.contains(m)) { ...g.monsters.get(m), mode: Hostile, friendly: false, asleep: false }
        else g.monsters.get(m)) }, g)
  }
  /** 毒や麻痺などの特殊攻撃（Issue #10）は、実装ができるまで選ばない */
  action skirmishStep = {
    nondet layout = LAYOUTS.oneOf()
    any {
      turnStep, warpStep,
      all { exploring, any {
        { nondet m = hereOf(game).oneOf()
          moveIntoMonster(m) },
        rest(layout),
      } },
      all { fighting, {
        nondet c = members.oneOf()
        nondet victim = CHARACTERS.filter(x => livingMembers.contains(x)).oneOf()
        nondet harm = Set(NoHarm, Wound).oneOf()
        nondet target = game.combat.participants.oneOf()
        nondet works = Set(true, false).oneOf()
        nondet enemyFirst = Set(true, false).oneOf()
        any {
          resolveRound(c, Strike, target, works, false, enemyFirst, victim, harm, layout),
          resolveRound(c, Strike, target, true, false, enemyFirst, victim, harm, layout),
          // 1グループの組だけが、実装の KATINO と同じに眠る
          all { game.monsters.get(target).hp == 1, {
            nondet tactic = Set(CastKatino).oneOf()
            resolveRound(c, tactic, target, works, false, enemyFirst, victim, harm, layout) } },
          { nondet dest = fleeCells(game).oneOf()
            flee(dest, victim, NoHarm, layout) },
          fleeFails(victim, harm, layout),
        }
      } },
    }
  }

  /** 呪文で抜けることと、実装と突き合わせたいが step ではトレースに現れにくい操作に絞る（task quint:traces:escape） */
  action escapeStep = {
    nondet c = CHARACTERS.oneOf()
    nondet flag = Set(true, false).oneOf()
    nondet layout = LAYOUTS.oneOf()
    any {
      turnStep, warpStep,
      all { inTown, any {
        enterDungeon, enterDungeon, addToParty(c), removeFromParty(c), buyItem(c, flag), rejectAbandonCommission(flag),
        rejectAcceptCommission, rejectReportCommission, rejectHealAtTemple(c, c), rejectAddToParty(c) } },
      all { exploring, any {
        enterCamp, rejectEnterCamp, rejectPickUp,
        { nondet dir = DIRS.oneOf()
          rejectMove(dir) },
        { nondet m = hereOf(game).filter(m => adjacent(game.position, game.monsters.get(m).position)).oneOf()
          moveIntoMonster(m) },
        rest(layout),
      } },
      all { camping, members.contains(c), any {
        leaveCamp, castLoktofeitInCamp(c, layout), rejectCastLoktofeit(c), placeMarker(c, layout),
        castHealInCamp(c, c, layout),
        { nondet spell = Set(Sopic, Masopic).oneOf()
          castBuffInCamp(c, spell, layout) } } },
      all { fighting, members.contains(c), {
        nondet dest = monsterFree(game).filter(x => x.depth == game.position.depth).oneOf()
        any { castMalorInCombat(c, dest, c, NoHarm, layout), castLoktofeitInCombat(c, layout) }
      } },
    }
  }

  // 正常系を多めに選ばせるため、同じ分岐を2回並べている
  action step = any {
    any { townStep, exploreStep, campStep, combatStep, turnStep, warpStep },
    any { townStep, exploreStep, campStep, combatStep, turnStep, warpStep },
    any { townStep, exploreStep, campStep, combatStep, turnStep, warpStep },
    any { townStep, exploreStep, campStep, combatStep, turnStep, warpStep },
    any { fileStep, rejectStep, rareRejectStep },
  }

  // ===========================================================================
  // 不変条件。ID のない req... は、契約の事後条件を前後の状態で調べるもの
  // ===========================================================================
  val chars: Set[Character] = CHARACTERS.map(c => game.roster.get(c))
  val dungeonModes: Set[GameMode] = Set(Exploration, Camp, Combat)
  /** 読み込みと初期化は、前の状態とつながらないので、前後の比較から外す */
  val continues: bool = not(Set("LoadGame", "NewGame", "init").contains(lastAction))
  val rejected: bool = lastResult != Accepted
  val cameToTown: bool = continues and prev.mode != Town and game.mode == Town
  val common: Set[int] = game.monsters.keys().intersect(prev.monsters.keys())
  /** 直前の操作がラウンドの解決だった */
  val roundDone: bool = and {
    continues, prev.mode == Combat, Set(Input, AmbushPhase).contains(prev.phase),
    lastResult == Accepted or lastAction == "FleeFails",
  }
  pure def isHostile(g: Game, m: int): bool = g.monsters.get(m).mode == Hostile
  pure def sameBelongings(a: Character, b: Character): bool =
    a.xp == b.xp and a.markers == b.markers and a.ammo == b.ammo

  invariant inv02 = and {                                                  // [INV-02]
    game.party.length() <= MAX_PARTY,
    members.size() == game.party.length(),
    members.subseteq(CHARACTERS),
  }
  invariant inv03 = chars.forall(c =>                                      // [INV-03]
    c.hp >= 0 and c.hp <= MAX_HP and ((c.hp == 0) == isDead(c)))
  invariant inv06 = and {                                                  // [INV-06]
    chars.forall(c => c.gold >= 0 and c.mp >= 0 and c.mp <= MAX_MP and c.ammo >= 0 and c.markers >= 0),
    chars.forall(c => itemsOf(c) <= MAX_ITEMS),
    CELLS.forall(c => game.dungeon.itemOnFloor.get(c) >= 0),
  }
  // [INV-11][REQ-26] 街に戻る直前と、作り直した後の比較。進行状態だけは GoalMet → Completed がある
  invariant inv11 = cameToTown implies
    { ...hist.before.scenario, status: game.scenario.status } == game.scenario
  // [REQ-121][REQ-122][REQ-155] 作り直した形状。itemOnFloor は撃って落ちた弾だけを表し、形状と一緒に置く床の品（REQ-258）は扱わない
  invariant req155 = cameToTown implies and {
    game.dungeon.hasKeyItem == (keyItemsOwned(game.scenario) == Set()),
    game.dungeon.hasEventA == (game.scenario.occurredEvents == Set()),
    game.dungeon.markerPlacedAt == Set(),
    CELLS.forall(c => game.dungeon.itemOnFloor.get(c) == 0),
    game.scenario.status != Active implies not(game.monsters.keys().contains(BOSS)),
  }
  invariant inv12 = hist.eventACount <= 1                                  // [INV-12][REQ-104]
  invariant inv14 = (game.position == TOWN_CELL) == (game.mode == Town)    // [INV-14]
  invariant inv15 = and {                                                  // [INV-15][REQ-158][REQ-164]
    monsterCells(game).size() == living(game, game.monsters.keys()).size(),
    monsterCells(game).subseteq(CELLS),
    game.mode != Town implies CELLS.contains(game.position),
    not(monsterCells(game).contains(game.position)),
    // 空きマス = モンスターのいないマス（domain.als の noFullArea と同じ読み方）
    CELLS.forall(c => monsterFree(game).exists(f => areaOf(f) == areaOf(c))),
  }
  invariant inv16 = and {                                                  // [INV-16]
    game.combat.participants.forall(m => isHostile(game, m)),
    (game.mode == Combat) == (game.combat.participants != Set()),
    fighting implies (not(wiped(game)) and living(game, game.combat.participants) != Set()),
  }
  // [INV-17] モンスターの側から戦闘に加わったのは、直前に Hostile だったものだけ
  invariant inv17 = (continues and Set("MonsterTurn", "JoinCombat").contains(lastAction)) implies
    game.combat.participants.exclude(prev.combat.participants).forall(m => isHostile(prev, m))
  // [INV-18] 戦闘に入る・加わる・抜けるときに hp と眠りが変わらない。消えたのは倒されたものだけ
  invariant inv18 = (continues and game.mode != Town
      and Set("StartCombat", "JoinCombat", "Flee", "CastMalor", "CastLoktofeit", "MonsterTurn").contains(lastAction))
    implies and {
      common.forall(m => game.monsters.get(m).hp == prev.monsters.get(m).hp),
      lastAction != "MonsterTurn" implies
        common.forall(m => game.monsters.get(m).asleep == prev.monsters.get(m).asleep),
      prev.monsters.keys().exclude(common).forall(m => prev.monsters.get(m).hp == 0),
    }
  invariant inv19 = roundDone implies and {                                // [INV-19][REQ-84]
    game.turn == prev.turn + 1,
    game.mode == Combat implies game.combat.round == prev.combat.round + 1,
  }
  // [REQ-05][REQ-48][REQ-277] turn は1ずつ進み、進んだら街に戻らない限りモンスターの番になる。
  // キャンプで進むのは、呪文か品を使ったときだけ。移る呪文では進まない
  pure val CAMP_TURNS = Set("PlaceMarker", "CastBuff", "CastHeal", "CastAbriel")
  invariant req05 = continues implies and {
    game.turn == prev.turn or game.turn == prev.turn + 1,
    (game.turn != prev.turn and game.mode != Town) implies game.phase != Input,
    (prev.phase != Input and lastAction != "AmbushRound") implies game.turn == prev.turn,
    prev.mode == Town implies game.turn == prev.turn,
    prev.mode == Camp implies game.turn == prev.turn + (if (CAMP_TURNS.contains(lastAction) and not(rejected)) 1 else 0),
  }
  // [INV-20] 全滅の処理の前後
  invariant inv20 = hist.end == Wiped implies and {
    CHARACTERS.forall(c => sameBelongings(hist.before.roster.get(c), game.roster.get(c))),
    keyItemsOwned(hist.before.scenario) == keyItemsOwned(game.scenario),
  }
  // [REQ-108][REQ-109][REQ-110]
  invariant req108 = hist.end == Wiped implies and {
    game.mode == Town,
    CHARACTERS.forall(c => {
      val b = hist.before.roster.get(c)
      val a = game.roster.get(c)
      if (not(members.contains(c))) a.gold == b.gold and a.status == b.status and a.hp == b.hp
      else and {
        a.gold == b.gold / 2,
        if (hist.wipeRef.contains(c)) a.status == b.status and a.hp == b.hp
        else a.status == Ok and a.hp == 1 and not(a.poisoned),
      }
    }),
  }
  // [INV-21][REQ-112][REQ-113] saved は phase と戦闘の情報を持たないが、それでも同じ状態に戻る
  invariant inv21 = and {
    Set(Town, Camp).contains(saved.mode),
    lastAction == "LoadGame" and not(rejected) implies game == savedGame,
  }
  invariant inv22 = and {                                                  // [INV-22][REQ-96]
    game.mode != Combat implies
      (game.combat.summoned == 0 and game.activeEffects.forall(e => e.duration != CombatOnly)),
    game.mode == Town implies game.activeEffects == Set(),
  }
  // [INV-25][REQ-141] 前の状態から、使えるようになるべき者を数え直して比べる
  invariant inv25 = continues implies CHARACTERS.forall(c => {
    val earns = game.scenario.status == Completed and prev.scenario.status != Completed
      and partySet(prev).contains(c) and prev.roster.get(c).class == Mage
    game.roster.get(c).abrielUnlocked == (prev.roster.get(c).abrielUnlocked or earns)
  })
  invariant inv26 = (continues and game.scenario.id == prev.scenario.id) implies    // [INV-26][REQ-107]
    keyItemsOwned(prev.scenario).subseteq(keyItemsOwned(game.scenario))
  invariant inv27 = and {                                                  // [INV-27]
    slotsUsed(game) <= MAX_WARPS,
    game.mode == Town implies game.dungeon.markerPlacedAt == Set(),
  }
  invariant inv28 = game.monsters.keys().forall(m =>                       // [INV-28]
    game.monsters.get(m).friendly implies not(isHostile(game, m)))
  invariant inv29 = groupCount(game, game.combat.participants) <= MAX_ENEMY_GROUPS  // [INV-29][REQ-90]
  invariant inv30 = and {                                                  // [INV-30]
    game.combat.hiddenCharacters.forall(c => game.roster.get(c).class == Thief and not(isDown(game.roster.get(c)))),
    game.combat.hiddenCharacters != Set() implies game.mode == Combat,
  }

  // [REQ-06] 拒否されたら何も変わらない。FleeFails はラウンドが進む。増援の待機は処理の段階だけが進む
  invariant req06 = (rejected and lastAction != "FleeFails") implies
    { ...game, phase: prev.phase } == prev and (lastAction != "JoinCombat" implies game.phase == prev.phase)
  // [REQ-73][REQ-89] 戦闘の外に、死んだモンスターパーティは残らない
  invariant req73 = game.mode != Combat implies game.monsters.keys().forall(m => game.monsters.get(m).hp > 0)
  // [REQ-80][REQ-130]
  invariant req80 = and {
    game.mode == Combat implies not(hasEffect(game, Masopic)),
    // 同じ MonsterTurn の途中で戦闘が始まれば MASOPIC は消えるので、後に動く者は視認できる
    (lastAction == "MonsterTurn" and hasEffect(prev, Masopic) and hasEffect(game, Masopic)) implies
      common.forall(m => (isHostile(game, m) and not(isHostile(prev, m))) implies m == BOSS),
  }
  // [REQ-87] 逃げた先は、参加していた敵と隣り合わない
  // [REQ-87][REQ-214] 逃走か呪文で抜けたら、参加していた敵は次の MonsterTurn で動かない
  invariant req87 = and {
    (lastAction == "MonsterTurn" and prev.phase == MonsterPhase) implies common.forall(m =>
      prev.monsters.get(m).dazed implies and {
        game.monsters.get(m).position == prev.monsters.get(m).position,
        not(game.monsters.get(m).dazed), not(game.combat.participants.contains(m)) }),
    (lastAction == "Flee" and game.mode == Exploration) implies prev.combat.participants.intersect(game.monsters.keys())
      .forall(m => not(adjacent(game.position, game.monsters.get(m).position))),
    (Set("Flee", "CastMalor", "CastLoktofeit").contains(lastAction) and prev.mode == Combat and game.mode == Exploration)
      implies prev.combat.participants.intersect(game.monsters.keys()).forall(m => game.monsters.get(m).dazed),
  }
  // [REQ-93][REQ-101] MP は、呪文なら合計で 1 減り、宿屋なら増え、ほかでは変わらない
  pure def mpTotal(g: Game): int = CHARACTERS.fold(0, (n, c) => n + g.roster.get(c).mp)
  invariant req93 = continues implies (
    if (rejected) mpTotal(game) == mpTotal(prev)
    else if (Set("CastKatino", "CastMalor", "CastLoktofeit", "CastBuff", "CastHeal", "CastAbriel").contains(lastAction))
      mpTotal(game) == mpTotal(prev) - 1
    else if (lastAction == "ResolveRound") Set(0, 1).contains(mpTotal(prev) - mpTotal(game))
    else if (lastAction == "RestAtInn") mpTotal(game) >= mpTotal(prev)
    else mpTotal(game) == mpTotal(prev))
  // [REQ-63][REQ-69][REQ-70] 弾は、買うと 1 増え、命中で 1 減り、外れなら床に移る。作り直しで床の分が消える
  pure def ammoHeld(g: Game): int = CHARACTERS.fold(0, (n, c) => n + g.roster.get(c).ammo)
  pure def ammoTotal(g: Game): int = CELLS.fold(ammoHeld(g), (n, c) => n + g.dungeon.itemOnFloor.get(c))
  invariant req69 = (continues and not(cameToTown) and lastAction != "AcceptCommission") implies
    ammoTotal(game) == ammoTotal(prev)
      + (if (rejected) 0 else if (lastAction == "BuyAmmo") 1 else if (lastAction == "RangedHit") -1 else 0)
  // [REQ-98] LOKTOFEIT では何も失わない
  invariant req98 = (lastAction == "CastLoktofeit" and not(rejected) and hist.end != Wiped) implies
    CHARACTERS.forall(c => {
      val a = game.roster.get(c)
      val b = prev.roster.get(c)
      a.gold >= b.gold and a.xp >= b.xp and a.markers == b.markers and a.ammo == b.ammo   // イベントA のお金と、倒した敵の経験値は増えうる
    }) and keyItemsOwned(prev.scenario) == keyItemsOwned(game.scenario)
  // [REQ-125] 今いる階の外に、追跡しているモンスターはいない
  invariant req125 = game.mode != Town implies
    game.monsters.keys().exclude(hereOf(game)).forall(m => not(isHostile(game, m)))
  // [REQ-126] 起きている Hostile から見られていたら、キャンプに入れない。入った後に見つかることはある
  invariant req126 = (lastAction == "EnterCamp" and not(rejected)) implies campReason(prev) == Pass
  // [REQ-278] 味方が行動できないラウンドは、キャンプを襲われたときだけ。必ず1ラウンド進み、入力より先に行う
  invariant req278 = and {
    (lastAction == "MonsterTurn" and prev.mode == Camp) implies (game.mode == Combat) == (game.phase == AmbushPhase),
    game.phase == AmbushPhase implies and {
      game.mode == Combat, game.combat.round == 0, living(game, game.combat.participants) != Set(),
      continues and not(rejected) implies (lastAction == "MonsterTurn" and prev.mode == Camp),
    },
  }
  // [REQ-279] 襲われて乱れた並びは、同じ者を1度ずつ含み、戦闘を抜ければ、どの抜け方でも元に戻る
  pure def listSet(l: List[int]): Set[int] = l.indices().map(i => l[i])
  invariant req279 = and {
    game.combat.formation != [] implies and {
      game.mode == Combat, game.party.length() == game.combat.formation.length(),
      listSet(game.party) == listSet(game.combat.formation),
    },
    (continues and prev.mode == Combat and game.mode == Combat) implies game.combat.formation == prev.combat.formation,
    (continues and game.mode != Combat and prev.combat.formation != []) implies game.party == prev.combat.formation,
    (continues and game.party != prev.party) implies or {
      Set("AddToParty", "RemoveFromParty").contains(lastAction),
      game.phase == AmbushPhase and game.combat.formation == prev.party,
      game.mode != Combat and prev.combat.formation != [],
    },
  }
  // [REQ-129] 全員が眠ったモンスターパーティは、目覚めたターンに追跡を始めない
  invariant req129 = and {
    lastAction == "MonsterTurn" implies
      common.forall(m => prev.monsters.get(m).mode == IdleAsleep implies not(isHostile(game, m))),
    game.monsters.keys().forall(m => game.monsters.get(m).mode == IdleAsleep implies game.monsters.get(m).asleep),
  }
  // [REQ-143] 目的を果たして街に戻ると達成になる。街に GoalMet のままいることはない
  invariant req143 = and {
    game.mode == Town implies game.scenario.status != GoalMet,
    cameToTown implies (hist.before.scenario.status == GoalMet) == (game.scenario.status == Completed),
  }
  // [INV-34][REQ-106] 報告待ちは、報告でだけ終わる。報告できるのは、報告待ちのときだけ
  invariant inv34 = continues implies and {
    (prev.scenario.status == Completed and game.scenario.status != Completed) implies
      (lastAction == "ReportCommission" and game.scenario == { ...prev.scenario, status: Reported }),
    (prev.scenario.status != Reported and game.scenario.status == Reported) implies prev.scenario.status == Completed,
    (lastAction == "ReportCommission" and not(rejected)) implies
      (game.roster == prev.roster and game.party == prev.party and game.dungeon == prev.dungeon),
  }
  // [REQ-106][REQ-145] 新しく受けた依頼
  invariant req145 = (lastAction == "AcceptCommission" and not(rejected)) implies and {
    keyItemsOwned(game.scenario) == Set(), game.scenario.registeredWarps == Set(),
    game.scenario.occurredEvents == Set(), game.scenario.achieved == Set(),
    game.roster == prev.roster, game.party == prev.party,
  }
  // [REQ-149] 退魔: MonsterTurn でアンデッドが近づかず、戦闘も始めない
  invariant req149 = (lastAction == "MonsterTurn" and hereOf(prev).contains(UNDEAD) and isRepelled(prev, UNDEAD))
    implies and {
      dist(game.monsters.get(UNDEAD).position, game.position) >= dist(prev.monsters.get(UNDEAD).position, prev.position),
      game.combat.participants.contains(UNDEAD) implies prev.combat.participants.contains(UNDEAD),
    }
  // [REQ-159] 戦闘を抜けたら、生き残った友好的だった相手だけが友好的に戻る。ほかは変わらない
  invariant req159 = (continues and prev.mode == Combat and game.mode == Exploration) implies
    game.monsters.keys().forall(m => and {
      prev.combat.wasFriendly.contains(m) implies
        (game.monsters.get(m).friendly and not(isHostile(game, m))),
      not(prev.combat.wasFriendly.contains(m)) implies
        game.monsters.get(m).friendly == prev.monsters.get(m).friendly,
    })

  // [REQ-96] 街に、眠っている者と毒の者はいない（死亡者も含む）
  invariant req96 = game.mode == Town implies chars.forall(c => c.status != Asleep and not(c.poisoned))
  // [REQ-170][REQ-89][INV-20] 戦闘を抜けると、直前に倒してあった組の数だけ経験値が入る。戦闘中の全滅では入らない
  invariant req170 = and {
    (continues and prev.mode == Combat and Set(Fled, SpellExit).contains(hist.end)) implies {
      val slain = prev.combat.participants.filter(m => prev.monsters.get(m).hp == 0)
      and {
        CHARACTERS.forall(c => game.roster.get(c).xp == prev.roster.get(c).xp
          + (if (partySet(prev).contains(c) and not(isDown(prev.roster.get(c)))) slain.size() else 0)),
        game.mode != Town implies slain.intersect(game.monsters.keys()) == Set(),
      }
    },
    (hist.end == Wiped and hist.before.mode == Combat) implies
      CHARACTERS.forall(c => game.roster.get(c).xp == prev.roster.get(c).xp),
  }
  // [REQ-171][REQ-129] 戦闘の外では、全員が眠っていることと IdleAsleep が同じ
  invariant req171 = game.mode != Combat implies game.monsters.keys().forall(m =>
    game.monsters.get(m).asleep == (game.monsters.get(m).mode == IdleAsleep))
  // [REQ-167] 必要なものを持って条件つきの階段にいれば、必ず達成済み。新しく達成するのは、そこに着いたときだけ
  invariant req167 = and {
    (game.mode != Town and game.position == DOWN_STAIRS and keyItemsOwned(game.scenario) != Set()) implies
      game.scenario.achieved.contains("C1"),
    game.scenario.achieved != Set() implies game.scenario.usedKeyItems.contains("K1"),
    (continues and prev.scenario.achieved == Set() and game.scenario.achieved != Set()) implies
      (keyItemsOwned(hist.before.scenario).contains("K1") and hist.before.position == DOWN_STAIRS),
  }
  // [REQ-172] 目覚めるのは今いる階の者だけ。MonsterTurn で新たに眠る者はなく、目覚めた Idle は IdleWandering になる
  invariant req172 = lastAction == "MonsterTurn" implies and {
    common.forall(m => {
      val a = game.monsters.get(m)
      val b = prev.monsters.get(m)
      and {
        a.asleep implies b.asleep,
        (b.asleep and not(a.asleep)) implies and {
          hereOf(prev).contains(m), a.position == b.position,
          a.mode == (if (b.mode == IdleAsleep and not(game.combat.participants.contains(m))) IdleWandering else Hostile),
        },
      }
    }),
    CHARACTERS.forall(c => {
      val a = game.roster.get(c)
      val b = prev.roster.get(c)
      a == b or (b.status == Asleep and a == { ...b, status: Ok })
    }),
  }
  // [REQ-166] 入ったときは何も起きない。ほかの着き方では、イベントA のマスに未発生のまま着くことはない
  val arrived: bool = continues and not(rejected) and lastAction != "EnterDungeon"
    and game.mode != Town and prev.mode != Town and game.position != prev.position
  invariant req166 = and {
    (lastAction == "EnterDungeon" and not(rejected)) implies
      game == { ...prev, mode: Exploration, position: game.position },
    arrived implies not(game.dungeon.hasEventA and layoutOf(game.dungeon.layout).eventAt == game.position),
  }
  // [REQ-173][REQ-37] 歩くか入れ替えるか `,` のときだけ拾う。拾えば、キーアイテムは残らない
  pure val PICKS = Set("Move", "PassFriendly", "PickUp")
  invariant req173 = (continues and not(rejected) and not(cameToTown) and lastAction != "AcceptCommission") implies and {
    not(PICKS.contains(lastAction)) implies and {
      keyItemsOwned(game.scenario) == keyItemsOwned(prev.scenario),
      CELLS.forall(c => game.dungeon.itemOnFloor.get(c) >= prev.dungeon.itemOnFloor.get(c)),
    },
    PICKS.contains(lastAction) implies
      not(game.dungeon.hasKeyItem and layoutOf(game.dungeon.layout).keyItemAt == game.position),
  }
  // [REQ-168] 行動可能な者がいなければ、移動画面で受け付けるのは休憩だけ
  invariant req168 = (continues and not(rejected) and prev.phase == Input and prev.mode == Exploration
    and ableIn(prev) == Set()) implies lastAction == "Rest"
  // [REQ-85][REQ-149] 退魔で近づけない相手は、増援に加わらない
  invariant req85 = lastAction == "JoinCombat" implies
    game.combat.participants.exclude(prev.combat.participants).forall(m => not(isRepelled(prev, m)))
  // [REQ-165]
  invariant req165 = (lastAction == "NewGame" and not(rejected)) implies and {
    game.mode == Town, game.turn == 0, game.party.length() == 0, enterReason(game) != Pass, acceptReason(game) == Pass,
  }

  // ===========================================================================
  // 到達してほしい状態
  // ===========================================================================
  val ok: bool = lastResult == Accepted

  // 戦闘
  observation reachCombatByParty = lastAction == "StartCombat"                                  // [REQ-82]
  observation reachCombatByMonster = lastAction == "MonsterTurn" and prev.mode == Exploration and game.mode == Combat
  observation reachRaid = game.phase == AmbushPhase                                             // [REQ-278]
  observation reachRaidSwapped = game.phase == AmbushPhase and game.party != game.combat.formation  // [REQ-279]
  observation reachRaidOver = prev.combat.formation != [] and prev.party != prev.combat.formation   // [REQ-279]
    and game.mode == Exploration
  observation reachRaidWipe = lastAction == "AmbushRound" and hist.end == Wiped                 // [REQ-109]
  observation reachRaidJoined = lastAction == "JoinCombat" and ok and game.combat.formation != []  // [REQ-85]
  observation reachPoisonWipeInCamp = hist.end == Wiped and prev.mode == Camp and CAMP_TURNS.contains(lastAction)  // [REQ-277]
  observation reachJoin = lastAction == "JoinCombat" and ok                                     // [REQ-85]
  observation reachJoinWaits = lastResult == Rejected(EnemyGroupsFull)                        // [REQ-90]
  observation reachFlee = hist.end == Fled                                                    // [REQ-87]
  observation reachFleeNoCell = lastResult == Rejected(NoFleeCell) and fleeCells(prev) == Set()  // [REQ-88]
  observation reachVictory = hist.end == Victory                                              // [REQ-89]
  observation reachVictoryNearEnemy = hist.end == Victory and besieging(game) != Set()   // 判定は増援より先
  observation reachWipeInCombat = hist.end == Wiped and hist.before.mode == Combat            // [REQ-108]
  observation reachWipeInField = hist.end == Wiped and hist.before.mode != Combat             // [REQ-110]
  observation reachWipeKeepsDead = hist.end == Wiped and members.exists(c => hist.wipeRef.contains(c))  // [REQ-109]
  observation reachMutualKill = and {                              // 相打ち
    hist.end == Wiped, hist.before.mode == Combat,
    living(hist.before, hist.before.combat.participants) == Set(),
  }
  observation reachFriendlyFight = game.combat.wasFriendly != Set()                           // [REQ-131]
  observation reachFriendlyReturns = prev.combat.wasFriendly.exists(m =>                      // [REQ-159]
    game.mode == Exploration and game.monsters.keys().contains(m) and game.monsters.get(m).friendly)
  observation reachPassFriendly = lastAction == "PassFriendly"                                  // [REQ-131]
  observation reachMalorFromCombat = lastAction == "CastMalor" and prev.mode == Combat          // [REQ-138]
  observation reachLoktofeitFromCombat = lastAction == "CastLoktofeit" and prev.mode == Combat  // [REQ-98]
  observation reachBackstab = roundDone and prev.combat.hiddenCharacters != Set()             // [REQ-134]
    and game.mode == Combat and game.combat.hiddenCharacters == Set()
  observation reachSummoned = game.combat.summoned > 0                                        // [REQ-100]

  // モンスターのモード
  observation reachSighted = lastAction == "MonsterTurn" and common.exists(m =>                 // [REQ-75]
    prev.monsters.get(m).mode == IdleWandering and isHostile(game, m))
  observation reachLostSight = lastAction == "MonsterTurn" and common.exists(m =>               // [REQ-78]
    isHostile(prev, m) and game.monsters.get(m).mode == IdleWandering)
  observation reachPutToSleep = lastAction == "CastKatino" and ok and prev.mode == Exploration  // [REQ-129]
    and common.exists(m => isHostile(prev, m) and game.monsters.get(m).mode == IdleAsleep)
  observation reachRangedProvokes = lastAction == "RangedHit" and common.exists(m =>            // [REQ-76]
    prev.monsters.get(m).friendly and isHostile(game, m))
  observation reachRepelled = lastAction == "MonsterTurn" and prev.mode == Exploration          // [REQ-149]
    and prev.monsters.keys().contains(UNDEAD) and isHostile(prev, UNDEAD) and isRepelled(prev, UNDEAD)
    and adjacent(prev.monsters.get(UNDEAD).position, prev.position)
  observation reachFloorChangeStopsChase = lastAction == "UseStairs" and ok and game.mode != Town  // [REQ-125]
    and prev.monsters.keys().exists(m => isHostile(prev, m))
  observation reachOccupiedLanding = lastAction == "EnterDungeon" and ok and game.position != ENTRANCE  // [REQ-158]

  // シナリオ、ワープ先、セーブ
  observation reachProgressedTown = and {                          // init の途中の状態に、操作で着ける
    cameToTown, game.scenario == { ...START.scenario, usedKeyItems: Set("K1"), achieved: Set("C1") },
    game.roster == START.roster,
  }
  observation reachGoalMet = game.scenario.status == GoalMet
  observation reachCompleted = game.scenario.status == Completed                              // [REQ-143]
  observation reachNextScenario = lastAction == "AcceptCommission" and ok and prev.scenario.status == Reported  // [REQ-106]
  observation reachReportWithNobody = lastResult == Rejected(NobodyInParty)                     // [REQ-290]
  observation reachEnterBeforeReport = lastResult == Rejected(NotReported)                      // [REQ-17]
  observation reachNextAfterAbandon = lastAction == "AcceptCommission" and ok and prev.scenario.status == Abandoned
  observation reachAbriel = lastAction == "CastAbriel" and ok                                   // [REQ-141]
  observation reachAbrielAfterClassChange = chars.exists(c => c.abrielUnlocked and c.class != Mage)  // [INV-25]
  observation reachWarpEvict = lastAction == "RegisterWarpEvict"                                // [REQ-161]
  observation reachWarpDeclined = lastAction == "DeclineWarp"                                   // [REQ-161]
  observation reachMarkerRejectedFull = lastResult == Rejected(WarpSlotsFull)                 // [REQ-137]
  observation reachWarpKept = cameToTown and game.scenario.registeredWarps != Set()           // [INV-11]
    and game.dungeon.layout != hist.before.dungeon.layout
  observation reachMalorToWarp = lastAction == "CastMalor" and ok and prev.mode == Camp         // [REQ-97]
    and prev.dungeon.markerPlacedAt == Set()
  observation reachLoadRestores = lastAction == "LoadGame" and ok and game != prev and saved.turn > 0  // [REQ-112]
  observation reachLoadFromCampSave = lastAction == "LoadGame" and ok and saved.mode == Camp and game != prev

  // 2回目の検証で加えた規則
  observation reachSleepCured = cameToTown and hist.end != Wiped and partySet(hist.before).exists(c =>   // [REQ-96]
    hist.before.roster.get(c).status == Asleep)
  observation reachPoisonCured = cameToTown and hist.end != Wiped and partySet(hist.before).exists(c =>  // [REQ-96]
    hist.before.roster.get(c).poisoned)
  observation reachXpOnEscape = continues and prev.mode == Combat and Set(Fled, SpellExit).contains(hist.end)  // [REQ-170]
    and CHARACTERS.exists(c => game.roster.get(c).xp > prev.roster.get(c).xp)
  observation reachWipeAfterKill = hist.end == Wiped and hist.before.mode == Combat           // [REQ-170][INV-20]
    and prev.combat.participants.exists(m => prev.monsters.get(m).hp == 0)
  observation reachConditionMet = continues and prev.scenario.achieved == Set() and game.scenario.achieved != Set()  // [REQ-167]
  observation reachRejectedWithoutAble = lastResult == Rejected(NoAbleMember) and prev.mode == Exploration  // [REQ-168]
  observation reachRestWithoutAble = lastAction == "Rest" and ableIn(prev) == Set()           // [REQ-168]
  observation reachSpellExitNextToFoe = and {                               // [REQ-214]
    Set("CastMalor", "CastLoktofeit").contains(lastAction), continues, prev.mode == Combat, game.mode == Exploration,
    prev.combat.participants.intersect(game.monsters.keys())
      .exists(m => adjacent(game.position, game.monsters.get(m).position)),
  }
  observation reachEscapeSleeper = continues and prev.mode == Combat and game.mode == Exploration   // [REQ-171]
    and prev.combat.participants.exists(m => common.contains(m) and game.monsters.get(m).mode == IdleAsleep)
  observation reachFriendlySleeper = game.mode == Exploration and prev.combat.wasFriendly.exists(m =>  // [REQ-171]
    common.contains(m) and game.monsters.get(m).mode == IdleAsleep and game.monsters.get(m).friendly)
  observation reachRepelledNotJoining = fighting and game.monsters.keys().contains(UNDEAD)    // [REQ-149]
    and not(game.combat.participants.contains(UNDEAD)) and isHostile(game, UNDEAD) and isRepelled(game, UNDEAD)
    and adjacent(game.monsters.get(UNDEAD).position, game.position)
  observation reachHiddenRevealed = roundDone and game.mode == Combat and prev.combat.hiddenCharacters.exists(c =>  // [REQ-160]
    isDown(game.roster.get(c)))
  observation reachPassRejected = lastAction == "PassFriendly" and rejected                   // [REQ-131]
  observation reachBossMutualKill = hist.end == Wiped and hist.before.mode == Combat          // [REQ-143]
    and game.scenario.status == Completed
  observation reachNewGameStarts = lastAction == "AcceptCommission" and not(rejected) and prev.scenario.status == NoScenario  // [REQ-165]

  // 3回目の検証で加えた規則
  /** 直前の MonsterTurn で目覚めた参加中の敵 */
  val wokenFoes: Set[int] = if (lastAction != "MonsterTurn") Set() else
    prev.combat.participants.filter(m => prev.monsters.get(m).asleep and not(game.monsters.get(m).asleep))
  val recovered: bool = lastAction == "MonsterTurn" and ableIn(prev) == Set() and ableIn(game) != Set()
  observation reachRecoverInField = recovered and prev.mode == Exploration                      // [REQ-172][REQ-168]
  observation reachRecoverInCombat = recovered and prev.mode == Combat                          // [REQ-172][REQ-83]
  observation reachFoeWakesInCombat = wokenFoes != Set()                                        // [REQ-172]
  observation reachBothAsleepRecover = lastAction == "MonsterTurn" and prev.mode == Combat      // [REQ-172] 双方が眠った戦闘
    and ableIn(prev) == Set()
    and living(prev, prev.combat.participants).forall(m => prev.monsters.get(m).asleep)
    and (recovered or wokenFoes != Set())
  observation reachConditionMetByPickUp = lastAction == "PickUp" and ok                         // [REQ-167]
    and prev.scenario.achieved == Set() and game.scenario.achieved != Set()
  observation reachPickUpRejected = lastAction == "PickUp" and rejected and not(lastResult == Rejected(NoAbleMember))  // [REQ-41]
  observation reachKeyLeftOnArrival = arrived and game.dungeon.hasKeyItem                       // [REQ-173]
    and Set("UseStairs", "Flee", "CastMalor", "CastLoktofeit").contains(lastAction)
    and layoutOf(game.dungeon.layout).keyItemAt == game.position
  observation reachItemLeftOnArrival = arrived and not(PICKS.contains(lastAction))              // [REQ-173]
    and game.dungeon.itemOnFloor.get(game.position) > 0
  observation reachPassPicksUp = lastAction == "PassFriendly" and ok and and {                  // [REQ-173]
    game.mode != Town, prev.dungeon.itemOnFloor.get(game.position) > game.dungeon.itemOnFloor.get(game.position) }
  observation reachEnterOntoEvent = lastAction == "EnterDungeon" and ok and game.dungeon.hasEventA   // [REQ-166]
    and layoutOf(game.dungeon.layout).eventAt == game.position
  observation reachEnterOntoKeyItem = lastAction == "EnterDungeon" and ok and game.dungeon.hasKeyItem  // [REQ-173]
    and layoutOf(game.dungeon.layout).keyItemAt == game.position
  observation reachDeadPoisonCured = cameToTown and partySet(prev).exists(c =>                  // [REQ-96][REQ-109]
    isDead(prev.roster.get(c)) and prev.roster.get(c).poisoned and isDead(game.roster.get(c)))
  observation reachLoadWithoutAble = lastAction == "LoadGame" and ok and prev.mode == Exploration   // [REQ-168]
    and ableIn(prev) == Set()
}
