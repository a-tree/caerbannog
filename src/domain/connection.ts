import type { Rules } from '../generated/rules.ts'
import type { Elevator, Position, Stairs } from '../generated/save-data.ts'
import { itemAt } from './arrays.ts'
import { shuffle, type Dice } from './dice.ts'
import type { DeepReadonly } from './game.ts'
import type { FloorLayout, Room } from './layout.ts'

// 階を、階段・エレベーター・落とし穴でつなぐ。方法は docs/design/dungeon-generation.md の「階のつなぎ」

/** 落とし穴の位置と着く先。罠の種類（T-10）は、形状を組み立てるときに付ける */
export interface Pitfall {
  readonly x: number
  readonly y: number
  readonly dropsTo: Position
}
export interface FloorLinks {
  readonly stairs: readonly Stairs[]
  readonly pitfalls: readonly Pitfall[]
}
export interface Connections {
  /** 地下1階の、街に出る上り階段のマス */
  readonly entrance: Position
  /** 浅い階から順に並ぶ */
  readonly floors: readonly FloorLinks[]
  readonly elevators: readonly Elevator[]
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
interface Cell {
  readonly x: number
  readonly y: number
}

/** 上下の階が2つずつに分かれていても、1つの階とのつなぎは3組で足りる。入口は、地下1階で上の階とのつなぎの代わりになる */
const MOST_STAIRS = 6
/** 1つのまとまりから、上の階の2つと下の階の2つに結ぶとき */
const MOST_STAIRS_PER_WING = 4
/** 落とし穴と、上の階から落ちる先 */
const PIT_CELLS = 2

export function connectFloors(
  layouts: readonly FloorLayout[],
  rules: DeepReadonly<Rules>,
  dice: Dice,
): Connections {
  requireUsable(layouts.length, rules)
  const { extraStairsPercent, maxElevators, minElevatorFloors, pitfallPercent } = rules.connection
  const board = createBoard(layouts, dice)

  const entrance = board.place({ depth: 1 })
  const stairs = layouts.map((): Stairs[] => [])
  itemAt(stairs, 0).push({ x: entrance.x, y: entrance.y, direction: 'Up', to: null, conditionId: null })
  for (const { upper, lower } of flightsOf(layouts, extraStairsPercent, dice)) {
    const top = board.place(upper)
    const bottom = board.place(lower)
    itemAt(stairs, top.depth - 1).push({
      x: top.x,
      y: top.y,
      direction: 'Down',
      to: bottom,
      conditionId: null,
    })
    itemAt(stairs, bottom.depth - 1).push({
      x: bottom.x,
      y: bottom.y,
      direction: 'Up',
      to: top,
      conditionId: null,
    })
  }

  const elevators = Array.from({ length: dice.roll({ kind: 'ElevatorCount' }, 0, maxElevators) }, () => ({
    stops: dice
      .pick({ kind: 'ElevatorRange' }, rangesOf(layouts.length, minElevatorFloors))
      .map((depth) => ({ position: board.place({ depth }), conditionId: null })),
  }))

  // 落ちる先が別の落とし穴にならないよう、先に全ての穴の位置を決める
  const pits = layouts
    .slice(0, -1)
    .map((_, i) => (dice.chance({ kind: 'Pitfall' }, pitfallPercent / 100) ? board.dig(i + 1) : undefined))
  const pitfalls = pits.map((pit) =>
    pit ? [{ x: pit.x, y: pit.y, dropsTo: board.land(pit.depth + 1) }] : [],
  )
  return {
    entrance,
    floors: stairs.map((own, i) => ({ stairs: own, pitfalls: pitfalls[i] ?? [] })),
    elevators,
  }
}

/** 抽選の結果によって失敗することがないよう、最も狭い部屋だけでも置ききれるかを先に調べる */
function requireUsable(floorCount: number, { layout, connection }: DeepReadonly<Rules>): void {
  const least = layout.minRoomWidth * layout.minRoomHeight
  const isUsable =
    connection.minElevatorFloors <= floorCount &&
    least >= MOST_STAIRS_PER_WING &&
    // どの階にも、部屋は2つ以上ある
    least * 2 >= MOST_STAIRS + connection.maxElevators + PIT_CELLS
  if (!isUsable) throw new Error('rules.json の connection と layout の数値では、階段などを置ききれない')
}

// --- 結ぶ組を決める -----------------------------------------------------------

/** 全ての階の全てのまとまりが1つにつながる、最少の階段の組。分かれていない階の間には、もう1組足すことがある */
function flightsOf(layouts: readonly FloorLayout[], extraPercent: number, dice: Dice): Flight[] {
  const wings = layouts.map(({ rooms }, i) =>
    [...new Set(rooms.map(({ wing }) => wing))].map((wing): Wing => ({ depth: i + 1, wing })),
  )
  const between = wings
    .slice(1)
    .map((lowers, i) =>
      itemAt(wings, i).flatMap((upper) => lowers.map((lower): Flight => ({ upper, lower }))),
    )

  const joined = new Map(wings.flat().map((wing) => [wing, wing]))
  const needed = shuffle({ kind: 'StairsOrder' }, between.flat(), dice).filter(({ upper, lower }) => {
    const kept = joined.get(upper)
    const gone = joined.get(lower)
    if (!kept || kept === gone) return false
    for (const [wing, group] of joined) if (group === gone) joined.set(wing, kept)
    return true
  })
  const extra = between
    .filter((flights) => flights.length === 1)
    .filter(() => dice.chance({ kind: 'ExtraStairs' }, extraPercent / 100))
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

/** 使ったマスを覚えておき、同じマスを2度選ばない */
function createBoard(layouts: readonly FloorLayout[], dice: Dice) {
  const used = layouts.map(() => new Set<string>())
  const freeCells = (depth: number, room: Room): Cell[] =>
    cellsOf(room).filter((cell) => !itemAt(used, depth - 1).has(keyOf(cell)))
  const choose = (depth: number, cells: readonly Cell[]): Position => {
    const { x, y } = dice.pick({ kind: 'LinkCell' }, cells)
    itemAt(used, depth - 1).add(keyOf({ x, y }))
    return { depth, x, y }
  }

  return {
    /** 階段かエレベーター。置いた数の最も少ない部屋から選ぶ */
    place({ depth, wing }: { readonly depth: number; readonly wing?: number }): Position {
      const rooms = itemAt(layouts, depth - 1)
        .rooms.filter((room) => wing === undefined || room.wing === wing)
        .map((room) => ({ free: freeCells(depth, room), count: room.width * room.height }))
        .filter(({ free }) => free.length > 0)
        .map(({ free, count }) => ({ free, placed: count - free.length }))
      const fewest = Math.min(...rooms.map(({ placed }) => placed))
      const room = dice.pick(
        { kind: 'LinkRoom' },
        rooms.filter(({ placed }) => placed === fewest),
      )
      return choose(depth, room.free)
    },
    /** 落とし穴。部屋やドアへの通り道をふさがない所がなければ、掘らない */
    dig(depth: number): Position | undefined {
      const { rooms, doors } = itemAt(layouts, depth - 1)
      const candidates = rooms
        // 縦も横も2マス以上あれば、1マスがふさがっても、残りはつながっている
        .filter(({ width, height }) => width >= 2 && height >= 2)
        .map((room) => freeCells(depth, room).filter((cell) => !doors.some((door) => isBeside(door, cell))))
        .filter((cells) => cells.length > 0)
      return candidates.length > 0 ? choose(depth, dice.pick({ kind: 'LinkRoom' }, candidates)) : undefined
    },
    /** 落とし穴から落ちる先 */
    land(depth: number): Position {
      const candidates = itemAt(layouts, depth - 1)
        .rooms.map((room) => freeCells(depth, room))
        .filter((cells) => cells.length > 0)
      return choose(depth, dice.pick({ kind: 'LinkRoom' }, candidates))
    },
  }
}

const keyOf = ({ x, y }: Cell): string => `${x},${y}`
const isBeside = (a: Cell, b: Cell): boolean => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1
const cellsOf = ({ x, y, width, height }: Room): Cell[] =>
  Array.from({ length: width * height }, (_, i) => ({ x: x + (i % width), y: y + Math.floor(i / width) }))
