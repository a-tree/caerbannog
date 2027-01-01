/*
 * 検証クエリ。task alloy で全て実行する。
 *
 * expect の読み方
 * - run ... expect 1  : 実例がある（空の実例だけで成り立っているのではないことを確かめる）
 * - check ... expect 0: スコープの範囲で反例がない
 * - check ... expect 1: 反例が見つかることを確かめる。名前の先頭で意図を分ける
 *     hole_    : まだ仕様に残っている穴（今は1つもない）
 *     needs_   : 規則の必要性。その規則がないと壊れることを示す（規則があるので穴ではない）
 *                （探索の都合で、壊れた実例を run ... expect 1 で示すものもある）
 *     accepted_: 人間が認めた振る舞い
 *     draft_   : 判定の定義の、採用しなかった案の不備
 * 1〜7 では収集品を 0 にする。INV-39 により、収集品は移動にも帰還にも関わらないため。収集品は 9 で扱う
 * 結果の JSON は、同じ種類の要素を1つずつしか出さない。反例の全体を読むには Alloy の画面を使う
 */
module assertions

open domain

-------------------------------------------------------------------------------
-- 1. 実例があること（矛盾がないこと）
-------------------------------------------------------------------------------

/** 5階で、全ての不変条件と要件が同時に成り立つ。
 *  条件が連鎖し、落とし穴でしか行けない階があり、そこから街へのワープ地点で帰れる。
 *  探索を速くするため、形と置き場所は指定する（合否と、あり得る状態は計算で決まる）
 *
 *    地下1階  e（入口。条件1のイベント、ワープ先の登録）  e = a は階段とエレベーター
 *    地下2階  a --扉(条件1)-- b（条件2の品）   q（ワープ先。3階から上がる別の部屋 REQ-28）
 *    地下3階  d                             b = d, q = d は階段
 *    地下4階  h                             d → h は条件2の下り階段、上りは条件なし
 *    地下5階  p（目的、街へのワープ地点）    h → p は落とし穴だけ
 */
run dungeonExample {
  some g: Game, disj e, a, b, q, d, h, p: Room, disj c, c2: PassageCondition,
      disj d1, d2, d3, d4: DownStairs, disj u1, u2, u3, u4: UpStairs, l: Pitfall, k: Door, s0, s1, s2, s3: ConditionSet {
    inv07[g] and inv37[g] and validShape[g] and activeState[g] and req28[g] and req145[g]
    no MinorScenario
    no owned[g] and no g.achieved
    -- 骨組み
    g.dungeon.entrance = e and g.dungeon.goalAt = p and g.dungeon.repeatableAt[TownWarp] = p
    floorOf[a] = floorOf[b] and floorOf[a] = floorOf[q]
    floorOf[a].depth in belowOf[floorOf[e].depth] and floorOf[d].depth in belowOf[floorOf[a].depth]
      and floorOf[h].depth in belowOf[floorOf[d].depth] and floorOf[p].depth in belowOf[floorOf[h].depth]
    from = d1 -> e + d2 -> b + d3 -> q + d4 -> d + u1 -> a + u2 -> d + u3 -> d + u4 -> h + l -> h + k -> a
    to   = d1 -> a + d2 -> d + d3 -> d + d4 -> h + u1 -> e + u2 -> b + u3 -> q + u4 -> d + l -> p + k -> b
    condition = k -> c + d4 -> c2
    no s0.members and s1.members = c and s2.members = c2 and s3.members = c + c2
    Elevator.stops = e + a and no Elevator.stopCondition
    some Elevator and some LockedDoor and some HiddenDoor and no Corridor
    g.dungeon.warpAt = WarpDestination -> q and some WarpDestination
    g.dungeon.repeatableAt = TownWarp -> p + WarpRegistration -> e and some WarpRegistration
    c.needs = OneTimeEvent and c2.needs = KeyItem and one KeyItem and no OneTimeEvent.grants
    g.dungeon.eventAt = OneTimeEvent -> e and g.dungeon.keyItemAt = KeyItem -> b
    no g.scenario.goal.goalNeeds and no g.registeredWarps
    -- 確かめること: 条件が連鎖し、目的の場所にはどちらの条件も要り、p の階は落とし穴でしか行けない
    c + c2 = pendingConditions[g]
    no sitesOf[g.dungeon, c2.needs] & solveFrom[g, none, PassageCondition - c, e]
    all x: PassageCondition | p not in solveFrom[g, none, PassageCondition - x, e]
    p not in e.*(movesOf[Link - Pitfall, Elevator, PassageCondition])
  }
} for 4 but exactly 7 Room, exactly 5 Floor, 5 Depth, exactly 10 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 1 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** 作り直しの前後で、どちらの形状も合格し、INV-11, 12, 26 が成り立つ。
 *  品は1つ入手済みで1つ未入手、ワープ先は登録済み、目的は未達の条件の先にある。
 *  2階なので、INV-37 により条件は1つ */
run regenerationExample {
  some disj g, g2: Game {
    g.dungeon != g2.dungeon
    inv07[g] and inv37[g] and inv11[g, g2] and inv12[g, g2] and inv26[g, g2]
    all x: g + g2 {
      validShape[x] and activeState[x]
      some c: pendingConditions[x] |
        x.dungeon.goalAt not in solveFrom[x, owned[x], PassageCondition - c, x.dungeon.entrance]
    }
    some g.heldKeyItems and some g.scenario.keyItems - g.heldKeyItems
    some g.registeredWarps
    #g.dungeon.floors = 2 and #g2.dungeon.floors = 2
  }
} for 4 but 5 Room, 4 Floor, 2 Depth, 5 Link, 0 Elevator, 1 PassageCondition, 2 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 2 Dungeon, 2 Game, exactly 2 Analysis, exactly 2 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** 入口の近くに鍵があり、条件つきの扉の奥が行き止まりの宝物庫。この普通の形が合格する */
run treasureRoomIsValid {
  some g: Game, disj e, t: Room, c: PassageCondition {
    validShape[g] and activeState[g] and no owned[g] and no g.achieved
    g.dungeon.entrance = e and roomsOf[g.dungeon] = e + t and g.dungeon.goalAt = t
    linksOf[g.dungeon] in Door and c in pendingConditions[g]
    all l: linksOf[g.dungeon] | l.condition = c
    no elevatorsOf[g.dungeon] and no g.dungeon.repeatableAt
    g.dungeon.keyItemAt[c.needs] = e
  }
} for 4 but 5 Room, 3 Floor, 3 Depth, 7 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** 戦闘中の状態が、全ての不変条件を満たして存在する。友好的だった相手と戦っていて、転職した ABRIEL の使い手がいる */
run combatExample {
  some g: Game {
    stateInvariants[g] and inv13[g]
    g.mode = Combat
    #g.party.elems >= 2
    some g.hiddenCharacters and some g.equipped and some g.summoned and some g.activeEffects
    some g.friendly and some g.wasFriendly and some g.abrielUnlocked - class.Mage
    some g.markerPlacedAt and some g.registeredWarps
    some g.itemOnFloor and some g.itemInChest and some g.shopStock
    #g.participants >= 2
  }
} for 5 but 2 Room, 2 Floor, 2 Depth, 2 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 0 KeyItem, 0 OneTimeEvent, 1 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, 8 Item, 6 Cell, 5 Int, 7 seq, 0 CollectionItem expect 1

