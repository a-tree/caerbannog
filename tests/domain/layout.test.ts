import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { createDice } from '../../src/domain/dice.ts'
import { layFloor, type FloorLayout } from '../../src/domain/layout.ts'
import { rules } from './games.ts'

type Layout = typeof rules.layout
interface Size {
  width: number
  height: number
}
const word = fc.integer({ min: 0, max: 0xffffffff })
const seeds = fc.tuple(word, word, word, word)
const depths = fc.integer({ min: 1, max: 10 })

function lay(seed: readonly number[], depth: number, layout: Partial<Layout> = {}, size: Partial<Size> = {}) {
  const changed = { ...rules, layout: { ...rules.layout, ...layout }, floor: { ...rules.floor, ...size } }
  return layFloor(depth, changed, createDice(seed))
}
/** どの種と階でも成り立つことを確かめる */
async function always(
  check: (floor: FloorLayout, depth: number) => void,
  { layout, size }: { layout?: Partial<Layout>; size?: Size } = {},
) {
  await fc.assert(
    fc.property(seeds, depths, (seed, depth) => {
      check(lay(seed, depth, layout, size), depth)
    }),
  )
}

/** 割合を調べるための、32 ビット全体に散らした種。どの実行でも同じ */
const spread = Array.from({ length: 300 }, (_, i) =>
  [0x9e3779b9, 0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f].map((odd) => Math.imul(i + 1, odd) >>> 0),
)

const cellsOf = (rows: readonly string[], marks: string) =>
  rows.flatMap((row, y) =>
    Array.from(row, (mark, x) => ({ mark, x, y })).filter((c) => marks.includes(c.mark)),
  )
const key = ({ x, y }: { x: number; y: number }) => `${x},${y}`
const insideOf = ({ x, y, width, height }: FloorLayout['rooms'][number]) =>
  Array.from({ length: width * height }, (_, i) => ({ x: x + (i % width), y: y + Math.floor(i / width) }))

/** marks のマスを上下左右に歩いて行き来できるまとまり。既定ではドアを開けられるものとする。実装とは別に求める */
function groupsOf({ terrain }: FloorLayout, marks = '.#+'): Set<string>[] {
  const left = new Map(cellsOf(terrain, marks).map((cell) => [key(cell), cell]))
  const groups: Set<string>[] = []
  for (const start of left.values()) {
    const group = new Set<string>()
    const queue = [start]
    left.delete(key(start))
    for (let cell = queue.pop(); cell; cell = queue.pop()) {
      group.add(key(cell))
      const { x, y } = cell
      for (const side of [`${x + 1},${y}`, `${x - 1},${y}`, `${x},${y + 1}`, `${x},${y - 1}`]) {
        const next = left.get(side)
        if (next && left.delete(side)) queue.push(next)
      }
    }
    groups.push(group)
  }
  return groups
}

