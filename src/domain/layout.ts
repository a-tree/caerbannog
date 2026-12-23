import type { Rules } from '../generated/rules.ts'
import type { Door } from '../generated/save-data.ts'
import type { Dice, Question } from './dice.ts'
import type { DeepReadonly } from './game.ts'

// 1つの階の部屋と道を作る。方法は docs/design/dungeon-generation.md の「1つの階の部屋と道」

/** 部屋の床の範囲。壁は含まない */
export interface Room {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  /** 階の中で歩いて行き来できるまとまりの番号。ドアは開けられるものとする */
  readonly wing: number
}
/** 1つの階の部屋と道。階段や中身はまだない */
export interface FloorLayout {
  readonly terrain: string[]
  readonly lighting: string[]
  readonly doors: Door[]
  readonly rooms: readonly Room[]
}

type LayoutRules = DeepReadonly<Rules>['layout']
/** 横か縦の、マスの範囲。start と end を含む */
interface Span {
  readonly start: number
  readonly end: number
}
/** 升目に置いたもの。範囲は壁を含む。道だけの升目（isRoom が false）は1マス */
interface Block {
  readonly across: Span
  readonly down: Span
  readonly isRoom: boolean
}
/** 隣り合う2つの升目の組。first が左か上 */
interface Pair {
  readonly first: number
  readonly second: number
  readonly direction: 'across' | 'down'
}

/** 部屋の両側の壁 */
const WALLS = 2
/** 升目の間に空けるマス */
const GAP = 1

export function layFloor(depth: number, rules: DeepReadonly<Rules>, dice: Dice): FloorLayout {
  const { floor, layout } = rules
  requireUsable(rules)
  const columns = divide(floor.width, layout.minColumns, layout.maxColumns, layout.minRoomWidth, dice)
  const rows = divide(floor.height, layout.minRows, layout.maxRows, layout.minRoomHeight, dice)

  const blocks = placeBlocks(columns, rows, layout, dice)
  const { paths, wingOf } = connect(pairsOf(columns.length, rows.length), blocks, layout, dice)
  return draw(depth, rules, dice, blocks, paths, wingOf)
}

/** 抽選の結果によって失敗することがないよう、最も細かく分けたときに入るかを先に調べる */
function requireUsable({ floor, layout }: DeepReadonly<Rules>): void {
  const { minColumns, maxColumns, minRows, maxRows, minRoomWidth, minRoomHeight } = layout
  const isUsable =
    minColumns <= maxColumns &&
    minRows <= maxRows &&
    minColumns * minRows >= 2 &&
    Math.floor(floor.width / maxColumns) >= leastCell(minRoomWidth) &&
    Math.floor(floor.height / maxRows) >= leastCell(minRoomHeight)
  if (!isUsable) throw new Error('rules.json の layout の数値では、階に部屋を並べられない')
}
const leastCell = (minRoom: number): number => minRoom + WALLS + GAP

/** 横か縦を、升目に分ける。区切りの位置を、最少の部屋が入る範囲でずらす */
function divide(length: number, min: number, max: number, minRoom: number, dice: Dice): Span[] {
  const count = dice.roll({ kind: 'GridSize' }, min, max)
  const size = Math.floor(length / count)
  const shift = Math.floor((size - leastCell(minRoom)) / 2)
  const lines = Array.from({ length: count + 1 }, (_, i) => {
    if (i === 0) return 0
    if (i === count) return length
    return i * size + dice.roll({ kind: 'GridLine' }, -shift, shift)
  })
  return lines.slice(1).map((next, i) => ({ start: lines[i] ?? 0, end: next - GAP - 1 }))
}

// --- 升目に部屋を置く ---------------------------------------------------------

