import type { Floor, Position } from '../generated/save-data.ts'
import type { DeepReadonly } from './game.ts'

/**
 * 形状のマスを、歩いて行き来できるまとまりに分けたもの。
 * 用語集の「区画」（Area）のほかに、ドア、街へのワープ地点、落とし穴のマスにも、1マスずつ別の番号を付ける
 */
export interface AreaMap {
  /** 番号は 0 から count - 1 まで */
  readonly count: number
  readonly kindOf: readonly AreaKind[]
  /** 番号ごとの、地下何階か */
  readonly depthOf: readonly number[]
  /** そのマスの番号。通れないマスは undefined */
  at(position: DeepReadonly<Position>): number | undefined
}
export type AreaKind = 'Area' | 'Door' | 'TownWarp' | 'Pit'

const UNKNOWN = -1
const WALL = -2
/** 角を斜めにすり抜けることも、ドアを斜めに通ることもできないので、上下左右だけでつながりが決まる */
export const SIDES = [
  { dx: 1, dy: 0 },
  { dx: -1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: 0, dy: -1 },
] as const

/** 区画を決めるのに使う、階の項目 */
type Ground = DeepReadonly<
  Pick<Floor, 'depth' | 'width' | 'height' | 'terrain' | 'repeatableEvents' | 'traps'>
>

export function mapAreas(dungeon: { readonly floors: readonly Ground[] }): AreaMap {
  const kindOf: AreaKind[] = []
  const depthOf: number[] = []
  const grids = dungeon.floors.map(({ width, height, depth, terrain, repeatableEvents, traps }) => {
    const areas = new Int32Array(width * height)
    const add = (kind: AreaKind) => depthOf.push(depth) && kindOf.push(kind) - 1

    terrain.forEach((row, y) => {
      for (let x = 0; x < width; x++) {
        const cell = row[x]
        areas[y * width + x] = cell === '+' ? add('Door') : cell === '.' || cell === '#' ? UNKNOWN : WALL
      }
    })
    for (const { x, y, effect } of repeatableEvents) {
      if (effect === 'TownWarp') areas[y * width + x] = add('TownWarp')
    }

    for (const { x, y, dropsTo } of traps) {
      if (dropsTo && areas[y * width + x] === UNKNOWN) areas[y * width + x] = add('Pit')
    }

    const stack: number[] = []
    for (let start = 0; start < areas.length; start++) {
      if (areas[start] !== UNKNOWN) continue
      const area = add('Area')
      areas[start] = area
      stack.push(start)
      for (let cell = stack.pop(); cell !== undefined; cell = stack.pop()) {
        const x = cell % width
        const y = (cell - x) / width
        for (const { dx, dy } of SIDES) {
          if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue
          const next = cell + dy * width + dx
          if (areas[next] !== UNKNOWN) continue
          areas[next] = area
          stack.push(next)
        }
      }
    }
    return { width, height, areas }
  })

  return {
    count: kindOf.length,
    kindOf,
    depthOf,
    at: ({ depth, x, y }) => {
      const grid = grids[depth - 1]
      if (!grid || x < 0 || x >= grid.width || y < 0 || y >= grid.height) return undefined
      const area = grid.areas[y * grid.width + x]
      return area === undefined || area < 0 ? undefined : area
    },
  }
}
