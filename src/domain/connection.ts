import type { Rules } from '../generated/rules.ts'
import type { Elevator, Position, Stairs } from '../generated/save-data.ts'
import { itemAt } from './arrays.ts'
import { shuffle, type Dice } from './dice.ts'
import type { DeepReadonly } from './game.ts'
import { spanningTree, type Joint } from './joining.ts'
import type { FloorLayout, Room } from './layout.ts'

// 階を、階段・エレベーター・落とし穴でつなぐ。方法は docs/design/dungeon-generation.md の「階のつなぎ」

interface Cell {
  readonly x: number
  readonly y: number
}
/** 落とし穴の位置と着く先。罠の種類（T-10）は、形状を組み立てるときに付ける */
export interface Pitfall extends Cell {
  readonly dropsTo: Position
}
export interface FloorLinks {
  readonly stairs: readonly DeepReadonly<Stairs>[]
  readonly pitfalls: readonly Pitfall[]
}
export interface Connections {
  /** 地下1階の、街に出る上り階段のマス */
  readonly entrance: Position
  /** 浅い階から順に並ぶ */
  readonly floors: readonly FloorLinks[]
  readonly elevators: readonly DeepReadonly<Elevator>[]
}

/** ある階の、歩いて行き来できるまとまり */
interface Wing {
  readonly depth: number
  readonly wing: number
}
/** 階段で結ぶ、上下の階のまとまりの組 */
interface Flight {
  readonly upper: Wing
  readonly lower: Wing
}
type ConnectionRules = DeepReadonly<Rules>['connection']

/**
 * 1つの階の階段の最多。上下の階も含めて2つずつに分かれていても、
 * 6つのまとまりを回り道なしで結ぶので、5組を超えない
 */
const MOST_STAIRS = 5
/** 1つのまとまりの階段の最多。上の階の2つと、下の階の2つに結ぶとき */
const MOST_STAIRS_PER_WING = 4
/** 落とし穴と、上の階から落ちる先 */
const PIT_CELLS = 2

export function connectFloors(
  layouts: readonly FloorLayout[],
  rules: DeepReadonly<Rules>,
  dice: Dice,
): Connections {
  requireUsable(layouts.length, rules)
  const board = createBoard(layouts, dice)
  // 狭いまとまりにも必ず置けるよう、置く場所の決まっている階段を先に置く
  const { entrance, stairs } = placeStairs(layouts, rules.connection, board, dice)
  const elevators = placeElevators(layouts.length, rules.connection, board, dice)
  const pitfalls = digPitfalls(layouts.length, rules.connection, board, dice)
  return {
    entrance,
    floors: layouts.map((_, i) => ({ stairs: itemAt(stairs, i), pitfalls: itemAt(pitfalls, i) })),
    elevators,
  }
}

/** 抽選の結果によって失敗することがないよう、最も狭い部屋だけでも置ききれるかを先に調べる */
function requireUsable(floorCount: number, { layout, connection }: DeepReadonly<Rules>): void {
  const least = layout.minRoomWidth * layout.minRoomHeight
  const isUsable =
    (connection.maxElevators === 0 || connection.minElevatorFloors <= floorCount) &&
    least >= MOST_STAIRS_PER_WING &&
    // どの階にも、部屋は2つ以上ある
    least * 2 >= MOST_STAIRS + connection.maxElevators + PIT_CELLS
  if (!isUsable) throw new Error('rules.json の connection と layout の数値では、階段などを置ききれない')
}

// --- 種類ごとに置く -----------------------------------------------------------

function placeStairs(
  layouts: readonly FloorLayout[],
  rules: ConnectionRules,
  board: Board,
  dice: Dice,
): { entrance: Position; stairs: Stairs[][] } {
  const stairs = layouts.map((): Stairs[] => [])
  const add = ({ depth, x, y }: Position, direction: Stairs['direction'], to: Position | null) => {
    itemAt(stairs, depth - 1).push({ x, y, direction, to, conditionId: null })
  }
  const entrance = board.place('Stairs', { depth: 1 })
  add(entrance, 'Up', null)
  for (const { upper, lower } of flightsOf(layouts, rules, dice)) {
    const top = board.place('Stairs', upper)
    const bottom = board.place('Stairs', lower)
    add(top, 'Down', bottom)
    add(bottom, 'Up', top)
  }
  return { entrance, stairs }
}

function placeElevators(floorCount: number, rules: ConnectionRules, board: Board, dice: Dice): Elevator[] {
  const count = dice.roll({ kind: 'ElevatorCount' }, 0, rules.maxElevators)
  return Array.from({ length: count }, () => {
    const depths = dice.pick({ kind: 'ElevatorRange' }, rangesOf(floorCount, rules.minElevatorFloors))
    return {
      stops: depths.map((depth) => ({ position: board.place('Elevator', { depth }), conditionId: null })),
    }
  })
}

