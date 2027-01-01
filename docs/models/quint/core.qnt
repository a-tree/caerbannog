// spec.qnt のうち、モード・戦闘・全滅・シナリオの進行だけを抜き出した小さなモデル。
//
// spec.qnt は地図・呪文・持ち物まで持つため、Apalache（task quint:verify）ではメモリーが足りず検査できない。
// ここでは地図を「パーティとの近さ」の3段階に縮め、決められたステップ数の全ての動作を調べる。
//   task quint:verify（既定の対象がこのファイル）
// 規則と【仮定】は spec.qnt と同じ。違う点だけをコメントに書く
module core {
  import types.* from "./types"

  pure val MEMBERS = Set(1, 2)                // パーティは2人で固定
  pure val PRIEST = 1                         // 行動可能なら退魔が効く [REQ-149]
  pure val MONSTERS = Set(1, 2, 3)            // どれも1グループ。2 がアンデッドで、友好的なことがある。3 がボス
  pure val UNDEAD = 2
  pure val BOSS = 3
  pure val MAX_ENEMY_GROUPS = 2               // (4)
  pure val LOST_SIGHT_LIMIT = 2               // (20)
  pure val MAX_WARPS = 2                      // (8)

  // 地図の代わり。Adjacent: 隣 / InView: 離れているが見える / Away: 見えない
  type Range = Adjacent | InView | Away
  type Enemy = { range: Range, mode: MonsterMode, alive: bool, asleep: bool, lostSightTurns: int }
  type Member = { status: LifeStatus, gold: int }

  var mode: GameMode
  var phase: Phase
  var elapsed: int                            // 直前の操作で進んだ turn の数。累計は検査に使わないので持たない
  var status: ScenarioStatus
  var roster: int -> Member
  var enemies: int -> Enemy
  var participants: Set[int]
  var friendly: bool                          // 友好的になりうる UNDEAD が、いま友好的か
  var wasFriendly: bool                       // 戦っている UNDEAD が、友好的だったか
  var deadAtStart: Set[int]
  var combatEffect: bool                      // CombatOnly の効果か召喚がある
  var markers: int                            // 設置済みの目印の数
  var warps: int                              // 登録済みのワープ先の数
  // 検証用: 直前の値
  var lastAction: str
  var wasRound: bool                          // 直前の操作がラウンドだった
  var prevEnemies: int -> Enemy
  var prevParticipants: Set[int]
  var prevWasFriendly: bool
  var prevRoster: int -> Member               // 全滅のときは、処理の直前の値
  var gained: int -> int                      // 直前の操作で得た経験値。累計は持たない
  var realDead: Set[int]                      // 戦闘の開始時（戦闘以外ではターンの開始時）の死亡者

  pure def down(m: Member): bool = m.status != Ok and m.status != Asleep
  pure def dead(m: Member): bool = m.status == Dead
  pure def deadIn(r: int -> Member): Set[int] = MEMBERS.filter(c => dead(r.get(c)))
  pure def allDown(r: int -> Member): bool = MEMBERS.forall(c => down(r.get(c)))
  pure def hurt(m: Member, s: LifeStatus): Member =
    if (dead(m) or (down(m) and s == Asleep)) m else { ...m, status: s }
  val ready: bool = phase == Input
  val able: bool = MEMBERS.exists(c => roster.get(c).status == Ok)
  pure def repelledBy(r: int -> Member): bool = r.get(PRIEST).status == Ok
  val repels: bool = repelledBy(roster)
  /** 街に戻ると眠りが治る [REQ-96] */
  pure def cured(r: int -> Member): int -> Member =
    MEMBERS.mapBy(c => if (r.get(c).status == Asleep) { ...r.get(c), status: Ok } else r.get(c))
  val livingEnemies: Set[int] = participants.filter(m => enemies.get(m).alive)

  action note(name: str, round: bool, before: int -> Member): bool = earn(name, round, before, 0)
  /** 倒した敵 n 組の経験値を、戦闘不能でない者に与える [REQ-89][REQ-170] */
  action earn(name: str, round: bool, before: int -> Member, n: int): bool = all {
    gained' = MEMBERS.mapBy(c => if (down(before.get(c))) 0 else n),
    lastAction' = name, wasRound' = round, prevEnemies' = enemies,
    prevParticipants' = participants,
    prevWasFriendly' = wasFriendly, prevRoster' = before,
  }
  action keepCombat: bool = all {
    participants' = participants, wasFriendly' = wasFriendly, deadAtStart' = deadAtStart,
    combatEffect' = combatEffect,
  }
  action clearCombat: bool = all {                                         // LeaveCombat [REQ-160]
    participants' = Set(), wasFriendly' = false, deadAtStart' = Set(), combatEffect' = false,
  }
  action keepWarps: bool = all { markers' = markers, warps' = warps }

