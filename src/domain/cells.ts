import type { Dungeon, Position } from '../generated/save-data.ts'
import type { DeepReadonly } from './game.ts'

// 階のマスを調べる関数。隠しドアは、見つけるまで壁として扱う

export type DungeonView = DeepReadonly<Dungeon>
export type FloorView = DungeonView['floors'][number]
export interface Cell {
  readonly x: number
  readonly y: number
}

export const isSameCell = (a: Cell, b: Cell): boolean => a.x === b.x && a.y === b.y

export function floorAt({ floors }: DungeonView, depth: number): FloorView {
  const floor = floors[depth - 1]
  if (!floor) throw new Error(`地下${depth}階がない`)
  return floor
}
export const withFloor = (dungeon: DungeonView, changed: FloorView): DungeonView => ({
  ...dungeon,
  floors: dungeon.floors.map((floor) => (floor.depth === changed.depth ? changed : floor)),
})

/** 部屋の床か道。ドアは含まない */
export function isGround({ terrain }: FloorView, { x, y }: Cell): boolean {
  const cell = terrain[y]?.[x]
  return cell === '.' || cell === '#'
}
export const doorAt = ({ doors }: FloorView, cell: Cell): FloorView['doors'][number] | undefined =>
  doors.find((door) => isSameCell(door, cell))
export const monsterAt = ({ monsters }: FloorView, cell: Cell): FloorView['monsters'][number] | undefined =>
  monsters.find((party) => isSameCell(party, cell))

/** その階のエレベーターのマス */
export const elevatorsAt = (
  { elevators }: DungeonView,
  position: DeepReadonly<Position>,
): DungeonView['elevators'] =>
  elevators.filter(({ stops }) =>
    stops.some((stop) => stop.position.depth === position.depth && isSameCell(stop.position, position)),
  )