describe('階の形', () => {
  const sizes: Size[] = [
    { width: rules.floor.width, height: rules.floor.height },
    { width: 120, height: 60 },
  ]
  test.each(sizes)('地図は決めた広さで、端のマスに床もドアもない（$width × $height）', async (size) => {
    await always(
      ({ terrain, lighting }) => {
        for (const rows of [terrain, lighting]) {
          expect(rows).toHaveLength(size.height)
          expect(rows.every((row) => row.length === size.width)).toBe(true)
        }
        expect(terrain.every((row) => /^[ .#\-|+]*$/.test(row))).toBe(true)
        expect(lighting.every((row) => /^[LDZ]*$/.test(row))).toBe(true)
        const edge = cellsOf(terrain, '.#+').filter(
          ({ x, y }) => x === 0 || y === 0 || x === size.width - 1 || y === size.height - 1,
        )
        // ドアは部屋の壁にあるので、端にあると外へ出てしまう
        expect(edge.filter(({ mark }) => mark !== '#')).toEqual([])
      },
      { size },
    )
  })

  test.each([
    {},
    { minRoomWidth: 6, minRoomHeight: 3, minColumns: 3, maxColumns: 4, minRows: 2, maxRows: 2 },
    // ちょうど入る広さと、最少の升目
    { minRoomWidth: 12, minRoomHeight: 4, minColumns: 5, maxColumns: 5, minRows: 3, maxRows: 3 },
    { minColumns: 2, maxColumns: 2, minRows: 1, maxRows: 1 },
    { minColumns: 1, maxColumns: 1, minRows: 2, maxRows: 2 },
  ])('部屋は最少の広さ以上で、壁かドアに囲まれ、部屋の外に床も壁もない（%o）', async (layout) => {
    const least = { ...rules.layout, ...layout }
    await always(
      ({ terrain, rooms }) => {
        expect(rooms.length).toBeGreaterThanOrEqual(2)
        const floors = rooms.flatMap(insideOf).map(key)
        expect(new Set(floors).size).toBe(floors.length)
        expect(new Set(cellsOf(terrain, '.').map(key))).toEqual(new Set(floors))
        for (const { x, y, width, height } of rooms) {
          expect(width).toBeGreaterThanOrEqual(least.minRoomWidth)
          expect(height).toBeGreaterThanOrEqual(least.minRoomHeight)
          for (const row of [y - 1, y + height]) {
            expect(terrain[row]?.slice(x - 1, x + width + 1)).toMatch(/^-[-+]*-$/)
          }
          for (let row = y; row < y + height; row++) {
            expect(`${terrain[row]?.[x - 1]}${terrain[row]?.[x + width]}`).toMatch(/^[|+][|+]$/)
          }
        }
        const around = rooms.reduce((sum, { width, height }) => sum + 2 * (width + height) + 4, 0)
        expect(cellsOf(terrain, '-|+')).toHaveLength(around)
      },
      { layout },
    )
  })

  test('どのドアも、片側が部屋の床、反対側が道で、一覧と地図が一致する。条件はまだ付かない', async () => {
    await always(({ terrain, doors }) => {
      expect(new Set(doors.map(key))).toEqual(new Set(cellsOf(terrain, '+').map(key)))
      expect(doors).not.toEqual([])
      expect(new Set(doors.map(key)).size).toBe(doors.length)
      for (const { x, y, conditionId } of doors) {
        const across = `${terrain[y]?.[x - 1]}${terrain[y]?.[x + 1]}`
        const along = `${terrain[y - 1]?.[x]}${terrain[y + 1]?.[x]}`
        expect([across, along].filter((sides) => sides === '.#' || sides === '#.')).toHaveLength(1)
        expect(conditionId).toBeNull()
      }
    })
  })

  test('升目の数は、決めた範囲で階ごとに変わる。3×3 に限らない', () => {
    // 全ての升目が部屋なら、部屋の数 = 横（3〜5）× 縦（2〜3）
    const layout = { junctionPercent: 0, minColumns: 3, maxColumns: 5, minRows: 2, maxRows: 3 }
    const counts = new Set(spread.map((seed) => lay(seed, 1, layout).rooms.length))
    expect([...counts].toSorted((a, b) => a - b)).toEqual([6, 8, 9, 10, 12, 15])
  })

  test('部屋の広さと位置は、部屋ごとに変わる', () => {
    const rooms = spread.flatMap((seed) => lay(seed, 1).rooms)
    for (const side of ['x', 'y', 'width', 'height'] as const) {
      expect(new Set(rooms.map((room) => room[side])).size).toBeGreaterThan(3)
    }
  })

  test('INV-21: 乱数の状態が同じなら、同じ階になる', async () => {
    await fc.assert(
      fc.property(seeds, depths, (seed, depth) => {
        expect(lay(seed, depth).rooms).not.toEqual([])
        expect(lay(seed, depth)).toEqual(lay(seed, depth))
      }),
    )
  })

  test.each<Partial<Layout>>([
    { maxColumns: 30 },
    { maxRows: 12 },
    { minRoomWidth: 13 },
    { minRoomHeight: 5 },
    { minRoomWidth: 1, minRoomHeight: 1 },
    { minColumns: 1, maxColumns: 1, minRows: 1, maxRows: 1 },
    { minColumns: 5, maxColumns: 3 },
  ])('使えない数値なら、抽選の結果によらず例外にする（%o）', (layout) => {
    for (const seed of spread.slice(0, 50)) expect(() => lay(seed, 1, layout)).toThrow()
  })
})

describe('INV-08、REQ-28: 階の中のつながり', () => {
  test('歩いて行き来できるかどうかが wing と一致し、部屋につながらない道はない', async () => {
    await always((floor) => {
      const groups = groupsOf(floor)
      expect(groups).not.toEqual([])
      const wings = groups.map((group) => {
        const inside = floor.rooms.filter((room) => group.has(key(room)))
        expect(inside).not.toEqual([])
        expect(new Set(inside.map(({ wing }) => wing)).size).toBe(1)
        return inside[0]?.wing
      })
      expect(wings.toSorted()).toEqual(groups.map((_, i) => i))
    })
  })

  test('INV-15、REQ-164: どの区画も2マス以上あり、空きマスを残してもモンスターが通れる', async () => {
    const tight = { minRoomWidth: 12, minRoomHeight: 4 }
    for (const layout of [{}, tight, { junctionPercent: 100 }]) {
      await always(
        (floor) => {
          for (const area of groupsOf(floor, '.#')) expect(area.size).toBeGreaterThanOrEqual(2)
        },
        { layout },
      )
    }
  })

  test('REQ-28: 分ける確率が 100% なら必ず2つに分かれ、0% なら必ず1つにつながる', async () => {
    await always(
      (floor) => {
        expect(groupsOf(floor)).toHaveLength(2)
      },
      { layout: { splitPercent: 100 } },
    )
    await always(
      (floor) => {
        expect(groupsOf(floor)).toHaveLength(1)
      },
      { layout: { splitPercent: 0 } },
    )
  })

  test('分ける確率のとおりの割合で、2つに分かれる', () => {
    const split = spread.filter((seed) => groupsOf(lay(seed, 1, { splitPercent: 20 })).length === 2)
    expect(split.length / spread.length).toBeGreaterThan(0.1)
    expect(split.length / spread.length).toBeLessThan(0.3)
  })

  test('道だけの升目が多くても、部屋は2つ以上あり、分けた両側に部屋がある', async () => {
    await always(
      (floor) => {
        expect(floor.rooms).toHaveLength(2)
        expect(floor.rooms.map(({ wing }) => wing).toSorted()).toEqual([0, 1])
      },
      { layout: { junctionPercent: 100, splitPercent: 100 } },
    )
  })

  describe('3×3 の升目', () => {
    const nine = { minColumns: 3, maxColumns: 3, minRows: 3, maxRows: 3, splitPercent: 0 }
    const mean = (count: (floor: FloorLayout) => number, layout: Partial<Layout>) =>
      spread.reduce((sum, seed) => sum + count(lay(seed, 1, { ...nine, ...layout })), 0) / spread.length

    test('確率のとおりの割合で、道だけの升目ができる', () => {
      // 必ず部屋にする2つを除いた、7 升目の 20%
      const rooms = mean((floor) => floor.rooms.length, { junctionPercent: 20 })
      expect(Math.abs(rooms - 7.6)).toBeLessThan(0.3)
    })

    // つなぐのに要る道は 8 本、隣り合う組は全部で 12 組。道1本にドアが2つ
    test.each([
      [0, 16],
      [100, 24],
    ])('回り道の確率が %d% なら、ドアは必ず %d', async (extraPathPercent, count) => {
      await always(
        ({ doors }) => {
          expect(doors).toHaveLength(count)
        },
        { layout: { ...nine, junctionPercent: 0, extraPathPercent } },
      )
    })

    test('回り道の確率が 40% なら、ドアはその割合で増える', () => {
      const doors = mean((floor) => floor.doors.length, { junctionPercent: 0, extraPathPercent: 40 })
      expect(Math.abs(doors - (16 + 8 * 0.4))).toBeLessThan(0.5)
    })
  })
})

describe('隠しドアと施錠ドア', () => {
  test.each([
    ['hidden', 'hiddenDoorPercentPerDepth'],
    ['locked', 'lockedDoorPercentPerDepth'],
  ] as const)('%s は地下1階になく、階が深いほど増える', async (state, percent) => {
    await fc.assert(
      fc.property(seeds, (seed) => {
        expect(lay(seed, 1, { [percent]: 100 }).doors.some((door) => door[state])).toBe(false)
        expect(lay(seed, 2, { [percent]: 100 }).doors.every((door) => door[state])).toBe(true)
        expect(lay(seed, 10, { [percent]: 0 }).doors.some((door) => door[state])).toBe(false)
      }),
    )
    const rate = (depth: number) => {
      const doors = spread.flatMap((seed) => lay(seed, depth, { [percent]: 5 }).doors)
      return doors.filter((door) => door[state]).length / doors.length
    }
    expect(rate(3)).toBeCloseTo(0.1, 1)
    expect(rate(9)).toBeCloseTo(0.4, 1)
  })

  test('ドアごとに別々に決まる', () => {
    const percent = { hiddenDoorPercentPerDepth: 50, lockedDoorPercentPerDepth: 50 }
    const kinds = new Set(
      lay([5, 6, 7, 8], 2, percent).doors.map(({ hidden, locked }) => `${hidden} ${locked}`),
    )
    expect(kinds.size).toBe(4)
  })
})

describe('REQ-32: 明るさ', () => {
  const lightsOf = ({ lighting, rooms }: FloorLayout) =>
    rooms.map(({ x, y, width, height }) => {
      const around = { x: x - 1, y: y - 1, width: width + 2, height: height + 2, wing: 0 }
      return new Set(insideOf(around).map((cell) => lighting[cell.y]?.[cell.x]))
    })

  test('部屋は、壁とドアも含めて1つの明るさで、道は呪文で明るくなる暗闇', async () => {
    await always((floor) => {
      expect(floor.rooms).not.toEqual([])
      for (const lights of lightsOf(floor)) expect(lights.size).toBe(1)
      for (const { x, y } of cellsOf(floor.terrain, '#')) expect(floor.lighting[y]?.[x]).toBe('D')
    })
  })

  test('地下1階の部屋は全て明るい。深い階では、暗闇とダークゾーンを区別する', async () => {
    const all = { darkRoomPercentPerDepth: 100, darkZonePercentPerDepth: 100 }
    await fc.assert(
      fc.property(seeds, (seed) => {
        const lights = (depth: number, layout: Partial<Layout>) =>
          new Set(lightsOf(lay(seed, depth, layout)).flatMap((marks) => [...marks]))
        expect(lights(1, all)).toEqual(new Set('L'))
        expect(lights(2, { ...all, darkZonePercentPerDepth: 0 })).toEqual(new Set('D'))
        expect(lights(2, all)).toEqual(new Set('Z'))
        expect(lights(10, { darkRoomPercentPerDepth: 0, darkZonePercentPerDepth: 0 })).toEqual(new Set('L'))
      }),
    )
  })

  test('部屋ごとに別々に決まり、深いほど暗い部屋が増える', () => {
    // 部屋の中が1つの明るさであることは上で確かめたので、1マスだけ見る
    const lights = (depth: number, layout: Partial<Layout>) =>
      spread.map((seed) => {
        const { lighting, rooms } = lay(seed, depth, layout)
        return rooms.map(({ x, y }) => lighting[y]?.[x])
      })
    const rate = (depth: number, mark: string, layout: Partial<Layout>) => {
      const all = lights(depth, layout).flat()
      return all.filter((light) => light === mark).length / all.length
    }
    const dark = { darkRoomPercentPerDepth: 5, darkZonePercentPerDepth: 0 }
    expect(rate(3, 'D', dark)).toBeCloseTo(0.1, 1)
    expect(rate(9, 'D', dark)).toBeCloseTo(0.4, 1)
    const zone = { darkRoomPercentPerDepth: 0, darkZonePercentPerDepth: 5 }
    expect(rate(3, 'Z', zone)).toBeCloseTo(0.1, 1)
    expect(rate(9, 'Z', zone)).toBeCloseTo(0.4, 1)
    const mixed = lights(9, dark).filter((marks) => new Set(marks).size === 2)
    expect(mixed.length / spread.length).toBeGreaterThan(0.8)
  })
})