  // 街に戻って形状を作り直す [REQ-26][REQ-143]
  action toTown(goalMet: bool): bool = all {
    mode' = Town, phase' = Input, clearCombat, markers' = 0, warps' = warps,
    status' = if (goalMet or status == GoalMet) Completed else status,
    enemies' = SPAWN, friendly' = false,       // 中身は入るときに決める
  }
  // 全滅 [REQ-108][REQ-109]
  action wipe(r: int -> Member, deadBefore: Set[int], goalMet: bool): bool = all {
    toTown(goalMet),
    roster' = MEMBERS.mapBy(c => {
      status: if (deadBefore.contains(c)) r.get(c).status else Ok, gold: r.get(c).gold / 2 }),
  }

  pure val SPAWN: int -> Enemy = MONSTERS.mapBy(m => {
    range: Away, mode: if (m == 1) IdleAsleep else IdleWandering, alive: true, asleep: m == 1, lostSightTurns: 0 })

  action init = {
    nondet gold = Set(0, 1, 5).oneOf()
    all {
      mode' = Town, phase' = Input, elapsed' = 0, status' = Active,
      roster' = MEMBERS.mapBy(c => { status: Ok, gold: gold }), enemies' = SPAWN, friendly' = false,
      participants' = Set(), wasFriendly' = false, deadAtStart' = Set(), combatEffect' = false,
      markers' = 0, warps' = 0,
      lastAction' = "init", wasRound' = false, prevEnemies' = SPAWN, prevParticipants' = Set(),
      prevWasFriendly' = false, prevRoster' = MEMBERS.mapBy(c => { status: Ok, gold: gold }),
      realDead' = Set(), gained' = MEMBERS.mapBy(c => 0),
    }
  }

  // --- 街 -------------------------------------------------------------------
  // 形状を作り直したときの友好的な相手は、次に入るまで影響しないので、入るときに選ぶ [REQ-121]
  action enterDungeon(isFriendly: bool): bool = all {                                        // [REQ-16][REQ-17]
    ready, mode == Town, status == Active, MEMBERS.exists(c => roster.get(c).status == Ok),
    mode' = Exploration, phase' = phase, elapsed' = 0, status' = status, roster' = roster,
    enemies' = SPAWN, friendly' = isFriendly, keepCombat, keepWarps, note("EnterDungeon", false, roster), realDead' = realDead,
  }
  action acceptCommission: bool = all {                    // [REQ-106][REQ-145][REQ-286]
    ready, mode == Town, not(Set(Active, GoalMet, Completed).contains(status)),
    mode' = mode, phase' = phase, elapsed' = 0, status' = Active, roster' = roster,
    enemies' = enemies, friendly' = friendly, keepCombat, markers' = 0, warps' = 0,
    note("AcceptCommission", false, roster), realDead' = realDead,
  }
  action abandonCommission: bool = all {                                     // [REQ-144]
    ready, mode == Town, status == Active,
    mode' = mode, phase' = phase, elapsed' = 0, status' = Abandoned, roster' = roster,
    enemies' = enemies, friendly' = friendly, keepCombat, keepWarps, note("AbandonCommission", false, roster), realDead' = realDead,
  }

  /** 報酬は guild.qnt で扱う。ここでは状態だけを変える */
  action reportCommission: bool = all {                                    // [REQ-106][REQ-288]
    ready, mode == Town, status == Completed,
    mode' = mode, phase' = phase, elapsed' = 0, status' = Reported, roster' = roster,
    enemies' = enemies, friendly' = friendly, keepCombat, keepWarps, note("ReportCommission", false, roster), realDead' = realDead,
  }

  // --- 移動とキャンプ -------------------------------------------------------
  // 1マス動く。罠で harmed が harm を受けることがあり、全員との近さが変わる
  action explore(ranges: int -> Range, harmed: Set[int], harm: LifeStatus): bool = {
    val r = MEMBERS.mapBy(c => if (harmed.contains(c)) hurt(roster.get(c), harm) else roster.get(c))
    all {
      ready, mode == Exploration, able, elapsed' = 1,
      note(if (allDown(r)) "PartyWipe" else "Move", false, r), realDead' = deadIn(roster),
      if (allDown(r)) wipe(r, deadIn(roster), false)
      else all {
        roster' = r, mode' = mode, phase' = MonsterPhase, status' = status, keepCombat, keepWarps,
        enemies' = MONSTERS.mapBy(m => { ...enemies.get(m), range: ranges.get(m) }), friendly' = friendly,
      },
    }
  }
  action contact(m: int): bool = all {                                     // [REQ-82][REQ-131]
    ready, mode == Exploration, able, enemies.get(m).alive, enemies.get(m).range == Adjacent,
    begin(m, enemies), phase' = Input, elapsed' = 0, status' = status, roster' = roster, keepWarps,
    note("StartCombat", false, roster),
  }
  action begin(m: int, es: int -> Enemy): bool = all {
    mode' = Combat, participants' = Set(m), combatEffect' = false,
    wasFriendly' = (m == UNDEAD and friendly), friendly' = (friendly and m != UNDEAD),
    deadAtStart' = deadIn(roster), realDead' = deadIn(roster),
    enemies' = es.setBy(m, e => { ...e, mode: Hostile, lostSightTurns: 0 }),
  }
  // 遠隔攻撃。眠らせれば IdleAsleep、それ以外は Hostile [REQ-76][REQ-129]
  action ranged(m: int, sleeps: bool): bool = all {
    ready, mode == Exploration, able, enemies.get(m).alive, enemies.get(m).range != Away,
    mode' = mode, phase' = MonsterPhase, elapsed' = 1, status' = status, roster' = roster,
    friendly' = (friendly and (sleeps or m != UNDEAD)),
    enemies' = enemies.setBy(m, e =>
      if (sleeps) { ...e, mode: IdleAsleep, asleep: true, lostSightTurns: 0 }
      else { ...e, mode: Hostile, asleep: false, lostSightTurns: 0 }),
    keepCombat, keepWarps, note("RangedAttack", false, roster), realDead' = realDead,
  }
  action camp: bool = all {                                                // [REQ-48][REQ-126]
    ready, mode == Exploration, able,
    MONSTERS.forall(m => enemies.get(m).alive implies (enemies.get(m).mode != Hostile or enemies.get(m).range == Away)),
    mode' = Camp, phase' = phase, elapsed' = 0, status' = status, roster' = roster, enemies' = enemies, friendly' = friendly,
    keepCombat, keepWarps, note("EnterCamp", false, roster), realDead' = realDead,
  }
  action leaveCamp: bool = all {
    ready, mode == Camp,
    mode' = Exploration, phase' = phase, elapsed' = 0, status' = status, roster' = roster, enemies' = enemies, friendly' = friendly,
    keepCombat, keepWarps, note("LeaveCamp", false, roster), realDead' = realDead,
  }
  action placeMarker: bool = all {                                         // [REQ-136][REQ-137]
    ready, mode == Camp, markers + warps < MAX_WARPS,
    mode' = mode, phase' = MonsterPhase, elapsed' = 1, status' = status, roster' = roster, enemies' = enemies, friendly' = friendly,
    keepCombat, markers' = markers + 1, warps' = warps, note("PlaceMarker", false, roster), realDead' = realDead,
  }
  // 呪文か品を使う。turn が進み、モンスターの番になる。効果は扱わない [REQ-277]
  action useInCamp: bool = all {
    ready, mode == Camp, able,
    mode' = mode, phase' = MonsterPhase, elapsed' = 1, status' = status, roster' = roster, enemies' = enemies, friendly' = friendly,
    keepCombat, keepWarps, note("UseInCamp", false, roster), realDead' = deadIn(roster),
  }
  // 登録。枠が一杯なら目印を1つ消す [REQ-139][REQ-161]
  action registerWarp: bool = all {
    ready, mode == Exploration, able, markers + warps < MAX_WARPS or markers > 0,
    mode' = mode, phase' = phase, elapsed' = 0, status' = status, roster' = roster, enemies' = enemies, friendly' = friendly,
    keepCombat, warps' = warps + 1, markers' = if (markers + warps < MAX_WARPS) markers else markers - 1,
    note("RegisterWarp", false, roster), realDead' = realDead,
  }
  // 休憩。行動可能な者がいなくてもできる。目覚めるのは、ほかの行動と同じく monsterTurn [REQ-46][REQ-168]
  action rest: bool = all {
    ready, mode == Exploration,
    mode' = mode, phase' = MonsterPhase, elapsed' = 1, status' = status, enemies' = enemies, friendly' = friendly,
    roster' = roster, keepCombat, keepWarps, note("Rest", false, roster), realDead' = realDead,
  }
  action walkHome: bool = all {                            // [REQ-44]
    ready, mode == Exploration, able, elapsed' = 1, roster' = cured(roster),
    toTown(false), note("ReturnToTown", false, roster), realDead' = realDead,
  }

  // --- 戦闘 -----------------------------------------------------------------
  // 双方の行動 → 全滅 → 勝利 → 続行 の順に判定する。killed は倒した敵、harmed は倒れた味方
  // slept は眠らせた敵
  action resolveRound(killed: Set[int], slept: Set[int], harmed: Set[int], harm: LifeStatus, effect: bool): bool = {
    val r = MEMBERS.mapBy(c => if (harmed.contains(c)) hurt(roster.get(c), harm) else roster.get(c))
    val es = MONSTERS.mapBy(m =>
      if (not(participants.contains(m))) enemies.get(m)
      else { ...enemies.get(m), alive: enemies.get(m).alive and not(killed.contains(m)),
        asleep: enemies.get(m).asleep or slept.contains(m) })
    val goal = participants.contains(BOSS) and killed.contains(BOSS)
    all {
      ready or phase == AmbushPhase, mode == Combat, elapsed' = 1, realDead' = realDead,
      if (allDown(r)) all {
        wipe(r, deadAtStart, goal), note("PartyWipe", true, r),
      } else if (participants.forall(m => not(es.get(m).alive))) all {
        mode' = Exploration, phase' = MonsterPhase, clearCombat, enemies' = es, friendly' = friendly,
        roster' = r,
        status' = if (goal) GoalMet else status, keepWarps, earn("EndCombat", true, r, participants.size()),
      } else all {
        mode' = Combat, phase' = MonsterPhase, roster' = r, enemies' = es, friendly' = friendly,
        participants' = participants, wasFriendly' = wasFriendly, deadAtStart' = deadAtStart,
        combatEffect' = (combatEffect or effect),
        status' = if (goal) GoalMet else status, keepWarps, note("ResolveRound", true, r),
      },
    }
  }
  // 逃走か、MALOR / LOKTOFEIT での離脱 [REQ-87][REQ-138][REQ-98][REQ-159]
  // 倒してあった敵の経験値が入り、全員が眠っている敵は IdleAsleep になる [REQ-170][REQ-171]
  action leave(byFlee: bool, ranges: int -> Range): bool = all {
    ready, mode == Combat, able,
    byFlee implies participants.forall(m => ranges.get(m) != Adjacent),
    mode' = Exploration, phase' = MonsterPhase, elapsed' = 1, status' = status,
    roster' = roster,
    clearCombat, keepWarps, friendly' = (friendly or (wasFriendly and enemies.get(UNDEAD).alive)), realDead' = realDead,
    enemies' = MONSTERS.mapBy(m => {
      val e = { ...enemies.get(m), range: ranges.get(m) }
      if (not(participants.contains(m))) e
      else if (m == UNDEAD and wasFriendly)
        { ...e, mode: if (e.asleep) IdleAsleep else IdleWandering, lostSightTurns: 0 }
      else if (e.asleep) { ...e, mode: IdleAsleep, lostSightTurns: 0 } else e
    }),
    earn(if (byFlee) "Flee" else "SpellExit", true, roster, participants.exclude(livingEnemies).size()),
  }

  // --- モンスターの番 -------------------------------------------------------
  // 1組の動き。closer は近づいたか、stirs は、眠っていれば目覚めたか、徘徊中なら視認したか
  // repelled は、退魔で近づけないこと [REQ-149]
  pure def acts(e: Enemy, isFriend: bool, repelled: bool, closer: bool, stirs: bool): Enemy =
    if (not(e.alive)) e
    else if (e.mode == IdleAsleep) (if (stirs) { ...e, mode: IdleWandering, asleep: false } else e)
    else {
      pure val near = if (not(closer) or repelled) e.range else if (e.range == Away) InView else Adjacent
      if (e.mode == Hostile) {
        if (near != Away) { ...e, range: near, lostSightTurns: 0 }
        else if (e.lostSightTurns + 1 >= LOST_SIGHT_LIMIT) { ...e, mode: IdleWandering, lostSightTurns: 0 }
        else { ...e, lostSightTurns: e.lostSightTurns + 1 }
      }
      else if (stirs and near != Away and not(isFriend)) { ...e, range: near, mode: Hostile, lostSightTurns: 0 }
      else { ...e, range: near }
    }
  /** 増援に加われる位置にいる相手。退魔で近づけない相手は除く [REQ-85][REQ-149] */
  pure def besieging(es: int -> Enemy, fighting: Set[int], repelling: bool): Set[int] = MONSTERS.exclude(fighting).filter(m =>
    es.get(m).alive and es.get(m).mode == Hostile and not(es.get(m).asleep) and es.get(m).range == Adjacent
      and not(m == UNDEAD and repelling))
  /** 逃走か呪文で抜けられた直後の敵。次に来るこの MonsterTurn だけ動けない [REQ-87][REQ-214] */
  val dazed: Set[int] = if (Set("Flee", "SpellExit").contains(lastAction)) prevParticipants else Set()
  // attacker は、隣にいてパーティのマスへ入ろうとした Hostile（0 なら誰もしない）
  // 眠っている者は、参加中の敵も逃げられた直後の敵も、確率で目覚める。wakers は目覚めた味方 [REQ-172]
  action monsterTurn(closer: Set[int], stirs: Set[int], attacker: int, wakers: Set[int]): bool = {
    val r = MEMBERS.mapBy(c => if (wakers.contains(c) and roster.get(c).status == Asleep)
      { ...roster.get(c), status: Ok } else roster.get(c))
    val turned = repelledBy(r)                  // 先に目覚めた PRIEST の退魔も効く
    val es = MONSTERS.mapBy(m =>
      if (participants.contains(m)) { ...enemies.get(m), asleep: enemies.get(m).asleep and not(stirs.contains(m)) }
      else if (dazed.contains(m) and not(enemies.get(m).asleep)) enemies.get(m)
      else acts(enemies.get(m), m == UNDEAD and friendly, m == UNDEAD and turned, closer.contains(m), stirs.contains(m)))
    val attacks = mode != Combat and MONSTERS.contains(attacker)
    all {
      phase == MonsterPhase,
      attacks implies (enemies.get(attacker).alive and enemies.get(attacker).mode == Hostile
        and enemies.get(attacker).range == Adjacent and not(dazed.contains(attacker))
        and not(attacker == UNDEAD and turned)),
      elapsed' = 0, status' = status, roster' = r, keepWarps, note("MonsterTurn", false, roster),
      // 加われる敵がいなければ、そのまま入力待ちに戻る
      // キャンプ中なら、味方の行動できないラウンドが続く。並びは扱わない [REQ-278]
      if (attacks) all { begin(attacker, es), phase' = if (mode == Camp) AmbushPhase else if (besieging(es, Set(attacker), turned) != Set()) JoinPhase else Input }
      else all { mode' = mode, enemies' = es, friendly' = friendly, keepCombat, realDead' = realDead,
        phase' = if (mode == Combat and besieging(es, participants, turned) != Set()) JoinPhase else Input },
    }
  }
  val waiting: Set[int] = besieging(enemies, participants, repels)
  action joinCombat(m: int): bool = all {                                  // [REQ-85]
    phase == JoinPhase, waiting.contains(m), livingEnemies.size() < MAX_ENEMY_GROUPS,
    participants' = participants.union(Set(m)), wasFriendly' = wasFriendly, deadAtStart' = deadAtStart,
    combatEffect' = combatEffect, mode' = mode, elapsed' = 0, status' = status,
    phase' = if (besieging(enemies, participants.union(Set(m)), repels) != Set()) JoinPhase else Input,
    roster' = roster, enemies' = enemies, friendly' = friendly, keepWarps, note("JoinCombat", false, roster), realDead' = realDead,
  }
  action endJoin: bool = all {                                             // [REQ-90]
    phase == JoinPhase, livingEnemies.size() >= MAX_ENEMY_GROUPS,
    keepCombat, mode' = mode, phase' = Input, elapsed' = 0, status' = status,
    roster' = roster, enemies' = enemies, friendly' = friendly, keepWarps, note("EndJoin", false, roster), realDead' = realDead,
  }

  pure val HARMS: Set[LifeStatus] = Set(Asleep, Paralyzed, Dead)
  pure val RANGES: Set[Range] = Set(Adjacent, InView, Away)
  // 段階の条件を nondet より先に書く（spec.qnt の monsterTurn と同じ理由）
  action townStep = all {
    ready, mode == Town,
    { nondet isFriendly = Set(true, false).oneOf()
      any { enterDungeon(isFriendly), acceptCommission, reportCommission, abandonCommission } },
  }
  action fieldStep = all {
    ready, mode == Exploration or mode == Camp,
    {
      nondet m = MONSTERS.oneOf()
      nondet sleeps = Set(true, false).oneOf()
      nondet harm = HARMS.oneOf()
      nondet harmed = MEMBERS.powerset().oneOf()
      nondet ranges = MONSTERS.setOfMaps(RANGES).oneOf()
      any {
        explore(ranges, harmed, harm), contact(m), ranged(m, sleeps), camp, leaveCamp,
        placeMarker, useInCamp, registerWarp, walkHome, rest,
      }
    },
  }
  action combatStep = all {
    ready, mode == Combat,
    {
      nondet flag = Set(true, false).oneOf()
      nondet harm = HARMS.oneOf()
      nondet harmed = MEMBERS.powerset().oneOf()
      nondet killed = MONSTERS.powerset().oneOf()
      nondet slept = MONSTERS.powerset().oneOf()
      nondet ranges = MONSTERS.setOfMaps(RANGES).oneOf()
      any { resolveRound(killed, slept, harmed, harm, flag), leave(flag, ranges) }
    },
  }
  action turnStep = all {
    phase == MonsterPhase,
    {
      nondet closer = MONSTERS.powerset().oneOf()
      nondet stirs = MONSTERS.powerset().oneOf()
      nondet attacker = 0.to(3).oneOf()
      nondet wakers = MEMBERS.powerset().oneOf()
      monsterTurn(closer, stirs, attacker, wakers)
    },
  }
  action joinStep = all {
    phase == JoinPhase,
    { nondet m = MONSTERS.oneOf()
      any { joinCombat(m), endJoin } },
  }
  action ambushStep = all {                                                // [REQ-278]
    phase == AmbushPhase,
    { nondet harm = HARMS.oneOf()
      nondet harmed = MEMBERS.powerset().oneOf()
      resolveRound(Set(), Set(), harmed, harm, false) },
  }
  action step = any { townStep, fieldStep, combatStep, turnStep, joinStep, ambushStep }

  // --- 不変条件 -------------------------------------------------------------
  val inField: bool = mode == Exploration or mode == Camp
  invariant inv16 = and {                                                  // [INV-16]
    participants.forall(m => enemies.get(m).mode == Hostile),
    (mode == Combat) == (participants != Set()),
    (mode == Combat and ready) implies (not(allDown(roster)) and livingEnemies != Set()),
  }
  invariant inv17 = (lastAction == "MonsterTurn" or lastAction == "JoinCombat") implies   // [INV-17][REQ-129]
    participants.forall(m => prevEnemies.get(m).mode == Hostile)
  // [REQ-87] 逃げた先は、参加していた敵と隣り合わない
  invariant req87 = (lastAction == "Flee" and mode == Exploration) implies
    prevParticipants.forall(m => enemies.get(m).range != Adjacent)
  invariant inv19 = and {                                                  // [INV-19]
    wasRound implies elapsed == 1,
    lastAction == "MonsterTurn" or lastAction == "JoinCombat" implies elapsed == 0,
    (mode == Camp and ready) implies elapsed == 0,
  }
  invariant inv20 = lastAction == "PartyWipe" implies MEMBERS.forall(c => and {   // [REQ-108][REQ-109][REQ-110]
    roster.get(c).gold == prevRoster.get(c).gold / 2,
    roster.get(c).status == (if (realDead.contains(c)) Dead else Ok),
  })
  invariant inv22 = mode != Combat implies not(combatEffect)               // [INV-22]
  invariant inv27 = markers + warps <= MAX_WARPS and (mode == Town implies markers == 0)  // [INV-27]
  invariant inv28 = friendly implies enemies.get(UNDEAD).mode != Hostile   // [INV-28]
  invariant inv29 = livingEnemies.size() <= MAX_ENEMY_GROUPS               // [INV-29]
  invariant inv06 = MEMBERS.forall(c => roster.get(c).gold >= 0)           // [INV-06]
  invariant req143 = mode == Town implies status != GoalMet                // [REQ-143]
  invariant req159 = (wasRound and inField) implies                // [REQ-159]
    ((prevWasFriendly and enemies.get(UNDEAD).alive) implies (friendly and enemies.get(UNDEAD).mode != Hostile))
  invariant req85 = (lastAction == "JoinCombat" and participants.contains(UNDEAD) and repels) implies  // [REQ-149][REQ-85]
    prevParticipants.contains(UNDEAD)
  invariant req96 = mode == Town implies MEMBERS.forall(c => roster.get(c).status != Asleep)   // [REQ-96]
  // [REQ-170][INV-20] 抜けたときは倒してあった敵の数、勝ったときは参加者の数だけ増え、全滅では増えない
  invariant req170 = MEMBERS.forall(c => gained.get(c) == (
    if (down(prevRoster.get(c)) or not(wasRound)) 0
    else if (lastAction == "EndCombat") prevParticipants.size()
    else if (lastAction == "Flee" or lastAction == "SpellExit")
      prevParticipants.filter(m => not(prevEnemies.get(m).alive)).size()
    else 0))
  invariant req171 = mode != Combat implies MONSTERS.forall(m =>           // [REQ-171][REQ-129]
    enemies.get(m).alive implies (enemies.get(m).asleep == (enemies.get(m).mode == IdleAsleep)))

  // [REQ-172] MonsterTurn で新たに眠る敵はなく、目覚めた Idle は追跡しない。味方は眠りが覚めるだけ
  invariant req172 = lastAction == "MonsterTurn" implies and {
    MONSTERS.forall(m => and {
      enemies.get(m).asleep implies prevEnemies.get(m).asleep,
      (prevEnemies.get(m).mode == IdleAsleep and not(enemies.get(m).asleep)) implies enemies.get(m).mode == IdleWandering,
    }),
    MEMBERS.forall(c => roster.get(c) == prevRoster.get(c)
      or (prevRoster.get(c).status == Asleep and roster.get(c).status == Ok)),
  }

  // --- 到達してほしい状態 ---------------------------------------------------
  observation reachRaid = phase == AmbushPhase                             // [REQ-278]
  observation reachTwoFighting = livingEnemies.size() == 2
  observation reachWaits = lastAction == "EndJoin" and waiting != Set()
  observation reachFriendlyReturns = lastAction == "Flee" and prevWasFriendly and friendly
  observation reachWipeKeepsDead = lastAction == "PartyWipe" and wasRound and realDead != Set()
  observation reachMutualKill = lastAction == "PartyWipe" and wasRound and status == Completed
  observation reachCompleted = status == Completed
  observation reachEscapeXp = wasRound and inField and lastAction != "EndCombat"               // [REQ-170]
    and MEMBERS.exists(c => gained.get(c) > 0)
  observation reachSleepingFriend = friendly and enemies.get(UNDEAD).asleep  // [REQ-171]
  observation reachRepelled = mode == Combat and ready and repels and not(participants.contains(UNDEAD))    // [REQ-149]
    and enemies.get(UNDEAD).mode == Hostile and enemies.get(UNDEAD).range == Adjacent
  observation reachRestOnly = lastAction == "Rest" and MEMBERS.forall(c => prevRoster.get(c).status != Ok)  // [REQ-168]
  /** 行動可能な者がいない状態から回復した */
  val recovered: bool = lastAction == "MonsterTurn" and able and MEMBERS.forall(c => prevRoster.get(c).status != Ok)
  observation reachRecoverInField = recovered and mode == Exploration and prevParticipants == Set()   // [REQ-172][REQ-168]
  observation reachRecoverInCombat = recovered and prevParticipants != Set()                    // [REQ-172][REQ-83]
  observation reachBothAsleepRecover = and {                                                    // [REQ-172] 双方が眠った戦闘
    lastAction == "MonsterTurn", prevParticipants != Set(), MEMBERS.forall(c => prevRoster.get(c).status != Ok),
    prevParticipants.forall(m => prevEnemies.get(m).alive implies prevEnemies.get(m).asleep),
    able or prevParticipants.exists(m => prevEnemies.get(m).asleep and not(enemies.get(m).asleep)),
  }
}
