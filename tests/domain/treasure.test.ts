import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { createDice } from '../../src/domain/dice.ts'
import { createDungeon } from '../../src/domain/generation.ts'
import type { Game } from '../../src/domain/game.ts'
import { returnToTown } from '../../src/domain/homecoming.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { rollContents, placeChests, tierAt } from '../../src/domain/treasure.ts'
import type { Dungeon } from '../../src/generated/save-data.ts'
import { takeCommission } from './commissions.ts'
import { always, chain, create, passed } from './generated.ts'
import { gameIn, queuedDice, rules, tables } from './games.ts'
import { commissionOf } from './commissions.ts'
import { seeds, spread } from './seeds.ts'

const { chests: TIERS, trapKinds, itemGroups } = tables.treasures
const tierOf = (id: string) => {
  const tier = TIERS.find((row) => row.id === id)
  if (!tier) throw new Error(id)
  return tier
}
const itemsIn = (group: string) => itemGroups.find(({ id }) => id === group)?.items ?? []

/** その階の、宝箱のほかの物があるマス。物の種類が増えても漏れないように、x と y を持つ値を全て集める */
function othersOn(dungeon: Dungeon, depth: number): string[] {
  const found: string[] = []
  const visit = (value: unknown, owner: number | null): void => {
    if (typeof value !== 'object' || value === null) return
    const at = 'depth' in value && typeof value.depth === 'number' ? value.depth : owner
    if ('x' in value && 'y' in value && at === depth) found.push(`${String(value.x)},${String(value.y)}`)
    for (const [name, child] of Object.entries(value)) if (name !== 'chests') visit(child, at)
  }
  visit(dungeon, null)
  return found
}

describe('REQ-121: 宝箱の配置（Issue #62 の決定）', () => {
  test('部屋の床に、未開封で置く。ほかの物とも、宝箱どうしとも重ならない', async () => {
    await always((dungeon) => {
      for (const { depth, terrain, chests } of dungeon.floors) {
        const cells = chests.map(({ x, y }) => `${x},${y}`)
        expect(new Set([...othersOn(dungeon, depth), ...cells]).size).toBe(
          new Set(othersOn(dungeon, depth)).size + cells.length,
        )
        for (const { x, y, opened, trap } of chests) {
          expect(terrain[y]?.[x]).toBe('.')
          expect(opened).toBe(false)
          expect(trap?.state ?? 'Hidden').toBe('Hidden')
        }
      }
    })
  })
  test('どの階も、0 個から最多までのどれかになる', () => {
    const floors = spread
      .slice(0, 60)
      .flatMap((seed) => create(chain, seed, { placement: { maxChests: 2 } }).floors)
    for (let depth = 1; depth <= chain.floorCount; depth++) {
      const counts = floors.filter((floor) => floor.depth === depth).map(({ chests }) => chests.length)
      expect([...new Set(counts)].sort(), `${depth} 階`).toEqual([0, 1, 2])
    }
  })
  test('空いたマスがなければ、置かない', () => {
    const [shape] = passed(chain, {}, 1)
    if (!shape) throw new Error('形状がない')
    const full = {
      ...shape,
      floors: shape.floors.map((floor) => ({
        ...floor,
        terrain: floor.terrain.map((row) => row.replaceAll('.', '#')),
      })),
    }
    const placed = placeChests(full, chain, { rules, tables, dice: createDice([1, 2, 3, 4]), nextId: 1 })
    expect(placed.floors.flatMap(({ chests }) => chests)).toEqual([])
  })
})

describe('T-13: 階と中身の対応（Issue #62 の決定）', () => {
  test('段階は、階の強さ（1〜10）と同じ順に並ぶ', () => {
    expect(TIERS.map((_, i) => tierAt(i + 1, tables))).toEqual(TIERS)
  })
  test('REQ-293: 階に置く宝箱の段階は、階数ではなく、依頼の強さの範囲で決まる', () => {
    /** 段階ごとに、お金のダイスの数が違う */
    const golds = (shallowest: number, deepest: number) => {
      const [shape] = passed(chain, {}, 1)
      if (!shape) throw new Error('形状がない')
      const commission = commissionOf('herbs', { strengthRange: { shallowest, deepest } })
      const asked: number[] = []
      const dice = {
        ...createDice([1, 2, 3, 4]),
        chance: () => false,
        roll: ({ kind }: { kind: string }, min: number) => {
          if (kind === 'ChestGold') asked.push(1)
          return kind === 'ChestCount' ? 1 : min
        },
      }
      const scenario = { ...chain, floorCount: 1, commission }
      placeChests({ ...shape, floors: shape.floors.slice(0, 1) }, scenario, {
        ...{ rules, tables, nextId: 1 },
        dice: dice,
      })
      return asked.length
    }
    expect(golds(1, 3)).toBe(tierOf('reward-10').gold.count)
    expect(golds(5, 9)).toBe(tierOf('reward-14').gold.count)
  })
})

