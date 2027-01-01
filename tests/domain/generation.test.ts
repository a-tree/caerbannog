import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { mapAreas } from '../../src/domain/areas.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { graphOf, judgeDungeon } from '../../src/domain/judgement.ts'
import type { Dungeon, Scenario } from '../../src/generated/save-data.ts'
import { scenarioWith } from './dungeons.ts'
import { data, gameIn } from './games.ts'
import {
  always,
  chain,
  create,
  key,
  placeOnce,
  placesOf,
  samples,
  scenarios,
  simple,
  townWarpsOf,
  trapsEverywhere,
  walkable,
  type Changes,
} from './generated.ts'
import { seeds, spread } from './seeds.ts'

describe('INV-08〜10、INV-24、REQ-27、29、33、123、124、155〜157: どの状態のシナリオでも', () => {
  test.each<[string, Changes]>([
    ['既定の数値', {}],
    ['単純な形状', simple],
    [
      '分かれた階、落とし穴、エレベーター、街へのワープ地点が多い',
      {
        layout: { splitPercent: 100 },
        connection: { pitfallPercent: 100, maxElevators: 2 },
        placement: { townWarpPercent: 100 },
        ...trapsEverywhere,
      },
    ],
  ])('合否判定に合格し、不変条件の違反がない（%s）', async (_, changes) => {
    await always((dungeon, scenario) => {
      expect(judgeDungeon(dungeon, scenario)).toBeNull()
      const game = gameIn('Town', (save) => {
        save.scenario = scenario
        save.dungeon = dungeon
        save.nextId = 3000
      })
      expect(findViolations(game, data)).toEqual([])
    }, changes)
  })

  test('INV-21: 乱数の状態が同じなら、同じ形状になる', async () => {
    await fc.assert(
      fc.property(scenarios, seeds, (scenario, seed) => {
        expect(create(scenario, seed)).toEqual(create(scenario, seed))
      }),
    )
  })

  // 前の床のアイテムが残らないことは、番号が全て新しいことで確かめる（treasure.test.ts）
  test('REQ-26, 122: 作り直すと形状が変わり、踏破の記録・目印は空になる', async () => {
    const shapes = spread.slice(0, 30).map((seed) => JSON.stringify(create(chain, seed)))
    expect(new Set(shapes).size).toBe(30)
    await always(({ floors, markers }) => {
      expect(markers).toEqual([])
      for (const { explored } of floors) expect(explored.join('')).toMatch(/^0+$/)
    })
  })

  test('階段・エレベーター・落とし穴・落ちる先・置いたものは、部屋の中の別々のマスにある', async () => {
    await always((dungeon) => {
      const spots = [
        dungeon.goalAt,
        ...dungeon.warpPoints.map(({ position }) => position),
        ...dungeon.elevators.flatMap(({ stops }) => stops.map(({ position }) => position)),
        ...dungeon.floors.flatMap(
          ({ depth, stairs, traps, keyItems, collectionItems, oneTimeEvents, repeatableEvents }) => [
            ...[
              ...stairs,
              ...traps,
              ...keyItems,
              ...collectionItems,
              ...oneTimeEvents,
              ...repeatableEvents,
            ].map(({ x, y }) => ({
              ...{ depth, x, y },
            })),
            ...traps.flatMap(({ dropsTo }) => dropsTo ?? []),
          ],
        ),
      ]
      expect(new Set(spots.map(key)).size).toBe(spots.length)
      for (const { depth, x, y } of spots) expect(dungeon.floors[depth - 1]?.terrain[y]?.[x]).toBe('.')
    })
  })
})

