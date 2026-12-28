import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { createBoard } from '../../src/domain/board.ts'
import { connectFloors, floorTrapChance, type Connections } from '../../src/domain/connection.ts'
import { createDice } from '../../src/domain/dice.ts'
import { judgeDungeon } from '../../src/domain/judgement.ts'
import { layFloor, type FloorLayout } from '../../src/domain/layout.ts'
import type { Dungeon, Position } from '../../src/generated/save-data.ts'
import { emptyFloor, scenarioWith } from './dungeons.ts'
import { rules } from './games.ts'
import { seeds, spread } from './seeds.ts'

interface Changes {
  layout?: Partial<typeof rules.layout>
  connection?: Partial<typeof rules.connection>
  trap?: Partial<typeof rules.trap>
}
interface Built extends Connections {
  layouts: FloorLayout[]
}
const counts = fc.integer({ min: rules.floor.minCount, max: rules.floor.maxCount })

function build(seed: readonly number[], count: number, changes: Changes = {}): Built {
  const changed = {
    ...rules,
    layout: { ...rules.layout, ...changes.layout },
    connection: { ...rules.connection, ...changes.connection },
    trap: { ...rules.trap, ...changes.trap },
  }
  const dice = createDice(seed)
  const layouts = Array.from({ length: count }, (_, i) => layFloor(i + 1, changed, dice))
  return { layouts, ...connectFloors(layouts, changed, dice, createBoard(layouts, dice)) }
}
/** どの種と階数でも成り立つことを確かめる */
async function always(check: (built: Built, count: number) => void, changes: Changes = {}) {
  await fc.assert(
    fc.property(seeds, counts, (seed, count) => {
      check(build(seed, count, changes), count)
    }),
  )
}
const key = ({ depth, x, y }: Position) => `${depth}:${x},${y}`
const stairsOf = ({ floors }: Built) =>
  floors.flatMap(({ stairs }, i) =>
    stairs.map((stair) => ({ ...stair, at: { depth: i + 1, x: stair.x, y: stair.y } })),
  )
const pitsOf = ({ floors }: Built) =>
  floors.flatMap(({ pitfalls }, i) =>
    pitfalls.map(({ x, y, dropsTo }) => ({ at: { depth: i + 1, x, y }, dropsTo })),
  )
