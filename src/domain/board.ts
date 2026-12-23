import type { Position } from '../generated/save-data.ts'
import { itemAt } from './arrays.ts'
import type { Dice, Purpose } from './dice.ts'
import type { FloorLayout, Room } from './layout.ts'

// 階段や品を置くマスを選ぶ。つなぎ（connection.ts）と、シナリオの配置（placement.ts）で共有する

export interface Cell {
  readonly x: number
  readonly y: number
}
/** ダンジョンの中の部屋 */
export interface Place {
  readonly depth: number
  readonly room: Room
}
export type Board = ReturnType<typeof createBoard>

/** 空いたマスを覚えておき、同じマスを2度選ばない */
export function createBoard(layouts: readonly FloorLayout[], dice: Dice) {
  const free = new Map(layouts.flatMap(({ rooms }) => rooms.map((room) => [room, cellsOf(room)] as const)))
  const freeCells = ({ room }: Place): readonly Cell[] => free.get(room) ?? []
  /** 通り抜けられないマスのある部屋 */
  const blocked = new Set<Room>()
  const placesAt = (depth: number): Place[] =>
    itemAt(layouts, depth - 1).rooms.map((room) => ({ depth, room }))
  /** 部屋ごとの候補から、部屋、マスの順に選ぶ。候補がなければ undefined */
  const choose = (
    purpose: Purpose,
    candidates: readonly { readonly place: Place; readonly cells: readonly Cell[] }[],
  ): (Position & Place) | undefined => {
    const open = candidates.filter(({ cells }) => cells.length > 0)
    if (open.length === 0) return undefined
    const { place, cells } = dice.pick({ kind: `${purpose}Room` }, open)
    const { x, y } = dice.pick({ kind: `${purpose}Cell` }, cells)
    free.set(
      place.room,
      freeCells(place).filter((cell) => cell.x !== x || cell.y !== y),
    )
    return { ...place, x, y }
  }
  const tryPut = (purpose: Purpose, places: readonly Place[]): Position | undefined =>
    positionOf(
      choose(
        purpose,
        places.map((place) => ({ place, cells: freeCells(place) })),
      ),
    )

  return {
    /** 挙げた部屋のどれかに置く。空いたマスがなければ undefined */
    tryPut,
    /** 使ったマスの最も少ない部屋に、必ず置く */
    putInEmptiest(purpose: Purpose, { depth, wing }: { depth: number; wing?: number }): Position {
      const rooms = placesAt(depth)
        .filter(({ room }) => wing === undefined || room.wing === wing)
        .map((place) => ({ place, placed: place.room.width * place.room.height - freeCells(place).length }))
        .filter(({ place }) => freeCells(place).length > 0)
      const fewest = Math.min(...rooms.map(({ placed }) => placed))
      return found(
        tryPut(
          purpose,
          rooms.filter(({ placed }) => placed === fewest).map(({ place }) => place),
        ),
      )
    },
    /** 通り抜けられないものを置く。通り道をふさがない所がなければ、置かない */
    tryBlock(purpose: Purpose, depth: number): Position | undefined {
      const { doors } = itemAt(layouts, depth - 1)
      const candidates = placesAt(depth)
        // 縦も横も2マス以上あれば、1マスがふさがっても、残りはつながっている。2マスふさがると、分かれることがある
        .filter(({ room }) => room.width >= 2 && room.height >= 2 && !blocked.has(room))
        .map((place) => ({
          place,
          cells: freeCells(place).filter((cell) => !doors.some((door) => isBeside(door, cell))),
        }))
      const chosen = choose(purpose, candidates)
      if (chosen) blocked.add(chosen.room)
      return positionOf(chosen)
    },
    /** 落とし穴から落ちる先を、必ず選ぶ */
    land: (depth: number): Position => found(tryPut('Landing', placesAt(depth))),
  }
}

function positionOf(spot: Position | undefined): Position | undefined {
  return spot && { depth: spot.depth, x: spot.x, y: spot.y }
}
/** 必ず置くもの（階段・エレベーター・落ちる先）が入ることは、connection.ts の requireUsable で確かめてある */
function found(position: Position | undefined): Position {
  if (!position) throw new Error('階に空いたマスがない')
  return position
}
const isBeside = (a: Cell, b: Cell): boolean => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1
const cellsOf = ({ x, y, width, height }: Room): Cell[] =>
  Array.from({ length: width * height }, (_, i) => ({ x: x + (i % width), y: y + Math.floor(i / width) }))

export const placesOf = (layouts: readonly FloorLayout[]): Place[] =>
  layouts.flatMap(({ rooms }, i) => rooms.map((room) => ({ depth: i + 1, room })))
/** 部屋の中の1マス */
export const positionIn = ({ depth, room: { x, y } }: Place): Position => ({ depth, x, y })
