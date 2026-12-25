import type { Cell, DungeonView, FloorView } from './cells.ts'

/** 部屋の床で、ほかに何もなく、どこからも着かないマス。1マスに2つの物が重ならないようにする（REQ-176） */
export function freeCells({ floors, elevators, warpPoints, goalAt }: DungeonView, floor: FloorView): Cell[] {
  const { depth, terrain, stairs, traps, chests, items, keyItems, monsters } = floor
  const positions = [
    goalAt,
    ...warpPoints.map(({ position }) => position),
    ...elevators.flatMap(({ stops }) => stops.map(({ position }) => position)),
    ...floors.flatMap((other) => other.traps.flatMap(({ dropsTo }) => dropsTo ?? [])),
  ].filter((position) => position.depth === depth)
  const things: readonly (readonly Cell[])[] = [
    ...[stairs, traps, chests, items, keyItems, floor.oneTimeEvents, floor.repeatableEvents, monsters],
    positions,
  ]
  const used = new Set(things.flat().map(({ x, y }) => `${x},${y}`))
  return terrain.flatMap((row, y) =>
    Array.from(row).flatMap((cell, x) => (cell === '.' && !used.has(`${x},${y}`) ? [{ x, y }] : [])),
  )
}