/** 街の状態も存在する。目印は 0 個、登録済みのワープ先は残っていてよい */
run townExample {
  some g: Game {
    stateInvariants[g] and g.mode = Town and #g.party.elems = 4
    some g.inventory and some g.registeredWarps
  }
} for 4 but 2 Room, 2 Floor, 2 Depth, 2 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 0 KeyItem, 0 OneTimeEvent, 1 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 2 Game, 5 Int, 7 seq, 0 CollectionItem expect 1

/** 境界: 名簿 20 人・パーティ 6 人は許され、21 人目は許されない */
run rosterBoundary {
  some g: Game | inv01[g] and inv02[g] and #g.roster = 20 and #g.party = 6
} for 1 but 21 Character, 6 Int, 7 seq, 0 CollectionItem expect 1
run rosterOverflow {
  some g: Game | inv01[g] and #g.roster = 21
} for 1 but 21 Character, 6 Int, 1 seq, 0 CollectionItem expect 0

/** 境界: 目印とワープ先の枠は共有で合計 8。6 + 2 は許され、7 + 2 は許されない */
run warpSlotBoundary {
  some g: Game | inv27[g] and inv04[g] and g.mode = Camp and #g.markerPlacedAt = 6 and #g.registeredWarps = 2
} for 1 but 9 Item, 9 Cell, 2 WarpDestination, 5 Int, 1 seq, 0 CollectionItem expect 1
run warpSlotOverflow {
  some g: Game | inv27[g] and #g.markerPlacedAt = 7 and #g.registeredWarps = 2
} for 1 but 9 Item, 9 Cell, 2 WarpDestination, 5 Int, 1 seq, 0 CollectionItem expect 0

-------------------------------------------------------------------------------
-- 2. 解けること（INV-08 / 09 / 10、REQ-155）
-------------------------------------------------------------------------------

/** モデルの確認: explorable は条件3つ以下で最小不動点に達している */
check fixpointConverges {
  all g: Game, r: roomsOf[g.dungeon] | converged[g, owned[g], r]
} for 4 but 4 Room, 1 Floor, 1 Depth, 4 Link, 0 Elevator, 3 PassageCondition, 8 ConditionSet, 3 KeyItem, 0 OneTimeEvent, 0 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, 0 Analysis, 0 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 0

/** INV-08 と INV-09 と REQ-155 が成り立ち、目的の場所があれば、INV-10 も成り立つ */
check inv10FromInv08And09 {
  all g: Game | inv08[g] and inv09[g] and req155[g] and some g.dungeon.goalAt
      and converged[g, owned[g], g.dungeon.entrance] implies inv10[g]
} for 4 but 5 Room, 3 Floor, 3 Depth, 7 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, 0 Analysis, 0 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 0

/** REQ-155 がないと、目的に必要な品が置かれず INV-10 が破れる */
check needs_req155 {
  all g: Game | inv08[g] and inv09[g] and some g.dungeon.goalAt implies inv10[g]
} for 4 but 5 Room, 3 Floor, 3 Depth, 7 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, 0 Analysis, 0 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** 目的の場所（ボスや宝）を必ず置くことは REQ-155 にない。INV-10 を合否に含めること（REQ-33）で防ぐ */
check needs_inv10ForGoalPlace {
  all g: Game | activeState[g] and inv08[g] and inv09[g] and req155[g] implies inv10[g]
} for 4 but 5 Room, 3 Floor, 3 Depth, 7 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, 0 Analysis, 0 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** 意図した仕様: 施錠ドアか隠しドアを開けられないパーティは、目的まで行けないことがある */
check accepted_lockedOutParty {
  all g: Game | validShape[g] and activeState[g] implies
    goalReachable[g, owned[g],
      explorable[g, owned[g], PassageCondition, linksOf[g.dungeon] - LockedDoor - HiddenDoor, g.dungeon.entrance]]
} for 4 but 5 Room, 3 Floor, 3 Depth, 7 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** 街へのワープ地点がない形状なら、着けるどこからでも、同じ形状のまま目的を果たせる */
check solvableFromAnywhere {
  all g: Game, x: ConditionSet, r: roomsOf[g.dungeon] |
    inv08[g] and inv09[g] and inv10[g] and req155[g] and g.scenarioStatus = Active and partyCanBe[g, x, r]
      and no g.dungeon.repeatableAt[TownWarp] and canReturn[g, ownWith[g, owned[g], x.members], r]  -- INV-24 の結論
      and converged[g, ownWith[g, owned[g], x.members], r] implies
    let own = ownWith[g, owned[g], x.members] | goalReachable[g, own, solveFrom[g, own, PassageCondition, r]]
} for 4 but 3 Room, 2 Floor, 2 Depth, 4 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 0 OneTimeEvent, 0 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, 0 Analysis, 0 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 0

-------------------------------------------------------------------------------
-- 3. 飛び越し（REQ-124）
-------------------------------------------------------------------------------

/** 落とし穴でしか行けない階があり、その中に条件つきの扉があっても合格する */
run pitfallOnlyFloorIsValid {
  some g: Game, disj p, q: Room {
    validShape[g] and activeState[g] and no owned[g] and no g.achieved
    p + q in roomsOf[g.dungeon] and floorOf[p] = floorOf[q]
    no floorOf[p].rooms &
      g.dungeon.entrance.*(movesOf[linksOf[g.dungeon] - Pitfall, elevatorsOf[g.dungeon], PassageCondition])
    some c: pendingConditions[g] | q not in solveFrom[g, none, PassageCondition - c, g.dungeon.entrance]
  }
} for 4 but 5 Room, 3 Floor, 3 Depth, 7 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** 奥で得た品で開く、入口への近道のエレベーター（正当な近道）が合格する */
run shortcutElevatorIsValid {
  some g: Game, disj c, c2: PassageCondition, x: Room, e: Elevator {
    validShape[g] and activeState[g] and no owned[g] and no g.achieved
    e.stops = g.dungeon.entrance + x and all r: e.stops | e.stopCondition[r] = c2
    c + c2 in pendingConditions[g]
    -- x へ歩くには c が要り、エレベーターの条件 c2 の品は x にある
    x in g.dungeon.entrance.*(walkMoves[g, PassageCondition])
    x not in g.dungeon.entrance.*(walkMoves[g, PassageCondition - c])
    sitesOf[g.dungeon, c2.needs] = x
  }
} for 4 but 5 Room, 3 Floor, 3 Depth, 7 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** 条件つきの下り階段の横に、その先へ落ちる落とし穴があれば、必ず不合格になる */
check pitfallBesideStairsIsRejected {
  all g: Game, s: DownStairs, p: Pitfall | pitfallBesideStairs[g, s, p] implies not req124[g]
} for 4 but 4 Room, 2 Floor, 2 Depth, 4 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 0 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, 0 Analysis, 0 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 0
/** 直前の check の前提が空でないこと: REQ-124 だけに違反する形状がある */
run pitfallBesideStairsPremise {
  some g: Game, s: DownStairs, p: Pitfall |
    pitfallBesideStairs[g, s, p] and validBase[g] and inv24[g] and req123[g] and req157[g] and activeState[g]
} for 4 but 4 Room, 2 Floor, 2 Depth, 4 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 0 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** 落とし穴もエレベーターもなければ、必ず合格する */
check noShortcutNoBypass {
  all g: Game | no Pitfall and no Elevator implies req124[g]
} for 4 but 4 Room, 2 Floor, 2 Depth, 4 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 0 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, 0 Analysis, 0 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 0