function placeBlocks(
  columns: readonly Span[],
  rows: readonly Span[],
  { junctionPercent, minRoomWidth, minRoomHeight }: LayoutRules,
  dice: Dice,
): Block[] {
  const cells = rows.flatMap((down) => columns.map((across) => ({ across, down })))
  // 部屋を2つ以上残すため、先頭の2つは必ず部屋にする
  const order = shuffle({ kind: 'CellOrder' }, [...cells.keys()], dice)
  const junctions = new Set(
    order.slice(2).filter(() => dice.chance({ kind: 'CellIsJunction' }, junctionPercent / 100)),
  )
  return cells.map(({ across, down }, cell) => {
    const isRoom = !junctions.has(cell)
    return {
      across: within(across, isRoom ? minRoomWidth + WALLS : 1, isRoom, dice),
      down: within(down, isRoom ? minRoomHeight + WALLS : 1, isRoom, dice),
      isRoom,
    }
  })
}

/** 範囲の中に、least マス以上（canGrow でなければちょうど least マス）の範囲を決める */
function within({ start, end }: Span, least: number, canGrow: boolean, dice: Dice): Span {
  const size = canGrow ? dice.roll({ kind: 'RoomPlace' }, least, end - start + 1) : least
  const from = dice.roll({ kind: 'RoomPlace' }, start, end - size + 1)
  return { start: from, end: from + size - 1 }
}

// --- 升目をつなぐ -------------------------------------------------------------

function pairsOf(columns: number, rows: number): Pair[] {
  const pairs: Pair[] = []
  for (let cell = 0; cell < columns * rows; cell++) {
    if ((cell + 1) % columns !== 0) pairs.push({ first: cell, second: cell + 1, direction: 'across' })
    if (cell + columns < columns * rows) {
      pairs.push({ first: cell, second: cell + columns, direction: 'down' })
    }
  }
  return pairs
}

/** 道を通す組と、升目ごとの wing の番号を決める */
function connect(
  pairs: readonly Pair[],
  blocks: readonly Block[],
  { splitPercent, extraPathPercent }: LayoutRules,
  dice: Dice,
): { paths: Pair[]; wingOf: number[] } {
  const all = shuffle({ kind: 'PathOrder' }, pairs, dice)
  const tree: Pair[] = []
  for (const pair of all) {
    const groups = groupsOf(blocks.length, tree)
    if (groups[pair.first] !== groups[pair.second]) tree.push(pair)
  }

  let kept = tree
  if (dice.chance({ kind: 'FloorSplit' }, splitPercent / 100)) {
    // 部屋は2つ以上あるので、その間のどこかで切れば、両側に部屋が残る
    const cuts = tree
      .map((cut) => tree.filter((pair) => pair !== cut))
      .filter((rest) => {
        const groups = groupsOf(blocks.length, rest)
        return new Set(groups.filter((_, cell) => blocks[cell]?.isRoom)).size === 2
      })
    kept = dice.pick({ kind: 'FloorSplit' }, cuts)
  }

  const groups = groupsOf(blocks.length, kept)
  const extra = all.filter(
    (pair) =>
      !tree.includes(pair) &&
      groups[pair.first] === groups[pair.second] &&
      dice.chance({ kind: 'ExtraPath' }, extraPathPercent / 100),
  )
  const numbers = [...new Set(groups)]
  return { paths: [...kept, ...extra], wingOf: groups.map((group) => numbers.indexOf(group)) }
}

/** 升目ごとの、つながっているまとまりの印。同じまとまりなら同じ値 */
function groupsOf(count: number, paths: readonly Pair[]): number[] {
  return paths.reduce<number[]>(
    (groups, { first, second }) =>
      groups.map((group) => (group === groups[second] ? (groups[first] ?? group) : group)),
    Array.from({ length: count }, (_, cell) => cell),
  )
}

// --- 地図に描く ---------------------------------------------------------------

