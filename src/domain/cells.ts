import type { Dungeon, Position } from '../generated/save-data.ts'
import type { DeepReadonly, Game } from './game.ts'

// 階のマスを調べる関数。隠しドアは、見つけるまで壁として扱う

export type DungeonView = DeepReadonly<Dungeon>
export type FloorView = DungeonView['floors'][number]
export interface Cell {
  readonly x: number
  readonly y: number
}

/** 階の explored の印。Mapped は、地図の呪文で知っただけのマス（REQ-95） */
export const MARK = { Unknown: '0', Seen: '1', Mapped: '2' } as const

export const isSameCell = (a: Cell, b: Cell): boolean => a.x === b.x && a.y === b.y
export const isSamePlace = (a: DeepReadonly<Position>, b: DeepReadonly<Position>): boolean =>
  a.depth === b.depth && isSameCell(a, b)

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

/** ダンジョンの中の Game から、位置と形状とシナリオを取り出す */
export function placeOf({ dungeon, scenario, party: { position } }: Game) {
  if (!dungeon || !scenario || !position) throw new Error('ダンジョンの中にいない')
  return { dungeon, scenario, position, floor: floorAt(dungeon, position.depth) }
}

/** 8方向の1歩 */
export const STEPS = {
  Left: { dx: -1, dy: 0 },
  Down: { dx: 0, dy: 1 },
  Up: { dx: 0, dy: -1 },
  Right: { dx: 1, dy: 0 },
  UpLeft: { dx: -1, dy: -1 },
  UpRight: { dx: 1, dy: -1 },
  DownLeft: { dx: -1, dy: 1 },
  DownRight: { dx: 1, dy: 1 },
} as const
export type Direction = keyof typeof STEPS

/** 地形として隣のマスへ動けるか。角とドアは斜めに通れない。施錠と条件は見ない */
export function canStep(floor: FloorView, from: Cell, to: Cell): boolean {
  const isDoor = (cell: Cell) => doorAt(floor, cell)?.hidden === false
  if (!isGround(floor, to) && !isDoor(to)) return false
  if (from.x === to.x || from.y === to.y) return true
  const corners = [
    { x: from.x, y: to.y },
    { x: to.x, y: from.y },
  ]
  return [from, to, ...corners].every((cell) => isGround(floor, cell))
}