/** 最初の案（条件を1つずつ見る）の不備: 扉1か扉2の「どちらか」が要る場所へ、どちらの条件もなしに行けてしまう */
check draft_missesEitherOr {
  all g: Game | validBase[g] and inv24[g] and req123[g] and req157[g] and activeState[g] and req124Draft[g] implies req124[g]
} for 4 but 3 Room, 2 Floor, 2 Depth, 4 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 0 OneTimeEvent, 0 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** 最初の案の不備: 入口から条件なしで歩いて行ける場所でも、別の場所から歩くと条件が要るというだけで不合格にする */
check draft_rejectsWalkable {
  all g: Game | validShape[g] and activeState[g] implies req124Draft[g]
} for 4 but 4 Room, 2 Floor, 2 Depth, 5 Link, 0 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 0 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** 呪文では条件を飛び越えられる（人間が認めた）: 戦闘中の MALOR で、条件なしでは着けない区画へ行ける */
check accepted_malorBypass {
  all g: Game, x: ConditionSet, r, r2: roomsOf[g.dungeon] |
    validShape[g] and activeState[g] and partyCanBe[g, x, r] and floorOf[r] = floorOf[r2] and req163[g, x, r2]
      implies partyCanBe[g, x, r2]
} for 4 but 5 Room, 3 Floor, 3 Depth, 7 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

-------------------------------------------------------------------------------
-- 4. 帰還（INV-24、REQ-123、REQ-157）
-------------------------------------------------------------------------------

/** INV-24 がないと、ほかの規則が全て成り立っても、着いた先から戻れないことがある */
check needs_inv24 {
  all g: Game | validBase[g] and req123[g] and req124[g] and req157Exists[g] and activeState[g] implies inv24[g]
} for 4 but 4 Room, 2 Floor, 2 Depth, 6 Link, 1 Elevator, 1 PassageCondition, 2 ConditionSet, 1 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** ほかの規則だけでは、帰還手段のない階（エレベーターだけでつながる階）ができる。REQ-157 の前半が要る */
check needs_req157Exists {
  all g: Game | validBase[g] and inv24[g] and req123[g] and req124[g] and activeState[g] implies req157Exists[g]
} for 4 but 4 Room, 2 Floor, 2 Depth, 6 Link, 1 Elevator, 1 PassageCondition, 2 ConditionSet, 1 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** REQ-123 は INV-24 と REQ-157 より厳しい。上り階段の条件の品が手前の階にあると、戻れるのに不合格になる。
 *  閉じ込めを防ぐためではなく、その階の中で解決できる遊びやすさの規則として、人間が残すと決めた */
check accepted_req123StricterThanReturn {
  all g: Game | validBase[g] and inv24[g] and req124[g] and req157[g] and activeState[g] implies req123[g]
} for 4 but 5 Room, 3 Floor, 3 Depth, 7 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

-------------------------------------------------------------------------------
-- 5. 呪文の移動先（REQ-163）と LOKTOFEIT（REQ-98、REQ-157）
-------------------------------------------------------------------------------

/** 必要性: REQ-163 がないと、戦闘中の MALOR（同じ階の無作為な場所）で、戻れない区画に入る */
check needs_req163ForCombatMalor {
  all g: Game, x: ConditionSet, r, r2: roomsOf[g.dungeon] |
    validShape[g] and activeState[g] and partyCanBe[g, x, r] and floorOf[r] = floorOf[r2] implies x -> r2 in returnableIn[g]
} for 4 but 4 Room, 2 Floor, 2 Depth, 6 Link, 1 Elevator, 1 PassageCondition, 2 ConditionSet, 1 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** 必要性: 登録済みのワープ先へのキャンプの MALOR でも同じ */
check needs_req163ForCampMalor {
  all g: Game, x: ConditionSet, w: g.registeredWarps |
    validShape[g] and activeState[g] and feasible[g, owned[g], g.dungeon.entrance, x.members] implies
      x -> g.dungeon.warpAt[w] in returnableIn[g]
} for 4 but 4 Room, 2 Floor, 2 Depth, 6 Link, 1 Elevator, 1 PassageCondition, 2 ConditionSet, 1 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** 必要性: LOKTOFEIT でも、「最も近い」だけで選ぶと、条件未達の上り階段に着いて動けなくなることがある */
check needs_req163ForLoktofeit {
  all g: Game, x: ConditionSet, r, r2: roomsOf[g.dungeon] |
    validShape[g] and activeState[g] and partyCanBe[g, x, r] and r2 in returnPoints[g, floorOf[r]]
        and r2 not in g.dungeon.repeatableAt[TownWarp] implies x -> r2 in returnableIn[g]
} for 4 but 4 Room, 2 Floor, 2 Depth, 6 Link, 1 Elevator, 1 PassageCondition, 2 ConditionSet, 1 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** 必要性: 「そこから先に着けるどの場所からも」がないと、着いた場所からは戻れても、その先で閉じ込められる。
 *  探索を速くするため、形は指定する
 *    地下1階  a（入口。条件1の品） --扉(条件1)-- b（街へのワープ地点）
 *    地下2階  d --扉(条件1)-- f（街へのワープ地点）    b → d は落とし穴
 *    MALOR で b へ飛ぶと、b からは街に戻れるが、d へ落ちると条件1の品がなく戻れない */