const roomAt = ({ layouts }: Built, { depth, x, y }: Position) =>
  layouts[depth - 1]?.rooms.find((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height)
const wingsOf = ({ rooms }: FloorLayout) => new Set(rooms.map(({ wing }) => wing)).size

/** 中身のない形状にする。落とし穴の罠の種類は、判定に影響しない */
function dungeonOf({ layouts, entrance, floors, elevators }: Built): Dungeon {
  return {
    entrance,
    elevators: elevators.map(({ stops }) => ({ stops: stops.map((stop) => ({ ...stop })) })),
    warpPoints: [],
    goalAt: entrance,
    markers: [],
    floors: layouts.map(({ terrain, doors }, i) => ({
      ...emptyFloor(i + 1, terrain),
      doors: [...doors],
      traps: (floors[i]?.pitfalls ?? []).map((pit) => ({ ...pit, trapType: 'pit', state: 'Hidden' })),
      stairs: [...(floors[i]?.stairs ?? [])],
    })),
  }
}

const crowded: Changes = {
  layout: { junctionPercent: 100, splitPercent: 100 },
  connection: { extraStairsPercent: 100, pitfallPercent: 100 },
  trap: { percentPerDepth: 100 },
}
const variations: [string, Changes][] = [
  ['既定の数値', {}],
  ['全ての階が、部屋1つずつの2つに分かれる', crowded],
  ['分かれた階がなく、どの確率も 100%', { ...crowded, layout: { splitPercent: 0 } }],
]

describe('INV-08、INV-24、REQ-27、REQ-157: 通行条件のない形状', () => {
  test.each(variations)('必ず合否判定に合格する（%s）', async (_, changes) => {
    await always((built) => {
      expect(judgeDungeon(dungeonOf(built), scenarioWith({}))).toBeNull()
      // エレベーターには後で通行条件が付くので、階段だけでもつながっていること
      const floors = built.floors.map(({ stairs }) => ({ stairs, pitfalls: [] }))
      expect(judgeDungeon(dungeonOf({ ...built, floors, elevators: [] }), scenarioWith({}))).toBeNull()
    }, changes)
  })

  test.each(variations)(
    '階段・エレベーター・落とし穴・落ちる先は、部屋の中の別々のマスにある（%s）',
    async (_, changes) => {
      await always((built) => {
        const spots = [
          ...stairsOf(built).map(({ at }) => at),
          ...built.elevators.flatMap(({ stops }) => stops.map(({ position }) => position)),
          ...pitsOf(built).flatMap(({ at, dropsTo }) => [at, dropsTo]),
        ]
        expect(spots.filter((spot) => !roomAt(built, spot))).toEqual([])
        const keys = spots.map(key)
        expect(keys.filter((spot, i) => keys.indexOf(spot) !== i)).toEqual([])
      }, changes)
    },
  )
})

describe('階段', () => {
  test('地下1階の上り階段は1つで、街に出る。そこが入口になる', async () => {
    await always((built) => {
      const toTown = stairsOf(built).filter(({ to }) => to === null)
      expect(toTown.map(({ at, direction }) => ({ at, direction }))).toEqual([
        { at: built.entrance, direction: 'Up' },
      ])
      expect(built.entrance.depth).toBe(1)
    })
  })

  test('ほかの階段は、1つ下か上の階の、逆向きの階段と1対1の組になる。条件はまだ付かない', async () => {
    await always((built, count) => {
      const all = stairsOf(built)
      const byPlace = new Map(all.map((stair) => [key(stair.at), stair]))
      for (const { at, direction, to, conditionId } of all) {
        expect(conditionId).toBeNull()
        if (!to) continue
        expect(to.depth).toBe(at.depth + (direction === 'Down' ? 1 : -1))
        const other = byPlace.get(key(to))
        expect(other?.direction).toBe(direction === 'Down' ? 'Up' : 'Down')
        expect(other?.to).toEqual(at)
      }
      for (let depth = 1; depth < count; depth++) {
        expect(all.some(({ at, direction }) => at.depth === depth && direction === 'Down')).toBe(true)
      }
    })
  })

  test('REQ-28: 分かれた階の、どちらにも別の階からの階段がある', async () => {
    await always(
      (built) => {
        built.layouts.forEach(({ rooms }, i) => {
          const linked = stairsOf(built).filter(({ at, to }) => at.depth === i + 1 && to !== null)
          expect(new Set(linked.map(({ at }) => roomAt(built, at)?.wing))).toEqual(
            new Set(rooms.map(({ wing }) => wing)),
          )
        })
      },
      { layout: { splitPercent: 100 } },
    )
  })

  /** 上下の階の間ごとの、階段の組の数 */
  const pairsBetween = ({ layouts, floors }: Built) => {
    const isSplit = layouts.map((layout) => wingsOf(layout) > 1)
    return floors.slice(0, -1).map(({ stairs }, i) => ({
      isPlain: !isSplit[i] && !isSplit[i + 1],
      pairs: stairs.filter(({ direction }) => direction === 'Down').length,
    }))
  }

  test.each([
    [0, 1],
    [100, 2],
  ])('分かれていない階の間は、もう1組の確率が %d% なら必ず %d 組', async (extraStairsPercent, pairs) => {
    await always(
      (built) => {
        for (const between of pairsBetween(built)) expect(between).toEqual({ isPlain: true, pairs })
      },
      { layout: { splitPercent: 0 }, connection: { extraStairsPercent } },
    )
  })

  test.each([20, 50, 100])(
    'もう1組は、どちらも分かれていない階の間だけに置く（分かれる確率 %d%）',
    async (splitPercent) => {
      await always(
        (built) => {
          const between = pairsBetween(built)
          for (const { isPlain, pairs } of between) if (isPlain) expect(pairs).toBe(2)
          // 全てのまとまりをつなぐのに要る組の数は、まとまりの数より1つ少ない
          const wings = built.layouts.reduce((sum, layout) => sum + wingsOf(layout), 0)
          const extra = between.filter(({ isPlain }) => isPlain).length
          expect(between.reduce((sum, { pairs }) => sum + pairs, 0)).toBe(wings - 1 + extra)
        },
        { layout: { splitPercent }, connection: { extraStairsPercent: 100 } },
      )
    },
  )

  test('もう1組の割合は、確率のとおり', () => {
    const changes = { layout: { splitPercent: 0 }, connection: { extraStairsPercent: 25 } }
    const all = spread.slice(0, 200).flatMap((seed) => pairsBetween(build(seed, 10, changes)))
    expect(all.filter(({ pairs }) => pairs === 2).length / all.length).toBeCloseTo(0.25, 1)
  })

  test('空いた部屋があるうちは、階段とエレベーターを同じ部屋に置かない', async () => {
    await always(
      (built) => {
        built.layouts.forEach(({ rooms }, i) => {
          const depth = i + 1
          const spots = [
            ...stairsOf(built).map(({ at }) => at),
            ...built.elevators.flatMap(({ stops }) => stops.map(({ position }) => position)),
          ].filter((at) => at.depth === depth)
          expect(new Set(spots.map((at) => roomAt(built, at))).size).toBe(
            Math.min(spots.length, rooms.length),
          )
        })
      },
      { layout: { splitPercent: 0 } },
    )
  })
})

describe('エレベーター', () => {
  test('最多の本数以下で、最少の数以上の続いた階に1か所ずつ止まる。条件はまだ付かない', async () => {
    await always((built, count) => {
      expect(built.elevators.length).toBeLessThanOrEqual(rules.connection.maxElevators)
      for (const { stops } of built.elevators) {
        const depths = stops.map(({ position }) => position.depth)
        const top = depths[0] ?? 0
        expect(depths).toEqual(depths.map((_, i) => top + i))
        expect(depths.length).toBeGreaterThanOrEqual(rules.connection.minElevatorFloors)
        expect(top).toBeGreaterThanOrEqual(1)
        expect(depths.at(-1)).toBeLessThanOrEqual(count)
        expect(stops.every(({ conditionId }) => conditionId === null)).toBe(true)
      }
    })
  })

  test('本数も止まる階の範囲も、形状ごとに変わり、深い階にも止まる', () => {
    const connection = { maxElevators: 2, minElevatorFloors: 3 }
    const all = spread.map((seed) => build(seed, 10, { connection }).elevators)
    for (const count of [0, 1, 2]) {
      const rate = all.filter(({ length }) => length === count).length / all.length
      expect(rate).toBeGreaterThan(0.2)
      expect(rate).toBeLessThan(0.47)
    }
    const ranges = all.flat().map(({ stops }) => stops.map(({ position }) => position.depth))
    const ascending = (values: Iterable<number | undefined>) =>
      [...new Set(values)].toSorted((a, b) => Number(a) - Number(b))
    expect(ascending(ranges.map((depths) => depths[0]))).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(ascending(ranges.map((depths) => depths.at(-1)))).toEqual([3, 4, 5, 6, 7, 8, 9, 10])
    expect(ascending(ranges.map(({ length }) => length))).toEqual([3, 4, 5, 6, 7, 8, 9, 10])
  })

  test('最多の本数が 0 なら、置かない', async () => {
    await always(
      ({ elevators }) => {
        expect(elevators).toEqual([])
      },
      { connection: { maxElevators: 0 } },
    )
  })
})

describe('落とし穴', () => {
  test('1つ下の階に落ちる。最下階にはなく、1つの階に1つまで', async () => {
    await always((built, count) => {
      for (const { at, dropsTo } of pitsOf(built)) expect(dropsTo.depth).toBe(at.depth + 1)
      expect(built.floors).toHaveLength(count)
      expect(built.floors.at(-1)?.pitfalls).toEqual([])
      for (const { pitfalls } of built.floors) expect(pitfalls.length).toBeLessThanOrEqual(1)
    })
  })

  test('ドアの前には置かない（通り道をふさぐため）', async () => {
    await always(
      (built) => {
        for (const { at } of pitsOf(built)) {
          const near = (built.layouts[at.depth - 1]?.doors ?? []).filter(
            ({ x, y }) => Math.abs(x - at.x) + Math.abs(y - at.y) === 1,
          )
          expect(near).toEqual([])
        }
      },
      { connection: { pitfallPercent: 100 }, trap: { percentPerDepth: 100 } },
    )
  })

  test('確率のとおりの割合で置く', () => {
    const rate = (pitfallPercent: number, samples: number) => {
      const upper = spread
        .slice(0, samples)
        .flatMap((seed) =>
          build(seed, 10, { connection: { pitfallPercent }, trap: { percentPerDepth: 100 } }).floors.slice(
            0,
            -1,
          ),
        )
      return upper.filter(({ pitfalls }) => pitfalls.length === 1).length / upper.length
    }
    expect(rate(0, 30)).toBe(0)
    expect(rate(50, 200)).toBeCloseTo(0.5, 1)
    // ドアの前でないマスが1つもない階には置けないので、必ず 1 とは限らない
    expect(rate(100, 50)).toBeGreaterThan(0.99)
  })

  test('床の罠を置く確率は、階の深さに比例し、100% で止まる（Issue #139）', () => {
    const changed = { ...rules, trap: { ...rules.trap, percentPerDepth: 25 } }
    expect([1, 2, 3, 4, 5, 10].map((depth) => floorTrapChance(depth, changed))).toEqual([
      0.25, 0.5, 0.75, 1, 1, 1,
    ])
  })

  test('浅い階ほど少なく、確率が 100% になる階からは減らさない（Issue #139）', () => {
    const all = spread
      .slice(0, 100)
      .map((seed) => build(seed, 6, { connection: { pitfallPercent: 100 }, trap: { percentPerDepth: 25 } }))
    const rateAt = (depth: number) =>
      all.filter(({ floors }) => floors[depth - 1]?.pitfalls.length === 1).length / all.length
    expect(rateAt(1)).toBeGreaterThan(0)
    expect(rateAt(1)).toBeLessThan(rateAt(3))
    expect(rateAt(3)).toBeLessThan(rateAt(4))
    expect(rateAt(4)).toBeGreaterThan(0.95)
  })
})

test('階段と落とし穴の場所は、部屋も部屋の中の位置も、形状ごとに変わる', () => {
  const all = spread.slice(0, 50).map((seed) => build(seed, 5))
  const places = (spotsOf: (built: Built) => Position[]) =>
    all.flatMap((built) =>
      spotsOf(built).map((at) => {
        const room = roomAt(built, at)
        if (!room) throw new Error('部屋の外')
        return {
          room: built.layouts[at.depth - 1]?.rooms.indexOf(room),
          dx: at.x - room.x,
          dy: at.y - room.y,
        }
      }),
    )
  for (const found of [
    places((built) => stairsOf(built).map(({ at }) => at)),
    places((built) => pitsOf(built).map(({ at }) => at)),
  ]) {
    expect(new Set(found.map(({ room }) => room)).size).toBeGreaterThan(3)
    expect(new Set(found.map(({ dx }) => dx)).size).toBeGreaterThan(3)
    expect(new Set(found.map(({ dy }) => dy)).size).toBeGreaterThan(2)
  }
})

describe('数値と乱数', () => {
  test('INV-21: 乱数の状態が同じなら、同じ形状になる', async () => {
    await fc.assert(
      fc.property(seeds, counts, (seed, count) => {
        expect(build(seed, count)).toEqual(build(seed, count))
      }),
    )
  })

  test.each<Changes>([
    { layout: { minRoomWidth: 3, minRoomHeight: 1 } },
    { connection: { maxElevators: 20 } },
    // 階数より多い
    { connection: { minElevatorFloors: 6 } },
  ])('置ききれない数値なら、抽選の結果によらず例外にする（%o）', (changes) => {
    for (const seed of spread.slice(0, 50)) expect(() => build(seed, 5, changes)).toThrow(/connection/)
  })
})