/** 階ごとの落とし穴 */
function digPitfalls(floorCount: number, rules: ConnectionRules, board: Board, dice: Dice): Pitfall[][] {
  const depths = Array.from({ length: floorCount }, (_, i) => i + 1)
  // 落ちる先が別の落とし穴にならないよう、先に全ての穴の位置を決める
  const pits = depths.map((depth) =>
    depth < floorCount && dice.chance({ kind: 'Pitfall' }, rules.pitfallPercent / 100)
      ? board.dig(depth)
      : undefined,
  )
  return pits.map((pit) => (pit ? [{ x: pit.x, y: pit.y, dropsTo: board.land(pit.depth + 1) }] : []))
}

// --- 結ぶ組を決める -----------------------------------------------------------

/** 全ての階の全てのまとまりが1つにつながる、最少の階段の組。分かれていない階の間には、もう1組足すことがある */
function flightsOf(
  layouts: readonly FloorLayout[],
  { extraStairsPercent }: ConnectionRules,
  dice: Dice,
): Flight[] {
  const wings = layouts.flatMap(({ rooms }, i) =>
    [...new Set(rooms.map(({ wing }) => wing))].map((wing): Wing => ({ depth: i + 1, wing })),
  )
  const between = layouts
    .slice(1)
    .map((_, i) =>
      wings.flatMap((upper, first) =>
        wings.flatMap((lower, second): (Flight & Joint)[] =>
          upper.depth === i + 1 && lower.depth === i + 2 ? [{ upper, lower, first, second }] : [],
        ),
      ),
    )
  const needed = spanningTree(wings.length, shuffle({ kind: 'StairsOrder' }, between.flat(), dice))
  const extra = between
    .filter((flights) => flights.length === 1)
    .filter(() => dice.chance({ kind: 'ExtraStairs' }, extraStairsPercent / 100))
  return [...needed, ...extra.flat()]
}

/** 続いた階の範囲の、全ての選び方 */
function rangesOf(floorCount: number, least: number): number[][] {
  const depths = Array.from({ length: floorCount }, (_, i) => i + 1)
  return depths.flatMap((top) =>
    depths.filter((bottom) => bottom - top + 1 >= least).map((bottom) => depths.slice(top - 1, bottom)),
  )
}

// --- マスを選ぶ ---------------------------------------------------------------

type Board = ReturnType<typeof createBoard>
type Purpose = 'Stairs' | 'Elevator' | 'Pitfall' | 'Landing'

/** 使ったマスを覚えておき、同じマスを2度選ばない */
function createBoard(layouts: readonly FloorLayout[], dice: Dice) {
  const used = layouts.map(() => new Set<string>())
  const freeCells = (depth: number, room: Room): Cell[] =>
    cellsOf(room).filter((cell) => !itemAt(used, depth - 1).has(keyOf(cell)))
  /** 部屋ごとの候補から、部屋、マスの順に選ぶ */
  const choose = (purpose: Purpose, depth: number, rooms: readonly (readonly Cell[])[]): Position => {
    const cells = dice.pick({ kind: `${purpose}Room` }, rooms)
    const { x, y } = dice.pick({ kind: `${purpose}Cell` }, cells)
    itemAt(used, depth - 1).add(keyOf({ x, y }))
    return { depth, x, y }
  }

  return {
    /** 使ったマスの最も少ない部屋から選ぶ */
    place(purpose: 'Stairs' | 'Elevator', { depth, wing }: { depth: number; wing?: number }): Position {
      const rooms = itemAt(layouts, depth - 1)
        .rooms.filter((room) => wing === undefined || room.wing === wing)
        .map((room) => {
          const free = freeCells(depth, room)
          return { free, placed: room.width * room.height - free.length }
        })
        .filter(({ free }) => free.length > 0)
      const fewest = Math.min(...rooms.map(({ placed }) => placed))
      const emptiest = rooms.filter(({ placed }) => placed === fewest).map(({ free }) => free)
      return choose(purpose, depth, emptiest)
    },
    /** 落とし穴。通り道をふさがない所がなければ、掘らない */
    dig(depth: number): Position | undefined {
      const { rooms, doors } = itemAt(layouts, depth - 1)
      const candidates = rooms
        // 縦も横も2マス以上あれば、1マスがふさがっても、残りはつながっている
        .filter(({ width, height }) => width >= 2 && height >= 2)
        .map((room) => freeCells(depth, room).filter((cell) => !doors.some((door) => isBeside(door, cell))))
        .filter((cells) => cells.length > 0)
      return candidates.length > 0 ? choose('Pitfall', depth, candidates) : undefined
    },
    /** 落とし穴から落ちる先 */
    land(depth: number): Position {
      const candidates = itemAt(layouts, depth - 1)
        .rooms.map((room) => freeCells(depth, room))
        .filter((cells) => cells.length > 0)
      return choose('Landing', depth, candidates)
    },
  }
}

const keyOf = ({ x, y }: Cell): string => `${x},${y}`
const isBeside = (a: Cell, b: Cell): boolean => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1
const cellsOf = ({ x, y, width, height }: Room): Cell[] =>
  Array.from({ length: width * height }, (_, i) => ({ x: x + (i % width), y: y + Math.floor(i / width) }))
