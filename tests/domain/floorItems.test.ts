import { describe, expect, test } from 'vitest'
import { placeFloorItems, supplyFor } from '../../src/domain/floorItems.ts'
import { createDice } from '../../src/domain/dice.ts'
import type { Dungeon } from '../../src/generated/save-data.ts'
import { always, chain, create, passed } from './generated.ts'
import { queuedDice, rules, tables } from './games.ts'
import { commissionOf } from './commissions.ts'
import { spread } from './seeds.ts'

// REQ-258: 階の床に置く消耗品（Issue #129 の決定）

/** その階の、床の品のほかの物とモンスターと、着く先のマス */
function othersOn(dungeon: Dungeon, depth: number): Set<string> {
  const found = new Set<string>()
  const visit = (value: unknown, owner: number | null): void => {
    if (typeof value !== 'object' || value === null) return
    const at = 'depth' in value && typeof value.depth === 'number' ? value.depth : owner
    if ('x' in value && 'y' in value && at === depth) found.add(`${String(value.x)},${String(value.y)}`)
    for (const [name, child] of Object.entries(value)) if (name !== 'items') visit(child, at)
  }
  visit(dungeon, null)
  return found
}
/** 地形だけを変えた、品のない形状 */
function bare(edit: (row: string) => string = (row) => row): Dungeon {
  const [shape] = passed(chain, {}, 1)
  if (!shape) throw new Error('形状がない')
  return { ...shape, floors: shape.floors.map((floor) => ({ ...floor, terrain: floor.terrain.map(edit) })) }
}

describe('REQ-258: 床の品の配置', () => {
  test('部屋の床に置く。ほかの物ともモンスターとも、品どうしとも重ならない', async () => {
    await always((dungeon) => {
      for (const { depth, terrain, items } of dungeon.floors) {
        const others = othersOn(dungeon, depth)
        const cells = items.map(({ x, y }) => `${x},${y}`)
        expect(new Set(cells).size).toBe(cells.length)
        for (const cell of cells) expect(others.has(cell), cell).toBe(false)
        for (const { x, y } of items) expect(terrain[y]?.[x]).toBe('.')
      }
    })
  })
  test('どの階も、0 個から最多の 3 個までのどれかになる', () => {
    const floors = spread.slice(0, 60).flatMap((seed) => create(chain, seed).floors)
    for (let depth = 1; depth <= chain.floorCount; depth++) {
      const counts = floors.filter((floor) => floor.depth === depth).map(({ items }) => items.length)
      expect([...new Set(counts)].sort(), `${depth} 階`).toEqual([0, 1, 2, 3])
    }
  })
  test('空いたマスがなければ、置かない', () => {
    const full = bare((row) => row.replaceAll('.', '#'))
    const placed = placeFloorItems(full, chain, { rules, tables, dice: createDice([1, 2, 3, 4]), nextId: 1 })
    expect(placed.floors.flatMap(({ items }) => items)).toEqual([])
  })
  test('種類の割合で選び、弾は 5〜10 本の束にする。番号は nextId から付ける', () => {
    const shape = bare()
    const dungeon = { ...shape, floors: shape.floors.slice(0, 1) }
    const { dice, asked, unused } = queuedDice({
      FloorItemCount: [3],
      FloorItemCell: [0, 0, 0],
      // 矢は 1〜30、太矢は 31〜40、ダーツは 41〜55、治療の薬は 56〜70
      FloorItemKind: [30, 55, 56],
      FloorItem: [0, 0, 0],
      FloorItemQuantity: [5, 10, 1],
    })
    const [floor] = placeFloorItems(dungeon, chain, { rules, tables, dice, nextId: 700 }).floors
    expect(floor?.items.map(({ item }) => item)).toEqual([
      { id: 700, definitionId: 'arrow', quantity: 5, curseKnown: false },
      { id: 701, definitionId: 'dart', quantity: 10, curseKnown: false },
      { id: 702, definitionId: 'dios-potion', quantity: 1, curseKnown: false },
    ])
    expect(unused()).toBe(0)
    expect(asked[0]).toEqual(['FloorItemCount', 0, 3])
    expect(asked).toContainEqual(['FloorItemKind', 1, 100])
    expect(asked).toContainEqual(['FloorItemQuantity', 5, 10])
  })
})

describe('T-13: 階と床の品の対応', () => {
  test('強さが 4 までが浅い階、7 までが中ほど', () => {
    expect(Array.from({ length: 10 }, (_, i) => supplyFor(i + 1, tables).id)).toEqual([
      ...Array<string>(4).fill('shallow'),
      ...Array<string>(3).fill('middle'),
      ...Array<string>(3).fill('deep'),
    ])
  })
  test('REQ-293: 置く品は、階数ではなく、依頼の強さの範囲で決まる', () => {
    const kinds = (shallowest: number, deepest: number) => {
      const commission = commissionOf('herbs', { strengthRange: { shallowest, deepest } })
      const { dice } = queuedDice({
        ...{ FloorItemCount: [1, 1], FloorItemCell: [0, 0], FloorItemKind: [56, 56] },
        ...{ FloorItem: [0, 0], FloorItemQuantity: [1, 1] },
      })
      const shape = bare()
      const two = { ...shape, floors: shape.floors.slice(0, 2) }
      const scenario = { ...chain, floorCount: 2, commission }
      const { floors } = placeFloorItems(two, scenario, { rules, tables, dice, nextId: 1 })
      return floors.map(({ items }) => items[0]?.item.definitionId)
    }
    expect(kinds(1, 10)).toEqual(['dios-potion', 'katino-scroll'])
    expect(kinds(6, 6)).toEqual(['latumofis-potion', 'latumofis-potion'])
  })
})