function draw(
  depth: number,
  { floor, layout }: DeepReadonly<Rules>,
  dice: Dice,
  blocks: readonly Block[],
  paths: readonly Pair[],
  wingOf: readonly number[],
): FloorLayout {
  const terrain = Array.from({ length: floor.height }, () => Array<string>(floor.width).fill(' '))
  const lighting = Array.from({ length: floor.height }, () => Array<string>(floor.width).fill('D'))
  const doors: Door[] = []
  const rooms: Room[] = []
  /** 地下1階には起きず、深いほど起きやすいこと */
  const deeper = (question: Question, percentPerDepth: number) =>
    dice.chance(question, (percentPerDepth * (depth - 1)) / 100)

  blocks.forEach(({ across, down, isRoom }, cell) => {
    if (!isRoom) {
      fill(terrain, across, down, '#')
      return
    }
    const inside = { across: shrink(across), down: shrink(down) }
    fill(terrain, across, down, '-')
    fill(terrain, across, inside.down, '|')
    fill(terrain, inside.across, inside.down, '.')
    const light = deeper({ kind: 'RoomLighting' }, layout.darkZonePercentPerDepth)
      ? 'Z'
      : deeper({ kind: 'RoomLighting' }, layout.darkRoomPercentPerDepth)
        ? 'D'
        : 'L'
    fill(lighting, across, down, light)
    rooms.push({
      x: inside.across.start,
      y: inside.down.start,
      width: sizeOf(inside.across),
      height: sizeOf(inside.down),
      wing: wingOf[cell] ?? 0,
    })
  })

  for (const { first, second, direction } of paths) {
    const from = blocks[first]
    const to = blocks[second]
    if (!from || !to) throw new Error('升目がない')
    /** 道の進む向きを along、それと直角の向きを side とする */
    const side = direction === 'across' ? 'down' : 'across'
    const put = (along: Span, across: Span, mark: string) => {
      if (direction === 'across') fill(terrain, along, across, mark)
      else fill(terrain, across, along, mark)
    }
    const exitOf = (block: Block) => {
      const { start, end } = block.isRoom ? shrink(block[side]) : block[side]
      return dice.roll({ kind: 'PathRoute' }, start, end)
    }
    const exits = [exitOf(from), exitOf(to)] as const
    const edges = [from[direction].end, to[direction].start] as const
    // 曲がる位置は2つの間に限るので、どちらの部屋とも重ならない
    const turn = dice.roll({ kind: 'PathRoute' }, edges[0] + 1, edges[1] - 1)
    put({ start: edges[0] + 1, end: turn }, at(exits[0]), '#')
    put(at(turn), { start: Math.min(...exits), end: Math.max(...exits) }, '#')
    put({ start: turn, end: edges[1] - 1 }, at(exits[1]), '#')

    for (const [i, block] of [from, to].entries()) {
      if (!block.isRoom) continue
      const edge = edges[i] ?? 0
      const exit = exits[i] ?? 0
      put(at(edge), at(exit), '+')
      doors.push({
        ...(direction === 'across' ? { x: edge, y: exit } : { x: exit, y: edge }),
        hidden: deeper({ kind: 'DoorHidden' }, layout.hiddenDoorPercentPerDepth),
        locked: deeper({ kind: 'DoorLocked' }, layout.lockedDoorPercentPerDepth),
        conditionId: null,
      })
    }
  }
  const join = (grid: string[][]) => grid.map((row) => row.join(''))
  return { terrain: join(terrain), lighting: join(lighting), doors, rooms }
}

const at = (position: number): Span => ({ start: position, end: position })
const shrink = ({ start, end }: Span): Span => ({ start: start + 1, end: end - 1 })
const sizeOf = ({ start, end }: Span): number => end - start + 1

function fill(grid: string[][], across: Span, down: Span, mark: string): void {
  for (const row of grid.slice(down.start, down.end + 1)) row.fill(mark, across.start, across.end + 1)
}

function shuffle<T>(question: Question, items: readonly T[], dice: Dice): T[] {
  const left = [...items]
  return items.map(() => {
    const [item] = left.splice(dice.roll(question, 0, left.length - 1), 1)
    return item as T
  })
}