run needs_req163Onward {
  some g: Game, disj a, b, d, f: Room, c: PassageCondition, x: ConditionSet {
    validShape[g] and activeState[g] and goalAtEntrance[g] and no owned[g] and no g.achieved
    g.dungeon.entrance = a and floorOf[a] = floorOf[b] and floorOf[d] = floorOf[f] and floorOf[a] != floorOf[d]
    ~(Door <: from).to = a -> b + d -> f and Door.condition = c and ~(Pitfall <: from).to = b -> d
    Link in Door + Pitfall
    c.needs in KeyItem and g.dungeon.keyItemAt = c.needs -> a and g.dungeon.repeatableAt = TownWarp -> (b + f)
    no x.members and x -> b in returnableIn[g] and not req163[g, x, b]
  }
} for 4 but 4 Room, 2 Floor, 2 Depth, 3 Link, 0 Elevator, 1 PassageCondition, 2 ConditionSet, 1 KeyItem, 0 OneTimeEvent, 0 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** 充足: REQ-163 に従う呪文を何度使い、その後どう動いても、いつでも生きて街に戻れる。
 *  あり得る状態は全て REQ-163 も満たすので、今いる区画が戦闘中の MALOR の行き先になる（行き先は必ずある）。
 *  直接の検査は重いので、小さい範囲で確かめ、より大きい範囲は帰納法の補題 safeAfterMove と
 *  safeAfterCondition で確かめる（出発点の入口は、INV-24 そのもの）。
 *  1つの条件に必要なものは1つとする。2つ以上だと、途中の持ち物まで状態に含めないと正しく判定できない */
check spellsNeverStrand {
  all g: Game | inv24[g] and req155[g] and recordsConsistent[g] and (all c: PassageCondition | one c.needs) implies
    possibleIn[g] in returnableIn[g] and possibleIn[g] in safeTargetIn[g]
} for 4 but 3 Room, 2 Floor, 2 Depth, 3 Link, 1 Elevator, 1 PassageCondition, 2 ConditionSet, 1 KeyItem, 0 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 0
/** 補題1: REQ-163 を満たす区画から1回動いた先も満たす（呪文の行き先は、定義により満たす） */
check safeAfterMove {
  all g: Game, x: ConditionSet, r: x.(safeTargetIn[g]) |
    r.(movesOf[linksOf[g.dungeon], elevatorsOf[g.dungeon], g.achieved + x.members]) in x.(safeTargetIn[g])
} for 4 but 3 Room, 2 Floor, 2 Depth, 2 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 0 OneTimeEvent, 0 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, 0 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 0
/** 補題2: REQ-163 を満たす区画で最後の品を手に入れ、条件を1つ達成しても、その区画は満たす */
check safeAfterCondition {
  all g: Game, y, x: ConditionSet, c: x.members - y.members, r: y.(safeTargetIn[g]) |
    x.members = y.members + c and req155[g] and recordsConsistent[g] and one c.needs
      and r in sitesOf[g.dungeon, c.needs] implies x -> r in safeTargetIn[g]
} for 4 but 4 Room, 2 Floor, 2 Depth, 4 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 0 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, 0 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 0
/** 前提が空でないこと: 呪文でしか、その状態で着けない区画がある（条件の飛び越し） */
run spellReachesMore {
  some g: Game, x: ConditionSet, r: x.(possibleIn[g]) | validShape[g] and activeState[g] and not partyCanBe[g, x, r]
} for 4 but 4 Room, 2 Floor, 2 Depth, 6 Link, 1 Elevator, 1 PassageCondition, 2 ConditionSet, 1 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** 必要性: 目印にも REQ-163 が要る。前に着いて目印を置いた区画でも、その後に条件を達成して行ける範囲が広がると、
 *  そこから先で閉じ込められる場所になることがある。INV-24 の検査は、呪文で着く場合を見ないので見つからない。
 *  探索を速くするため、形は指定する
 *    a（入口。条件1の品） --扉(条件1)-- b（条件2の品、街へのワープ地点）
 *    a → t はエレベーター（条件2）、t → a は条件1。 t --扉(条件1)-- v（街へのワープ地点）
 *    条件1を飛ばして MALOR で b へ行き条件2を達成すると、目印のある a から t へ進めてしまい、戻れない */
run needs_req163ForMarker {
  some g: Game, disj a, b, t, v: Room, disj c, c2: PassageCondition, disj k, k2: KeyItem, x, y: ConditionSet {
    validShape[g] and activeState[g] and goalAtEntrance[g] and no owned[g] and no g.achieved
    g.dungeon.entrance = a and floorOf[a] = floorOf[b] and floorOf[t] = floorOf[v] and floorOf[a] != floorOf[t]
    ~(Door <: from).to = a -> b + t -> v and Link in Door and Door.condition = c
    Elevator.stops = a + t and Elevator.stopCondition = a -> c + t -> c2
    c.needs = k and c2.needs = k2 and g.dungeon.keyItemAt = k -> a + k2 -> b
    g.dungeon.repeatableAt = TownWarp -> (b + v)
    no y.members and x.members = c2
    a in y.(possibleIn[g]) and b in x.(possibleIn[g]) and not req163[g, x, a]
  }
} for 4 but 4 Room, 2 Floor, 2 Depth, 2 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 0 OneTimeEvent, 0 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** 必要性: 帰還手段が各階にあるだけ（REQ-157 の前半だけ）では、LOKTOFEIT の行き先がないことがある */
check needs_req157AtEveryMoment {
  all g: Game, x: ConditionSet, r: roomsOf[g.dungeon] |
    validBase[g] and inv24[g] and req123[g] and req124[g] and req157Exists[g] and activeState[g] and partyCanBe[g, x, r]
      implies some loktofeitTargets[g, x, floorOf[r]]
} for 4 but 4 Room, 2 Floor, 2 Depth, 6 Link, 1 Elevator, 1 PassageCondition, 2 ConditionSet, 1 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** 必要性: 呪文で着いた後の状態を REQ-157 の判定に含めないと、呪文で飛んだ先で LOKTOFEIT の行き先がないことがある。
 *  探索を速くするため、形は指定する
 *    地下1階  a（入口。条件1の品） --扉(条件1)-- b    a --扉(条件1)-- w
 *    地下2階  d    u    b → d は落とし穴、w = u は階段、a = d はエレベーター（d で降りるのに条件1）
 *    普通は条件1を達成してから d に着くので、u → w → a と戻れる。MALOR で b へ飛び d へ落ちると、
 *    d からはエレベーターで戻れるが、2階の唯一の上り階段 u からは戻れない */
run needs_req157AfterSpells {
  some g: Game, disj a, b, w, d, u: Room, c: PassageCondition {
    validBase[g] and inv24[g] and req123[g] and req124[g] and req157WithoutSpells[g] and activeState[g]
    goalAtEntrance[g] and no owned[g] and no g.achieved
    g.dungeon.entrance = a and floorOf[a + b + w] = floorOf[a] and floorOf[d] = floorOf[u] and floorOf[a] != floorOf[d]
    ~(Door <: from).to = a -> b + a -> w and Door.condition = c
    ~(Pitfall <: from).to = b -> d
    ~(DownStairs <: from).to = w -> u and ~(UpStairs <: from).to = u -> w and no (DownStairs + UpStairs).condition
    no Corridor and Elevator.stops = a + d and Elevator.stopCondition = d -> c
    c.needs in KeyItem and g.dungeon.keyItemAt = c.needs -> a and no g.dungeon.repeatableAt
    not req157[g]
  }
} for 4 but 5 Room, 2 Floor, 2 Depth, 5 Link, 1 Elevator, 1 PassageCondition, 2 ConditionSet, 1 KeyItem, 0 OneTimeEvent, 0 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 1

