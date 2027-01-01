import type { Dungeon, Floor } from '../generated/save-data.ts'
import type { Dice } from './dice.ts'
import type { DungeonContext } from './result.ts'
import { strengthAt, type Graded } from './strength.ts'
import type { Tables } from './tables.ts'
import { tierAt } from './treasure.ts'
import { freeCells } from './vacancy.ts'

// 階の床に置く消耗品（T-13 の floorItems。REQ-258）

type Supply = Tables['treasures']['floorItems'][number]

/** 合否判定に合格した形状に、最後に置く。通り道をふさがないので、合否に影響しない */
export function placeFloorItems(dungeon: Dungeon, graded: Graded, context: DungeonContext): Dungeon {
  const { rules, tables, dice } = context
  let { nextId } = context
  const floors = dungeon.floors.map((floor): Floor => {
    const supply = supplyFor(strengthAt(graded, floor.depth), tables)
    let free = freeCells(dungeon, floor)
    const count = dice.roll({ kind: 'FloorItemCount' }, 0, rules.placement.maxFloorItems)
    const items: Floor['items'] = []
    while (items.length < count && free.length > 0) {
      const cell = dice.pick({ kind: 'FloorItemCell' }, free)
      free = free.filter((other) => other !== cell)
      items.push({
        x: cell.x,
        y: cell.y,
        item: { id: nextId++, ...rollItem(supply, dice), curseKnown: false },
      })
    }
    return { ...floor, items }
  })
  return { ...dungeon, floors }
}

/** その強さ（strength.ts）の階の床に置く品。対応は、宝箱の段階と同じ */
export function supplyFor(strength: number, tables: Tables): Supply {
  const { id } = tierAt(strength, tables)
  const supply = tables.treasures.floorItems.find(({ tiers }) => tiers.includes(id))
  if (!supply) throw new Error(`${id} に、床の品の行がない`)
  return supply
}

function rollItem({ id, kinds }: Supply, dice: Dice): { definitionId: string; quantity: number } {
  let left = dice.roll({ kind: 'FloorItemKind' }, 1, 100)
  for (const { percent, items, quantity } of kinds) {
    left -= percent
    if (left > 0) continue
    return {
      definitionId: dice.pick({ kind: 'FloorItem' }, items),
      quantity: dice.roll({ kind: 'FloorItemQuantity' }, quantity.min, quantity.max),
    }
  }
  throw new Error(`${id} の割合の合計が 100 でない`)
}
