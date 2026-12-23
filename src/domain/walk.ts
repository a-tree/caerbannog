import type { Position } from '../generated/save-data.ts'
import { mapAreas, SIDES } from './areas.ts'
import { itemAt } from './arrays.ts'
import type { Connections } from './connection.ts'
import type { FloorLayout } from './layout.ts'

// 配置を決めるための、階段とドアだけを使って歩いて行ける範囲。落とし穴とエレベーターは使わない

/** 通行条件を付ける所。マスの印を並べたもので、全てを閉じると、その先へは歩いて行けない */
export type Gate = readonly string[]
export interface Walk {
  /** 閉じたマスを使わずに、入口から歩いて行ける所。size は広さの目安 */
  reach(closed: Gate): { has(position: Position): boolean; readonly size: number }
}
export const keyOf = ({ depth, x, y }: Position): string => `${depth}:${x},${y}`

export function walkFrom(layouts: readonly FloorLayout[], { entrance, floors }: Connections): Walk {
  const areas = mapAreas({
    floors: layouts.map(({ terrain }, i) => ({
      ...{ depth: i + 1, width: terrain[0]?.length ?? 0, height: terrain.length, terrain },
      ...{ repeatableEvents: [], traps: [] },
    })),
  })
  const areaAt = (position: Position): number => {
    const area = areas.at(position)
    if (area === undefined) throw new Error(`${keyOf(position)} は通れないマス`)
    return area
  }
  /** 区画ごとの行き先。at は、閉じると通れなくなるマス */
  const exits = Array.from({ length: areas.count }, (): { to: number; at: string }[] => [])
  layouts.forEach(({ doors }, i) => {
    const depth = i + 1
    for (const { x, y } of doors) {
      const door = areaAt({ depth, x, y })
      const at = keyOf({ depth, x, y })
      for (const { dx, dy } of SIDES) {
        const side = areas.at({ depth, x: x + dx, y: y + dy })
        if (side === undefined) continue
        itemAt(exits, side).push({ to: door, at })
        itemAt(exits, door).push({ to: side, at })
      }
    }
    for (const { x, y, to } of itemAt(floors, i).stairs) {
      const from = { depth, x, y }
      if (to) itemAt(exits, areaAt(from)).push({ to: areaAt(to), at: keyOf(from) })
    }
  })
  return {
    reach(closed) {
      const reached = new Set([areaAt(entrance)])
      // 調べている間に加えた区画も、続けて調べる
      for (const area of reached) {
        for (const { to, at } of itemAt(exits, area)) if (!closed.includes(at)) reached.add(to)
      }
      return { has: (position) => reached.has(areaAt(position)), size: reached.size }
    },
  }
}

/** その場所へ歩いて行くまでに通る、通行条件の数（段階） */
export function stagesOf(gates: readonly Gate[], walk: Walk): (position: Position) => number {
  const reached = [...gates.map((_, i) => walk.reach(gates.slice(i).flat())), walk.reach([])]
  return (position) => {
    const stage = reached.findIndex((area) => area.has(position))
    if (stage < 0) throw new Error(`${keyOf(position)} へ、入口から歩いて行けない`)
    return stage
  }
}