/** 充足: 合格した形状では、LOKTOFEIT の行き先が常にあり、着いた後も（街に出るか）生きて戻れる */
check loktofeitAlwaysWorks {
  all g: Game, x: ConditionSet, r: x.(possibleIn[g]) | validShape[g] implies {
    some loktofeitTargets[g, x, floorOf[r]]
    loktofeitTargets[g, x, floorOf[r]] in x.(returnableIn[g])
  }
} for 4 but 4 Room, 2 Floor, 2 Depth, 4 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 0 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 0

-------------------------------------------------------------------------------
-- 6. 形状の作り直し
-------------------------------------------------------------------------------

/** INV-11 が成り立てば、入手済みの品はなくならず（INV-26）、発生済みのイベントA も起きない（INV-12） */
check inv11KeepsProgress {
  all g, g2: Game | inv11[g, g2] implies inv26[g, g2] and inv12[g, g2]
} for 4 but 5 Room, 3 Floor, 2 Depth, 5 Link, 0 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 2 Dungeon, 2 Game, 0 Analysis, 0 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 0

/** 作り直した形状が REQ-155 と REQ-156 を満たせば、入手済みの品は置かれず、
 *  未入手の品と登録済みのワープ先には場所がある */
check regenerationKeepsPlacement {
  all g, g2: Game | inv11[g, g2] and req155[g2] and req156[g2] implies {
    no g2.dungeon.keyItemAt[g.heldKeyItems + g.usedKeyItems]
    all k: g.scenario.keyItems - owned[g] | some sitesOf[g2.dungeon, k]
    all w: g.registeredWarps | some g2.dungeon.warpAt[w]
  }
} for 4 but 5 Room, 3 Floor, 2 Depth, 5 Link, 0 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 1 WarpDestination, 1 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 2 Dungeon, 2 Game, 0 Analysis, 0 StateAnalysis, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation, 0 CollectionItem expect 0

/** 作り直しの前後で、同じ階の同じ文字は同じ編成を表す */
check letterStableAcrossRegeneration {
  all g, g2: Game | inv11[g, g2] and inv13[g] and inv13[g2] and currentDepth[g] = currentDepth[g2] implies
    all p: g.monsters, p2: g2.monsters | p.letter = p2.letter implies p.formation = p2.formation
} for 4 but 4 Room, 4 Floor, 2 Depth, 0 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 1 Scenario, 1 ScenarioGoal, 2 Dungeon, 2 Game, 0 Character, 0 Item, 5 Int, 1 seq, 0 CollectionItem expect 0
run letterPremiseExample {
  some disj g, g2: Game, disj p, p2: MonsterParty | inv11[g, g2] and inv13[g] and inv13[g2]
    and g.dungeon != g2.dungeon and currentDepth[g] = currentDepth[g2]
    and p in g.monsters and p2 in g2.monsters and p.letter = p2.letter
} for 4 but 4 Room, 4 Floor, 2 Depth, 0 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 1 Scenario, 1 ScenarioGoal, 2 Dungeon, 2 Game, 0 Character, 0 Item, 5 Int, 1 seq, 0 CollectionItem expect 1

/** 深い階の編成が、この階の専用の文字で現れる（REQ-30）。INV-13 と両立する */
run deeperFormationWithLetter {
  some g: Game, p: g.monsters | inv13[g] and
    p.formation in Letter.(g.scenario.letterMap[depthsBelow[currentDepth[g]]])
} for 4 but 4 Room, 4 Floor, 2 Depth, 0 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 1 Scenario, 1 ScenarioGoal, 2 Dungeon, 2 Game, 0 Character, 0 Item, 5 Int, 1 seq, 0 CollectionItem expect 1

-------------------------------------------------------------------------------
-- 7. キャラクター・持ち物・状態
-------------------------------------------------------------------------------

/** INV-04 と INV-05 から、1つの品を装備しているのは1人の1か所だけ */
check equippedInOnePlace {
  all g: Game | inv04[g] and inv05[g] implies
    all i: Item | lone { c: Character, s: EquipSlot | c -> s -> i in g.equipped }
} for 4 but 2 Room, 2 Floor, 2 Depth, 2 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 0 KeyItem, 0 OneTimeEvent, 1 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 2 Game, 5 Int, 7 seq, 0 CollectionItem expect 0

/** パーティにいない者だけを削除するので（REQ-154）、INV-02 は保たれる */
check deleteKeepsInv02 {
  all g, g2: Game, c: Character | inv02[g] and deleteCharacter[g, g2, c] implies inv02[g2]
} for 4 but 2 Room, 2 Floor, 2 Depth, 2 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 0 KeyItem, 0 OneTimeEvent, 1 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 2 Game, 5 Int, 7 seq, 0 CollectionItem expect 0

/** 到着先が塞がっていても、同じ区画の空きマスに着くので（REQ-158）、INV-15 は保たれる */
check arrivalKeepsInv15 {
  all g, g2: Game, c: Cell | inv15[g] and arriveAt[g, g2, c]
      and some c.area and dungeonOf[c.area] = g.dungeon implies inv15[g2]
} for 4 but 2 Room, 2 Floor, 2 Depth, 2 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 0 KeyItem, 0 OneTimeEvent, 1 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 2 Game, 5 Int, 7 seq, 0 CollectionItem expect 0
run arrivalOnOccupiedCell {
  some g, g2: Game, c: Cell | stateInvariants[g] and stateInvariants[g2] and g.mode = Camp
    and arriveAt[g, g2, c] and c in MonsterParty.(g.monsterAt)
} for 4 but 2 Room, 2 Floor, 2 Depth, 2 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 0 KeyItem, 0 OneTimeEvent, 1 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 2 Game, 5 Int, 7 seq, 0 CollectionItem expect 1

