import type { Rules } from '../generated/rules.ts'
import type { Dungeon, Scenario } from '../generated/save-data.ts'
import { createBoard } from './board.ts'
import { connectFloors } from './connection.ts'
import type { Dice } from './dice.ts'
import type { DeepReadonly } from './game.ts'
import { judgeDungeon } from './judgement.ts'
import { layFloor } from './layout.ts'
import { placeScenario } from './placement.ts'

// ダンジョンの形状を作る。手順は docs/design/dungeon-generation.md

interface Context {
  readonly rules: DeepReadonly<Rules>
  readonly dice: Dice
}

/** シナリオの今の状態に合う形状を作る（REQ-26, 27, 33）。モンスター・罠・宝箱はまだ置かない */
export function createDungeon(scenario: DeepReadonly<Scenario>, context: Context): Dungeon {
  const { generation, floor } = context.rules
  // 1つの条件を、別々の階の間の下り階段に付けられること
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
  return build(scenario, context, ['Stairs', 'Doors'])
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
  return build(scenario, { ...context, rules: plain }, ['Stairs'])
}

function build(
  scenario: DeepReadonly<Scenario>,
  { rules, dice }: Context,
  gateKinds: Parameters<typeof placeScenario>[1]['gateKinds'],
): Dungeon | undefined {
  const layouts = Array.from({ length: scenario.floorCount }, (_, i) => layFloor(i + 1, rules, dice))
  const board = createBoard(layouts, dice)
  const connections = connectFloors(layouts, rules, dice, board)
  const dungeon = placeScenario(scenario, { layouts, connections, board, rules, dice, gateKinds })
  return dungeon && judgeDungeon(dungeon, scenario) === null ? dungeon : undefined
}
