import type { AreaMap } from './areas.ts'
import { monsterAt, type Cell, type DungeonView, type FloorView } from './cells.ts'
import { keyOf } from './route.ts'

// 空いているマス

/** 部屋の床で、ほかに何もなく、どこからも着かないマス。1マスに2つの物が重ならないようにする（REQ-176） */
export function freeCells(dungeon: DungeonView, floor: FloorView): Cell[] {
  const used = occupiedCells(dungeon, floor)
  return floor.terrain.flatMap((row, y) =>
    Array.from(row).flatMap((cell, x) => (cell === '.' && !used.has(keyOf({ x, y })) ? [{ x, y }] : [])),
  )
}

/** 物かモンスターのあるマスと、ほかから着くマス。keyOf で表す */
export function occupiedCells(
  { floors, elevators, warpPoints, goalAt, markers }: DungeonView,
  floor: FloorView,
): ReadonlySet<string> {
  const { depth, stairs, traps, chests, items, keyItems, collectionItems, monsters } = floor
  const positions = [
    goalAt,
    ...markers,
    ...warpPoints.map(({ position }) => position),
    ...elevators.flatMap(({ stops }) => stops.map(({ position }) => position)),
    ...floors.flatMap((other) => other.traps.flatMap(({ dropsTo }) => dropsTo ?? [])),
  ].filter((position) => position.depth === depth)
  const things: readonly (readonly Cell[])[] = [
    ...[stairs, traps, chests, items, keyItems, collectionItems, monsters],
    ...[floor.oneTimeEvents, floor.repeatableEvents],
    positions,
  ]
  return new Set(things.flat().map(keyOf))
}

/**
 * そのマスの区画にある、モンスターのいないマスの数（REQ-164）。
 * ドアなど、1マスだけの場所は数えないので undefined
 */
export function vacanciesAt(areas: AreaMap, floor: FloorView, cell: Cell): number | undefined {
  const areaOf = ({ x, y }: Cell) => areas.at({ depth: floor.depth, x, y })
  const area = areaOf(cell)
  if (area === undefined || areas.kindOf[area] !== 'Area') return undefined
  return floor.terrain
    .flatMap((row, y) => Array.from(row, (_, x) => ({ x, y })))
    .filter((other) => areaOf(other) === area && !monsterAt(floor, other)).length
}