/** どこへ着く場合も、着く先は同じ区画の中で必ず決まる（INV-15 と REQ-164 の「空きマスが1つ以上」による） */
check arrivalAlwaysDecided {
  all g: Game, c: Cell | inv15[g] and some c.area and dungeonOf[c.area] = g.dungeon implies
    some freeCells[g] & area.(areaOf[c.area])
} for 4 but 2 Room, 2 Floor, 2 Depth, 2 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 0 KeyItem, 0 OneTimeEvent, 1 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 2 Game, 5 Int, 7 seq, 0 CollectionItem expect 0
/** 必要性: 「空きマスが1つ以上」がないと、着く区画が満員で着く先が決まらない */
check needs_req164 {
  all g: Game, c: Cell | some g.position and g.position not in MonsterParty.(g.monsterAt)
      and (all c2: Cell | lone (g.monsterAt).c2) and some c.area and dungeonOf[c.area] = g.dungeon implies
    some freeCells[g] & area.(areaOf[c.area])
} for 4 but 2 Room, 2 Floor, 2 Depth, 2 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 0 KeyItem, 0 OneTimeEvent, 1 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 2 Game, 5 Int, 7 seq, 0 CollectionItem expect 1
/** 「空きマス」にパーティ自身のマスを数えない読み方では、残り1マスの区画に着いただけで INV-15 が破れる */
check draft_freeCellExcludesParty {
  all g, g2: Game, c: Cell | inv15[g] and arriveAt[g, g2, c] and some c.area and dungeonOf[c.area] = g.dungeon
      and (all r: roomsOf[g.dungeon] | some (freeCells[g] - g.position) & area.(areaOf[r])) implies
    all r: roomsOf[g.dungeon] | some (freeCells[g2] - g2.position) & area.(areaOf[r])
} for 4 but 2 Room, 2 Floor, 2 Depth, 2 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 0 KeyItem, 0 OneTimeEvent, 1 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 2 Game, 5 Int, 7 seq, 0 CollectionItem expect 1

/** 友好的な相手と戦い始めても、INV-28 と INV-16 の「全て Hostile」は保たれる */
check startCombatKeepsInv28 {
  all g, g2: Game, p: MonsterParty | stateInvariants[g] and startCombat[g, g2, p] implies
    inv28[g2] and g2.participants.(g2.monsterMode) in Hostile
} for 4 but 2 Room, 2 Floor, 2 Depth, 2 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 0 KeyItem, 0 OneTimeEvent, 1 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 2 Game, 5 Int, 7 seq, 0 CollectionItem expect 0
run fightFriendlyExample {
  some disj g, g2: Game, p: MonsterParty |
    stateInvariants[g] and stateInvariants[g2] and startCombat[g, g2, p] and p in g.friendly
} for 4 but 2 Room, 2 Floor, 2 Depth, 2 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 0 KeyItem, 0 OneTimeEvent, 1 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 2 Game, 5 Int, 7 seq, 0 CollectionItem expect 1

/** 戦闘の終わり（LeaveCombat）は、キャラクターと状態の全ての不変条件を保つ */
check leaveCombatKeepsInvariants {
  all g, g2: Game | stateInvariants[g] and leaveCombat[g, g2] implies stateInvariants[g2]
} for 4 but 2 Room, 2 Floor, 2 Depth, 2 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 0 KeyItem, 0 OneTimeEvent, 1 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 2 Game, 5 Int, 7 seq, 0 CollectionItem expect 0

/** 友好的だった相手が生き残れば友好的に戻り、ほかの友好的な相手は変わらない（REQ-159）。モードは IdleWandering、全員眠っていれば IdleAsleep（REQ-171） */
check friendlinessIsRestored {
  all g, g2: Game | stateInvariants[g] and leaveCombat[g, g2] implies {
    all p: g.wasFriendly & g2.monsters | p in g2.friendly
      and p.(g2.monsterMode) = (p in allAsleep[g] implies IdleAsleep else IdleWandering)
    g.friendly in g2.friendly
    g2.friendly in g.friendly + g.wasFriendly
  }
} for 4 but 2 Room, 2 Floor, 2 Depth, 2 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 0 KeyItem, 0 OneTimeEvent, 1 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 2 Game, 5 Int, 7 seq, 0 CollectionItem expect 0

/** 戦闘を抜けた後、参加していた相手が「全員眠っているのに Hostile か IdleWandering」にはならない（REQ-171） */
check noAwakeModeWhileAsleep {
  all g, g2: Game | stateInvariants[g] and leaveCombat[g, g2] implies
    all p: g.participants & g2.monsters & allAsleep[g2] | p.(g2.monsterMode) = IdleAsleep
} for 4 but 2 Room, 2 Floor, 2 Depth, 2 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 0 KeyItem, 0 OneTimeEvent, 1 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 2 Game, 5 Int, 7 seq, 0 CollectionItem expect 0

/** その前提が空でないこと: 全員眠っている敵対的な相手と、起きている友好的だった相手を残して抜ける */
run leaveAsleepExample {
  some disj g, g2: Game | stateInvariants[g] and leaveCombat[g, g2]
    and some g.participants & g2.monsters & allAsleep[g2] - g.wasFriendly
    and some (g.wasFriendly & g2.monsters) - allAsleep[g2]
} for 4 but 2 Room, 2 Floor, 2 Depth, 2 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 0 KeyItem, 0 OneTimeEvent, 1 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 2 Game, 5 Int, 7 seq, 0 CollectionItem expect 1

/** 前の check の前提が空でないこと: 友好的だった相手が生きたまま、召喚と隠れた者がいる戦闘を抜ける */
run leaveCombatExample {
  some disj g, g2: Game | stateInvariants[g] and leaveCombat[g, g2] and some g.wasFriendly & g2.monsters
    and some g.hiddenCharacters and some g.summoned and some g.activeEffects
} for 4 but 2 Room, 2 Floor, 2 Depth, 2 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 0 KeyItem, 0 OneTimeEvent, 1 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 2 Game, 5 Int, 7 seq, 0 CollectionItem expect 1

/** ラウンドの開始時（INV-16）には、全滅していない。「生存者」の用語が一致した */
check inv16MeansNotWiped {
  all g: Game | inv16[g] and g.mode = Combat implies not wiped[g]
} for 4 but 2 Room, 2 Floor, 2 Depth, 2 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 Analysis, 0 KeyItem, 0 OneTimeEvent, 1 WarpDestination, 0 WarpRegistration, 1 ScenarioGoal, 1 Scenario, 1 Dungeon, 2 Game, 5 Int, 7 seq, 0 CollectionItem expect 0

-------------------------------------------------------------------------------
-- 8. 階数 1〜10 と小さな依頼（INV-07、INV-37、INV-38。Issue #144）
-------------------------------------------------------------------------------

/** シナリオを作るときに守る規則。形状の合否（REQ-33、validShape）には含まれない [REQ-103][REQ-294] */
pred sizeRules[g: Game] { inv07[g] and inv37[g] and inv38[g] and inv39[g] }