describe('作り直し（REQ-33）', () => {
  // createDungeon は合格するまで作り直すので、配置の誤りは、1回目の結果でしか分からない
  test('1回目の不合格は、まれな REQ-157 だけ', async () => {
    const states = await fc.sample(scenarios, { numRuns: 400, seed: 32 })
    const failures = states.flatMap((scenario, i) => {
      const seed = spread[i % spread.length] ?? []
      const dungeon = placeOnce(scenario, seed)
      return dungeon ? (judgeDungeon(dungeon, scenario) ?? []) : ['置ききれない']
    })
    expect(failures.filter((rule) => rule !== 'REQ-157')).toEqual([])
    expect(failures.length / states.length).toBeLessThan(0.03)
    expect(samples.length / spread.length).toBeGreaterThan(0.95)
  })

  test('単純な形状は、落とし穴・エレベーター・街へのワープ地点がなく、階段は1組ずつ', async () => {
    await always((dungeon, { floorCount }) => {
      expect(dungeon.elevators).toEqual([])
      expect(dungeon.floors.flatMap(({ traps }) => traps.flatMap(({ dropsTo }) => dropsTo ?? []))).toEqual([])
      expect(townWarpsOf(dungeon)).toEqual([])
      const downs = dungeon.floors.map(({ stairs }) => stairs.filter((s) => s.direction === 'Down').length)
      expect(downs).toEqual([...Array<number>(floorCount - 1).fill(1), 0])
    }, simple)
  })

  test('INV-37: 階の間の数より条件の多いシナリオなら、抽選の結果によらず例外にする', () => {
    for (const seed of spread.slice(0, 20))
      expect(() => create({ ...chain, floorCount: 4 }, seed)).toThrow(/通行条件/)
  })
})

describe('REQ-308, 311, INV-07: 階の少ない形状', () => {
  const bare = (floorCount: number, requires: Record<string, string[]> = {}): Scenario => ({
    ...scenarioWith(requires),
    floorCount,
  })
  /** REQ-311: 目的の部屋に、階段のある入口の部屋を選ばない */
  const sameArea = (dungeon: Dungeon) => {
    const areas = mapAreas(dungeon)
    return areas.at(dungeon.goalAt) === areas.at(dungeon.entrance)
  }
  test.each([1, 2, 3, 4])('%i 階でも、どの乱数でも作れる。2階以下にはエレベーターがない', (floorCount) => {
    for (const seed of spread) {
      const dungeon = create(bare(floorCount), seed)
      expect(dungeon.floors).toHaveLength(floorCount)
      expect(judgeDungeon(dungeon, bare(floorCount))).toBeNull()
      if (floorCount <= 2) expect(dungeon.elevators).toEqual([])
      if (floorCount === 1) {
        expect(sameArea(dungeon)).toBe(false)
        expect(sameArea(create(bare(1), seed, simple))).toBe(false)
        expect(dungeon.floors[0]?.stairs).toHaveLength(1)
      }
    }
  })
  test('REQ-311: 1階だけなら、どの部屋にも、道とドアで歩いて行ける', () => {
    for (const seed of spread) {
      const dungeon = create(bare(1), seed)
      const { edges, entrance } = graphOf(dungeon, bare(1), mapAreas(dungeon))
      const exits = Map.groupBy(edges, ({ from }) => from)
      const reached = new Set([entrance])
      for (const node of reached) for (const { to } of exits.get(node) ?? []) reached.add(to)
      const areas = mapAreas(dungeon)
      areas.kindOf.forEach((kind, area) => {
        if (kind === 'Area') expect(reached.has(area)).toBe(true)
      })
    }
  })
  test('INV-37: 階の間の数まで条件を付けても、作れる', () => {
    const all: Record<string, string[]> = { c1: ['k1'], c2: ['k2'], c3: ['k3'] }
    for (const floorCount of [2, 3, 4]) {
      const requires = Object.fromEntries(Object.entries(all).slice(0, floorCount - 1))
      for (const seed of spread.slice(0, 60)) {
        const dungeon = create(bare(floorCount, requires), seed)
        expect(judgeDungeon(dungeon, bare(floorCount, requires))).toBeNull()
      }
    }
  })
  test('収集品は、どの条件の先にも手前にも置く', () => {
    const scenario: Scenario = {
      ...bare(3, { c1: ['k1'], c2: ['k2'] }),
      collectionItems: Array.from({ length: 5 }, (_, i) => ({
        ...{ id: `i${i + 1}`, definitionId: 'herb', taken: false },
      })),
    }
    const walks = spread.slice(0, 40).map((seed) => {
      const dungeon = create(scenario, seed)
      const canWalk = walkable(dungeon, scenario, ['c1'])
      return [...placesOf(dungeon)].filter(([id]) => id.startsWith('i')).map(([, at]) => canWalk(at))
    })
    for (const row of walks) expect(row).toHaveLength(5)
    expect(new Set(walks.flat())).toEqual(new Set([true, false]))
  })
})
