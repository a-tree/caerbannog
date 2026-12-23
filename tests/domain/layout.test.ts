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
  layout?: Partial<Layout>,
  size?: Size,
) {
  await fc.assert(
    fc.property(seeds, depths, (seed, depth) => {
      check(lay(seed, depth, layout, size), depth)
    }),
  )
}

const cellsOf = (rows: readonly string[], marks: string) =>
  rows.flatMap((row, y) =>
    Array.from(row, (mark, x) => ({ mark, x, y })).filter((c) => marks.includes(c.mark)),
  )
const key = ({ x, y }: { x: number; y: number }) => `${x},${y}`
const insideOf = ({ x, y, width, height }: FloorLayout['rooms'][number]) =>
  Array.from({ length: width * height }, (_, i) => ({ x: x + (i % width), y: y + Math.floor(i / width) }))

/** ドアを開けられるものとして、上下左右に歩いて行き来できるまとまり。実装とは別に求める */
function groupsOf({ terrain }: FloorLayout): Set<string>[] {
  const left = new Map(cellsOf(terrain, '.#+').map((cell) => [key(cell), cell]))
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
        const edge = cellsOf(terrain, '.#+').filter(
          ({ x, y }) => x === 0 || y === 0 || x === size.width - 1 || y === size.height - 1,
        )
        // ドアは部屋の壁にあるので、端にあると外へ出てしまう
        expect(edge.filter(({ mark }) => mark !== '#')).toEqual([])
      },
      undefined,
      size,
    )
  })

  test('部屋は最少の広さ以上で、壁かドアに囲まれ、部屋でない所に床はない', async () => {
    await always(({ terrain, rooms }) => {
      expect(rooms.length).toBeGreaterThanOrEqual(2)
      const floors = rooms.flatMap(insideOf).map(key)
      expect(new Set(floors).size).toBe(floors.length)
      expect(new Set(cellsOf(terrain, '.').map(key))).toEqual(new Set(floors))
      for (const { x, y, width, height } of rooms) {
        expect(width).toBeGreaterThanOrEqual(rules.layout.minRoomWidth)
        expect(height).toBeGreaterThanOrEqual(rules.layout.minRoomHeight)
        for (const row of [y - 1, y + height]) {
          expect(terrain[row]?.slice(x - 1, x + width + 1)).toMatch(/^-[-+]*-$/)
        }
        for (let row = y; row < y + height; row++) {
          expect(`${terrain[row]?.[x - 1]}${terrain[row]?.[x + width]}`).toMatch(/^[|+][|+]$/)
        }
      }
    })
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

  test('階ごとに部屋の数が変わる', () => {
    // 3×3 に限らない
    const counts = Array.from({ length: 50 }, (_, i) => lay([i, 1, 2, 3], 1).rooms.length)
    expect(new Set(counts).size).toBeGreaterThan(3)
  })

  test('INV-21: 乱数の状態が同じなら、同じ階になる', async () => {
    await fc.assert(
      fc.property(seeds, depths, (seed, depth) => {
        expect(lay(seed, depth)).toEqual(lay(seed, depth))
      }),
    )
  })

  test('升目が階に入りきらない数値なら、例外にする', () => {
    expect(() => lay([1, 2, 3, 4], 1, { minColumns: 30, maxColumns: 30 })).toThrow()
    expect(() => lay([1, 2, 3, 4], 1, { minRows: 12, maxRows: 12 })).toThrow()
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

  test('REQ-28: 分ける確率が 100% なら必ず2つに分かれ、0% なら必ず1つにつながる', async () => {
    await always(
      (floor) => {
        expect(groupsOf(floor)).toHaveLength(2)
      },
      { splitPercent: 100 },
    )
    await always(
      (floor) => {
        expect(groupsOf(floor)).toHaveLength(1)
      },
      { splitPercent: 0 },
    )
  })

  test('道だけの升目が多くても、部屋は2つ以上あり、分けた両側に部屋がある', async () => {
    await always(
      (floor) => {
        expect(floor.rooms).toHaveLength(2)
        expect(floor.rooms.map(({ wing }) => wing).toSorted()).toEqual([0, 1])
      },
      { junctionPercent: 100, splitPercent: 100 },
    )
  })

  test('回り道の確率を上げると、ドアが増える', async () => {
    const plain = {
      junctionPercent: 0,
      splitPercent: 0,
      minColumns: 3,
      maxColumns: 3,
      minRows: 3,
      maxRows: 3,
    }
    // 3×3 の升目をつなぐのに要る道は 8 本、隣り合う組は全部で 12 組。道1本にドアが2つ
    await always(
      ({ doors }) => {
        expect(doors).toHaveLength(16)
      },
      { ...plain, extraPathPercent: 0 },
    )
    await always(
      ({ doors }) => {
        expect(doors).toHaveLength(24)
      },
      { ...plain, extraPathPercent: 100 },
    )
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
    const count = (depth: number) =>
      Array.from({ length: 100 }, (_, i) => lay([i, 1, 2, 3], depth, { [percent]: 5 }).doors)
        .flat()
        .filter((door) => door[state]).length
    expect(count(10)).toBeGreaterThan(count(3))
  })
})

describe('REQ-32: 明るさ', () => {
  const lightsOf = ({ lighting, rooms }: FloorLayout) =>
    rooms.map((room) => new Set(insideOf(room).map(({ x, y }) => lighting[y]?.[x])))

  test('1つの部屋の中は同じ明るさで、道は呪文で明るくなる暗闇', async () => {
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
})