/** 境界: 10階は許され、11階は許されない */
run floorCountBoundary {
  some g: Game | inv07[g] and #g.dungeon.floors = 10
} for 1 but 10 Depth, 10 Floor, 10 Room, 0 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 KeyItem, 0 OneTimeEvent, 0 CollectionItem, 0 WarpDestination, 0 WarpRegistration, 1 Dungeon, 1 Game, 0 Analysis, 0 StateAnalysis, 1 ScenarioGoal, 1 Scenario, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation expect 1
run floorCountOverflow {
  some g: Game | inv07[g] and #g.dungeon.floors = 11
} for 1 but 11 Depth, 11 Floor, 11 Room, 0 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 KeyItem, 0 OneTimeEvent, 0 CollectionItem, 0 WarpDestination, 0 WarpRegistration, 1 Dungeon, 1 Game, 0 Analysis, 0 StateAnalysis, 1 ScenarioGoal, 1 Scenario, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation expect 0

/** 1階だけのダンジョンが、全ての妥当性を満たす（目的の場所がある依頼）。
 *  入口とは別の部屋に目的の場所があり、隠しドアと、目的に必要なキーアイテムとイベントA がある */
run oneFloorIsValid {
  some g: Game {
    sizeRules[g] and validShape[g] and activeState[g] and req145[g] and no owned[g]
    g.scenario in MinorScenario and not isCollection[g]
    one g.dungeon.floors and #roomsOf[g.dungeon] >= 3
    g.dungeon.goalAt != g.dungeon.entrance
    some g.scenario.goal.goalNeeds & KeyItem and some g.scenario.goal.goalNeeds & OneTimeEvent
    some HiddenDoor and some Corridor
  }
} for 4 but 4 Room, 1 Floor, 1 Depth, 4 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 1 KeyItem, 1 OneTimeEvent, 0 CollectionItem, 1 WarpDestination, 1 WarpRegistration, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 1 ScenarioGoal, 1 Scenario, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation expect 1

/** 1階だけなら、INV-37 により通行条件は1つもない */
check oneFloorHasNoCondition {
  all g: Game | inv07[g] and inv37[g] and one g.dungeon.floors implies
    no g.scenario.conditions and no conditionsIn[g.dungeon]
} for 4 but 4 Room, 1 Floor, 1 Depth, 4 Link, 0 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 0 CollectionItem, 1 WarpDestination, 1 WarpRegistration, 1 Dungeon, 1 Game, 0 Analysis, 0 StateAnalysis, 1 ScenarioGoal, 1 Scenario, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation expect 0
/** 必要性: 形状の合否だけでは、条件のある1階だけの形状も合格する。シナリオを作るときに INV-37 を守る（REQ-103、REQ-311） */
check needs_inv37OnOneFloor {
  all g: Game | inv07[g] and validShape[g] and activeState[g] and one g.dungeon.floors implies no conditionsIn[g.dungeon]
} for 4 but 4 Room, 1 Floor, 1 Depth, 4 Link, 0 Elevator, 1 PassageCondition, 2 ConditionSet, 1 KeyItem, 1 OneTimeEvent, 0 CollectionItem, 1 WarpDestination, 1 WarpRegistration, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 1 ScenarioGoal, 1 Scenario, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation expect 1

/** 1階だけで条件もなければ、全ての部屋に行けるだけで、帰還と飛び越しの規則は全て成り立つ。
 *  別の階を通らないと行けない部屋（REQ-28）はできない */
check oneFloorNeedsOnlyInv08 {
  all g: Game | inv07[g] and inv37[g] and one g.dungeon.floors and inv08[g] implies {
    inv09[g] and inv24[g] and req123[g] and req124[g] and req157[g]
    not req28[g]
  }
} for 4 but 4 Room, 1 Floor, 1 Depth, 5 Link, 1 Elevator, 1 PassageCondition, 2 ConditionSet, 1 KeyItem, 1 OneTimeEvent, 1 CollectionItem, 1 WarpDestination, 1 WarpRegistration, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 1 ScenarioGoal, 1 Scenario, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation expect 0

/** 2階以上: 通行条件を上限（階数 - 1）まで付けた妥当な例。2階で1つ、3階で2つ。どちらの条件もこれから達成する */
run twoFloorsOneCondition {
  some g: Game {
    sizeRules[g] and validShape[g] and activeState[g] and req145[g] and no owned[g] and no g.achieved
    #g.dungeon.floors = 2 and #pendingConditions[g] = 1
  }
} for 4 but 5 Room, 2 Floor, 2 Depth, 6 Link, 0 Elevator, 1 PassageCondition, 2 ConditionSet, 1 KeyItem, 1 OneTimeEvent, 0 CollectionItem, 0 WarpDestination, 0 WarpRegistration, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 1 ScenarioGoal, 1 Scenario, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation expect 1
run threeFloorsTwoConditions {
  some g: Game {
    sizeRules[g] and validShape[g] and activeState[g] and req145[g] and no owned[g] and no g.achieved
    #g.dungeon.floors = 3 and #pendingConditions[g] = 2
  }
} for 4 but 5 Room, 3 Floor, 3 Depth, 7 Link, 0 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 0 CollectionItem, 1 WarpDestination, 1 WarpRegistration, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 1 ScenarioGoal, 1 Scenario, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation expect 1
/** 境界: 2階に2つは許されない */
run inv37Overflow {
  some g: Game | inv07[g] and inv37[g] and #g.dungeon.floors = 2 and #g.scenario.conditions = 2
} for 4 but 3 Room, 2 Floor, 2 Depth, 2 Link, 0 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 0 OneTimeEvent, 0 CollectionItem, 0 WarpDestination, 0 WarpRegistration, 1 Dungeon, 1 Game, 0 Analysis, 0 StateAnalysis, 1 ScenarioGoal, 1 Scenario, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation expect 0

/** ワープ先を持たない小さな依頼にも、妥当な形状がある。小さな依頼の最も深い4階で、条件は2つ */
run minorWithoutWarpIsValid {
  some g: Game {
    sizeRules[g] and validShape[g] and activeState[g] and req145[g] and no owned[g] and no g.achieved
    g.scenario in MinorScenario and not isCollection[g]
    #g.dungeon.floors = 4 and #pendingConditions[g] = 2
    g.dungeon.goalAt != g.dungeon.entrance
  }
} for 4 but 5 Room, 4 Floor, 4 Depth, 8 Link, 0 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 0 OneTimeEvent, 0 CollectionItem, 1 WarpDestination, 1 WarpRegistration, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 1 ScenarioGoal, 1 Scenario, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation expect 1

/** INV-38 から REQ-294 が従う。REQ-156 とも食い違わない（置くべきワープ先がない） */
check inv38GivesReq294 {
  all g: Game | inv38[g] implies req294[g] and (g.scenario in MinorScenario implies req156[g] and no g.registeredWarps)
} for 4 but 4 Room, 2 Floor, 2 Depth, 4 Link, 1 Elevator, 1 PassageCondition, 2 ConditionSet, 1 KeyItem, 1 OneTimeEvent, 0 CollectionItem, 2 WarpDestination, 2 WarpRegistration, 1 Dungeon, 1 Game, 0 Analysis, 0 StateAnalysis, 1 ScenarioGoal, 1 Scenario, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation expect 0
/** 必要性: 形状の合否（REQ-33）だけでは INV-38 を守れない。ワープ先のある小さな依頼も合格するので、
 *  シナリオを作るときに守る（REQ-294） */
