import type { Dungeon, Floor } from '../generated/save-data.ts'
import { itemAt } from './arrays.ts'
import type { Cell } from './cells.ts'
import { rollDice, type Dice } from './dice.ts'
import type { DungeonContext } from './result.ts'
import { rowOf, type Tables } from './tables.ts'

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

/** その階の宝箱の段階。最上階は最も浅い段階、最下階は最も深い段階とし、間を均等に割り当てる */
export function tierAt(depth: number, floorCount: number, { treasures }: Tables): ChestTier {
  const progress = floorCount > 1 ? (depth - 1) / (floorCount - 1) : 0
  return itemAt(treasures.chests, Math.round(progress * (treasures.chests.length - 1)))
}

/** 罠と中身を抽選する */
export function rollContents(
  { trapKinds, gold, items }: ChestTier,
  { tables, dice }: { readonly tables: Tables; readonly dice: Dice },
): ChestContents {
  const { treasures } = tables
  const kind = dice.pick(
    { kind: 'ChestTrapKind' },
    trapKinds.map((id) => rowOf(treasures.trapKinds, id)).filter(({ traps }) => !traps.some(isAlarm(tables))),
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

/** 警報は、呼び寄せるモンスターを置けるようになるまで選ばない（Issue #7） */
const isAlarm =
  ({ traps }: Tables) =>
  (id: string): boolean =>
    rowOf(traps.chestTraps, id).effect === 'Alarm'

/** 部屋の床で、ほかに何もなく、どこからも着かないマス。1マスに2つの物が重ならないようにする（REQ-176） */
function freeCells({ floors, elevators, warpPoints, goalAt }: Dungeon, floor: Floor): Cell[] {
  const { depth, terrain, stairs, traps, items, keyItems, oneTimeEvents, repeatableEvents, monsters } = floor
  const positions = [
    goalAt,
    ...warpPoints.map(({ position }) => position),
    ...elevators.flatMap(({ stops }) => stops.map(({ position }) => position)),
    ...floors.flatMap((other) => other.traps.flatMap(({ dropsTo }) => dropsTo ?? [])),
  ].filter((position) => position.depth === depth)
  const things: readonly Cell[][] = [
    ...[stairs, traps, items, keyItems, oneTimeEvents, repeatableEvents, monsters],
    positions,
  ]
  const used = new Set(things.flat().map(({ x, y }) => `${x},${y}`))
  return terrain.flatMap((row, y) =>
    Array.from(row).flatMap((cell, x) => (cell === '.' && !used.has(`${x},${y}`) ? [{ x, y }] : [])),
  )
}
