import type { Dungeon, Floor } from '../generated/save-data.ts'
import { rollDice, type Dice } from './dice.ts'
import type { DungeonContext } from './result.ts'
import { rowForDepth, rowOf, type Tables } from './tables.ts'
import { freeCells } from './vacancy.ts'

// 階に置く宝箱と、その罠と中身（T-13）。戦闘の報酬を作るとき（Issue #10）も、rollContents を使う予定

type ChestTier = Tables['treasures']['chests'][number]
interface ChestContents {
  /** 罠なしなら null */
  readonly trapType: string | null
  readonly gold: number
  /** T-05 の ID */
  readonly items: readonly string[]
}

/** 合否判定に合格した形状に、宝箱を置く（REQ-121）。通り道をふさがないので、合否に影響しない */
export function placeChests(dungeon: Dungeon, context: DungeonContext): Dungeon {
  const { rules, tables, dice } = context
  let { nextId } = context
  const floors = dungeon.floors.map((floor): Floor => {
    const tier = tierAt(floor.depth, dungeon.floors.length, tables)
    let free = freeCells(dungeon, floor)
    const count = dice.roll({ kind: 'ChestCount' }, 0, rules.placement.maxChests)
    const chests: Floor['chests'] = []
    while (chests.length < count && free.length > 0) {
      const cell = dice.pick({ kind: 'ChestCell' }, free)
      free = free.filter((other) => other !== cell)
      const { trapType, gold, items } = rollContents(tier, context)
      chests.push({
        ...cell,
        trap: trapType === null ? null : { trapType, state: 'Hidden' },
        opened: false,
        gold,
        items: items.map((definitionId) => ({ id: nextId++, definitionId, quantity: 1, curseKnown: false })),
      })
    }
    return { ...floor, chests }
  })
  return { ...dungeon, floors }
}

/** その階の宝箱の段階 */
export function tierAt(depth: number, floorCount: number, { treasures }: Tables): ChestTier {
  return rowForDepth(treasures.chests, depth, floorCount)
}

/** 罠と中身を抽選する */
export function rollContents(
  { trapKinds, gold, items }: ChestTier,
  { tables, dice }: { readonly tables: Tables; readonly dice: Dice },
): ChestContents {
  const { treasures } = tables
  const kind = dice.pick(
    { kind: 'ChestTrapKind' },
    trapKinds.map((id) => rowOf(treasures.trapKinds, id)),
  )
  const trapType = kind.traps.length > 0 ? dice.pick({ kind: 'ChestTrap' }, kind.traps) : null
  const sum = rollDice(dice, { kind: 'ChestGold' }, { ...gold, bonus: 0 })
  const multiplier = dice.roll({ kind: 'ChestGoldMultiplier' }, 1, gold.multiplierSides)
  const won = items.filter(({ percent }) => dice.chance({ kind: 'ChestHasItem' }, percent / 100))
  return {
    trapType,
    gold: sum * multiplier * gold.unit,
    items: won.map(({ group }) => dice.pick({ kind: 'ChestItem' }, rowOf(treasures.itemGroups, group).items)),
  }
}
