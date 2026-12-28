import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { findViolations } from '../../src/domain/invariants.ts'
import { judgeDungeon } from '../../src/domain/judgement.ts'
import { data, gameIn } from './games.ts'
import {
  always,
  chain,
  create,
  key,
  placeOnce,
  samples,
  scenarios,
  simple,
  townWarpsOf,
  trapsEverywhere,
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
        ...dungeon.floors.flatMap(({ depth, stairs, traps, keyItems, oneTimeEvents, repeatableEvents }) => [
          ...[...stairs, ...traps, ...keyItems, ...oneTimeEvents, ...repeatableEvents].map(({ x, y }) => ({
            ...{ depth, x, y },
          })),
          ...traps.flatMap(({ dropsTo }) => dropsTo ?? []),
        ]),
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

  test('階段の数より条件が多くなる数値なら、抽選の結果によらず例外にする', () => {
    const changes = { generation: { maxConditions: 5 } }
    for (const seed of spread.slice(0, 20))
      expect(() => create(chain, seed, changes)).toThrow(/maxConditions/)
  })
})