describe('T-13: 罠と中身の抽選', () => {
  test('お金は、ダイスの合計 × 倍率 × 単位。品は1つずつ別々に判定する', () => {
    const { dice, asked, unused } = queuedDice({
      ChestTrapKind: [2],
      ChestTrap: [0],
      ChestGold: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      ChestGoldMultiplier: [2],
      ChestHasItem: [true, false, true],
      ChestItem: [0, 1],
    })
    expect(rollContents(tierOf('reward-17'), { tables, dice })).toEqual({
      trapType: 'gas-bomb',
      gold: 55 * 2 * 10,
      items: [itemsIn('fine')[0], itemsIn('rare')[1]],
    })
    expect(unused()).toBe(0)
    expect(asked).toContainEqual(['ChestGoldMultiplier', 1, 2])
    expect(asked.filter(([kind]) => kind === 'ChestHasItem')).toEqual([
      ['ChestHasItem', 1],
      ['ChestHasItem', 0.5],
      ['ChestHasItem', 0.15],
    ])
  })
  test('罠なしも区分の1つで、選ばれたら罠はない', () => {
    const { dice, asked } = queuedDice({
      ChestTrapKind: [0],
      ChestGold: [1, 1],
      ChestGoldMultiplier: [1],
      ChestHasItem: [false],
    })
    expect(rollContents(tierOf('reward-10'), { tables, dice })).toEqual({
      trapType: null,
      gold: 20,
      items: [],
    })
    expect(asked[0]).toEqual(['ChestTrapKind', 3])
  })
  test('REQ-193: 警報も、ほかの区分と同じ確率で選ぶ', () => {
    const { trapKinds: kinds } = tierOf('reward-19')
    const alarm = kinds.findIndex((id) => trapKinds.find((kind) => kind.id === id)?.traps.includes('alarm'))
    const { dice, asked } = queuedDice({
      ChestTrapKind: [alarm],
      ChestTrap: [0],
      ChestGold: Array<number>(10).fill(1),
      ChestGoldMultiplier: [1],
      ChestHasItem: [false, false, false],
    })
    expect(rollContents(tierOf('reward-19'), { tables, dice }).trapType).toBe('alarm')
    expect(asked[0]).toEqual(['ChestTrapKind', kinds.length])
  })
  test('全ての罠と、どの区分の品も出てくる', () => {
    const chests = TIERS.flatMap((tier) =>
      spread.map((seed) => rollContents(tier, { tables, dice: createDice(seed) })),
    )
    const traps = new Set(chests.flatMap(({ trapType }) => trapType ?? []))
    const listed = trapKinds.flatMap((kind) => kind.traps)
    expect([...traps].sort()).toEqual([...new Set(listed)].sort())
    const items = new Set(chests.flatMap((chest) => chest.items))
    for (const { id, items: group } of itemGroups) {
      expect(
        group.some((item) => items.has(item)),
        id,
      ).toBe(true)
    }
  })
})

test('INV-04, REQ-26, 121, 122, 258: シナリオを始めても街に戻っても、宝箱と床の品とモンスターに新しい番号を付け、その分だけ番号を進める', async () => {
  let count = 0
  const check = (after: Game, firstId: number) => {
    expect(findViolations(after, { rules, tables })).toEqual([])
    const floors = after.dungeon?.floors ?? []
    const ids = [
      ...floors.flatMap(({ chests }) => chests.flatMap(({ items }) => items.map(({ id }) => id))),
      ...floors.flatMap(({ monsters }) => monsters.map(({ id }) => id)),
      ...floors.flatMap(({ items }) => items.map(({ item }) => item.id)),
    ]
    expect(ids).toEqual(ids.map((_, i) => firstId + i))
    expect(after.nextId).toBe(firstId + ids.length)
    count += ids.length
  }
  await fc.assert(
    fc.property(seeds, (seed) => {
      const context = { rules, tables, dice: createDice(seed), createDungeon }
      const before = gameIn('Town')
      const taken = takeCommission(before, context)
      check(taken, before.nextId)
      check(returnToTown(taken, context).game, taken.nextId)
    }),
    { numRuns: 30 },
  )
  expect(count).toBeGreaterThan(0)
})
