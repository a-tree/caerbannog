import type { Rules } from '../generated/rules.ts'
import type { Dungeon, Scenario } from '../generated/save-data.ts'
import { createBoard } from './board.ts'
import { connectFloors } from './connection.ts'
import { placeFloorItems } from './floorItems.ts'
import type { DeepReadonly } from './game.ts'
import { judgeDungeon } from './judgement.ts'
import { layFloor } from './layout.ts'
import { placeMonsters } from './monsters.ts'
import { placeScenario } from './placement.ts'
import { nextIdAfter } from './renewal.ts'
import type { DungeonContext } from './result.ts'
import { placeChests } from './treasure.ts'

// ダンジョンの形状を作る。手順は docs/design/dungeon-generation.md

type Context = Omit<DungeonContext, 'nextId'>

/** シナリオの今の状態に合う形状を作る（REQ-26, 27, 33）。宝箱、モンスター、床の品は、合格した形状に最後に置く */
export function createDungeon(scenario: DeepReadonly<Scenario>, context: DungeonContext): Dungeon {
  const furnished = placeChests(createShape(scenario, context), context)
  const inhabited = placeMonsters(furnished, scenario, {
    ...context,
    nextId: nextIdAfter(furnished, context.nextId),
  })
  return placeFloorItems(inhabited, { ...context, nextId: nextIdAfter(inhabited, context.nextId) })
}

function createShape(scenario: DeepReadonly<Scenario>, context: Context): Dungeon {
  const { generation, floor } = context.rules
  // 条件は、それぞれ別の階の間の下り階段に付ける。階が最も少ないときの、階の間の数を超えられない
  if (generation.maxConditions >= floor.minCount) {
    throw new Error('rules.json の maxConditions が、階の間の数より多い')
  }
  for (let attempt = 0; attempt < generation.maxAttempts; attempt++) {
    const dungeon = buildDungeon(scenario, context)
    if (dungeon) return dungeon
  }
  const dungeon = buildSimpleDungeon(scenario, context)
  if (!dungeon) throw new Error('単純な形状が、合否判定に合格しない')
  return dungeon
}

/** 形状を1回だけ作る。置ききれないか、合否判定に合格しなければ undefined */
export function buildDungeon(scenario: DeepReadonly<Scenario>, context: Context): Dungeon | undefined {
  return judged(scenario, assembleDungeon(scenario, context))
}

/** 必ず合格する、単純な形状。どの移動も逆にたどれ、条件は下り階段だけに付く */
function buildSimpleDungeon(scenario: DeepReadonly<Scenario>, context: Context): Dungeon | undefined {
  const { rules } = context
  const plain: DeepReadonly<Rules> = {
    ...rules,
    // 階を分けず、道だけの升目も作らないので、どの階にも広さが十分にある
    layout: { ...rules.layout, splitPercent: 0, junctionPercent: 0 },
    connection: { ...rules.connection, extraStairsPercent: 0, maxElevators: 0, pitfallPercent: 0 },
    placement: { ...rules.placement, townWarpPercent: 0 },
  }
  return judged(scenario, assembleDungeon(scenario, { ...context, rules: plain }, false))
}

function judged(scenario: DeepReadonly<Scenario>, dungeon: Dungeon | undefined): Dungeon | undefined {
  return dungeon && judgeDungeon(dungeon, scenario) === null ? dungeon : undefined
}

/** 合否を調べずに、形状を1回だけ作る。置ききれなければ undefined */
export function assembleDungeon(
  scenario: DeepReadonly<Scenario>,
  { rules, tables, dice }: Context,
  allowDoorGates = true,
): Dungeon | undefined {
  const layouts = Array.from({ length: scenario.floorCount }, (_, i) => layFloor(i + 1, rules, dice))
  const board = createBoard(layouts, dice)
  const connections = connectFloors(layouts, rules, dice, board)
  return placeScenario(scenario, { layouts, connections, board, rules, tables, dice, allowDoorGates })
}