check needs_inv38 {
  all g: Game | inv07[g] and inv37[g] and inv39[g] and validShape[g] and activeState[g] implies inv38[g]
} for 4 but 4 Room, 2 Floor, 2 Depth, 5 Link, 0 Elevator, 1 PassageCondition, 2 ConditionSet, 1 KeyItem, 1 OneTimeEvent, 0 CollectionItem, 1 WarpDestination, 1 WarpRegistration, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 1 ScenarioGoal, 1 Scenario, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation expect 1

-------------------------------------------------------------------------------
-- 9. 収集品（INV-10、INV-11、INV-26、INV-39、REQ-155、REQ-291。Issue #144）
-------------------------------------------------------------------------------

/** 1階だけの収集の依頼: 収集品が3個で、1個は入手済み。目的の場所はない */
run oneFloorCollection {
  some g: Game {
    sizeRules[g] and validShape[g] and activeState[g] and req145[g]
    g.scenario in MinorScenario and one g.dungeon.floors and no g.dungeon.goalAt
    #g.scenario.collectionItems = 3 and one g.heldCollectionItems
    #CollectionItem.(g.dungeon.collectionItemAt) = 2
  }
} for 4 but 4 Room, 1 Floor, 1 Depth, 4 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 KeyItem, 0 OneTimeEvent, 3 CollectionItem, 0 WarpDestination, 0 WarpRegistration, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 1 ScenarioGoal, 1 Scenario, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation expect 1

/** 通行条件の先に収集品がある収集の依頼も、妥当な形状を持つ */
run collectionBehindCondition {
  some g: Game, k: CollectionItem {
    sizeRules[g] and validShape[g] and activeState[g] and req145[g] and no owned[g] and no g.achieved
    #g.dungeon.floors = 2 and #g.scenario.collectionItems = 2 and no g.dungeon.goalAt
    some c: pendingConditions[g] |
      sitesOf[g.dungeon, k] not in solveFrom[g, none, PassageCondition - c, g.dungeon.entrance]
  }
} for 4 but 4 Room, 2 Floor, 2 Depth, 5 Link, 0 Elevator, 1 PassageCondition, 2 ConditionSet, 1 KeyItem, 0 OneTimeEvent, 2 CollectionItem, 0 WarpDestination, 0 WarpRegistration, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 1 ScenarioGoal, 1 Scenario, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation expect 1

/** 収集の依頼では、目的の場所がなくても、INV-08 と INV-09 と REQ-155 から INV-10 が成り立つ */
check inv10ForCollection {
  all g: Game | isCollection[g] and inv08[g] and inv09[g] and req155[g]
      and converged[g, owned[g], g.dungeon.entrance] implies inv10[g]
} for 4 but 4 Room, 2 Floor, 2 Depth, 5 Link, 1 Elevator, 2 PassageCondition, 4 ConditionSet, 2 KeyItem, 1 OneTimeEvent, 2 CollectionItem, 0 WarpDestination, 0 WarpRegistration, 1 Dungeon, 1 Game, 0 Analysis, 0 StateAnalysis, 1 ScenarioGoal, 1 Scenario, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation expect 0
/** 必要性: REQ-155 が収集品を含まないと、残りの収集品が置かれず、目的を果たせない */
check needs_req155ForCollection {
  all g: Game | isCollection[g] and inv08[g] and inv09[g] and activeState[g]
      and (all k: g.scenario.keyItems - owned[g] | one sitesOf[g.dungeon, k]) implies inv10[g]
} for 4 but 4 Room, 2 Floor, 2 Depth, 4 Link, 0 Elevator, 1 PassageCondition, 2 ConditionSet, 1 KeyItem, 1 OneTimeEvent, 2 CollectionItem, 0 WarpDestination, 0 WarpRegistration, 1 Dungeon, 1 Game, 0 Analysis, 0 StateAnalysis, 1 ScenarioGoal, 1 Scenario, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation expect 1

/** 作り直しても、手に入れた収集品はなくならず、もう一度置かれることもなく、残りには場所がある */
check regenerationKeepsCollection {
  all g, g2: Game | inv11[g, g2] and req155[g2] implies {
    inv26[g, g2]
    no g2.dungeon.collectionItemAt[g.heldCollectionItems]
    all k: g.scenario.collectionItems - g.heldCollectionItems | one g2.dungeon.collectionItemAt[k]
  }
} for 4 but 4 Room, 4 Floor, 2 Depth, 4 Link, 0 Elevator, 1 PassageCondition, 2 ConditionSet, 1 KeyItem, 1 OneTimeEvent, 3 CollectionItem, 1 WarpDestination, 1 WarpRegistration, 2 Dungeon, 2 Game, 0 Analysis, 0 StateAnalysis, 1 ScenarioGoal, 1 Scenario, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation expect 0
/** 前提が空でないこと: 一部を集めて街に戻り、作り直した形状でも目的を果たせる */
run collectionRegenerationExample {
  some disj g, g2: Game {
    g.dungeon != g2.dungeon and inv11[g, g2] and inv26[g, g2]
    all x: g + g2 | sizeRules[x] and validShape[x] and activeState[x] and req145[x]
    some g.heldCollectionItems and some g.scenario.collectionItems - g.heldCollectionItems
  }
} for 4 but 4 Room, 2 Floor, 1 Depth, 2 Link, 0 Elevator, 0 PassageCondition, 1 ConditionSet, 0 KeyItem, 0 OneTimeEvent, 3 CollectionItem, 0 WarpDestination, 0 WarpRegistration, 2 Dungeon, 2 Game, exactly 2 Analysis, exactly 2 StateAnalysis, 1 ScenarioGoal, 1 Scenario, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation expect 1

/** 必要性: 合否の規則は INV-39 を調べない。収集品を通行条件に使っても合格するので、シナリオを作るときに守る */
check needs_inv39 {
  all g: Game | inv07[g] and inv37[g] and inv38[g] and validShape[g] and activeState[g] implies inv39[g]
} for 4 but 4 Room, 2 Floor, 2 Depth, 5 Link, 0 Elevator, 1 PassageCondition, 2 ConditionSet, 1 KeyItem, 0 OneTimeEvent, 2 CollectionItem, 0 WarpDestination, 0 WarpRegistration, 1 Dungeon, 1 Game, exactly 1 Analysis, exactly 1 StateAnalysis, 1 ScenarioGoal, 1 Scenario, 0 Cell, 5 Int, 1 seq, 0 Character, 0 Item, 0 Chest, 0 EquipSlot, 0 MonsterParty, 0 MonsterGroup, 0 ActiveEffect, 0 Letter, 0 Formation expect 1
