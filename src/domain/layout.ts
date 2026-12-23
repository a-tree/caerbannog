import type { Rules } from '../generated/rules.ts'
import type { Floor } from '../generated/save-data.ts'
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
export interface FloorLayout extends Pick<Floor, 'terrain' | 'lighting' | 'doors'> {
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
/**
 * 升目の間に空けるマス。1 にすると、ドアに挟まれた1マスだけの道ができ、
 * 空きマスを残す規則（INV-15、REQ-164）のためにモンスターが通れなくなる
 */
const GAP = 2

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
    minRoomWidth * minRoomHeight >= 2 &&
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
  return lines.slice(1).map((next, i) => ({ start: itemAt(lines, i), end: next - GAP - 1 }))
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
  const size = canGrow ? dice.roll({ kind: 'RoomSize' }, least, end - start + 1) : least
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
  let joinedSoFar = groupsOf(blocks.length, [])
  for (const pair of all) {
    if (joinedSoFar[pair.first] === joinedSoFar[pair.second]) continue
    tree.push(pair)
    joinedSoFar = merge(joinedSoFar, pair)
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
  return paths.reduce(
    merge,
    Array.from({ length: count }, (_, cell) => cell),
  )
}
function merge(groups: readonly number[], { first, second }: Pair): number[] {
  const kept = itemAt(groups, first)
  const gone = itemAt(groups, second)
  return groups.map((group) => (group === gone ? kept : group))
}

// --- 地図に描く ---------------------------------------------------------------

type Terrain = ' ' | '.' | '#' | '-' | '|' | '+'
type Light = 'L' | 'D' | 'Z'
type Grid<Mark> = Mark[][]
/** 地下1階には起きず、深いほど起きやすいこと */
type Deeper = (question: Question, percentPerDepth: number) => boolean

function draw(
  depth: number,
  { floor, layout }: DeepReadonly<Rules>,
  dice: Dice,
  blocks: readonly Block[],
  paths: readonly Pair[],
  wingOf: readonly number[],
): FloorLayout {
  const terrain = gridOf<Terrain>(floor, ' ')
  const lighting = gridOf<Light>(floor, 'D')
  const deeper: Deeper = (question, percentPerDepth) =>
    dice.chance(question, (percentPerDepth * (depth - 1)) / 100)

  const rooms = blocks.flatMap((block, cell): Room[] => {
    if (!block.isRoom) {
      fill(terrain, block.across, block.down, '#')
      return []
    }
    fill(lighting, block.across, block.down, lightOf(layout, deeper))
    return [{ ...drawRoom(terrain, block), wing: itemAt(wingOf, cell) }]
  })
  const doors = paths
    .flatMap((path) => drawPath(terrain, blocks, path, dice))
    .map((position) => ({
      ...position,
      hidden: deeper({ kind: 'DoorHidden' }, layout.hiddenDoorPercentPerDepth),
      locked: deeper({ kind: 'DoorLocked' }, layout.lockedDoorPercentPerDepth),
      conditionId: null,
    }))
  return { terrain: terrain.map(joined), lighting: lighting.map(joined), doors, rooms }
}

function lightOf(layout: LayoutRules, deeper: Deeper): Light {
  if (deeper({ kind: 'RoomIsDarkZone' }, layout.darkZonePercentPerDepth)) return 'Z'
  return deeper({ kind: 'RoomIsDark' }, layout.darkRoomPercentPerDepth) ? 'D' : 'L'
}

function drawRoom(terrain: Grid<Terrain>, { across, down }: Block): Omit<Room, 'wing'> {
  const inside = { across: shrink(across), down: shrink(down) }
  fill(terrain, across, down, '-')
  fill(terrain, across, inside.down, '|')
  fill(terrain, inside.across, inside.down, '.')
  return {
    x: inside.across.start,
    y: inside.down.start,
    width: sizeOf(inside.across),
    height: sizeOf(inside.down),
  }
}

/** 道を描き、部屋に着く所をドアにする。ドアの位置を返す */
function drawPath(
  terrain: Grid<Terrain>,
  blocks: readonly Block[],
  { first, second, direction }: Pair,
  dice: Dice,
): { x: number; y: number }[] {
  const from = itemAt(blocks, first)
  const to = itemAt(blocks, second)
  // 道の進む向きを along、それと直角の向きを sideways とする
  const isAcross = direction === 'across'
  const put = (along: Span, sideways: Span, mark: Terrain) => {
    if (isAcross) fill(terrain, along, sideways, mark)
    else fill(terrain, sideways, along, mark)
  }
  const endOf = (block: Block, edge: number) => {
    const wall = isAcross ? block.down : block.across
    const { start, end } = block.isRoom ? shrink(wall) : wall
    return { isRoom: block.isRoom, edge, exit: dice.roll({ kind: 'PathExit' }, start, end) }
  }
  const near = endOf(from, from[direction].end)
  const far = endOf(to, to[direction].start)

  // 曲がる位置は2つの間に限るので、どちらの部屋とも重ならない
  const turn = dice.roll({ kind: 'PathTurn' }, near.edge + 1, far.edge - 1)
  put({ start: near.edge + 1, end: turn }, only(near.exit), '#')
  put(only(turn), { start: Math.min(near.exit, far.exit), end: Math.max(near.exit, far.exit) }, '#')
  put({ start: turn, end: far.edge - 1 }, only(far.exit), '#')

  return [near, far]
    .filter(({ isRoom }) => isRoom)
    .map(({ edge, exit }) => {
      put(only(edge), only(exit), '+')
      return isAcross ? { x: edge, y: exit } : { x: exit, y: edge }
    })
}

const only = (position: number): Span => ({ start: position, end: position })
const shrink = ({ start, end }: Span): Span => ({ start: start + 1, end: end - 1 })
const sizeOf = ({ start, end }: Span): number => end - start + 1
const joined = (row: readonly string[]): string => row.join('')

function gridOf<Mark>({ width, height }: { width: number; height: number }, mark: Mark): Grid<Mark> {
  return Array.from({ length: height }, () => Array<Mark>(width).fill(mark))
}
function fill<Mark>(grid: Grid<Mark>, across: Span, down: Span, mark: NoInfer<Mark>): void {
  for (const row of grid.slice(down.start, down.end + 1)) row.fill(mark, across.start, across.end + 1)
}

function itemAt<T>(items: readonly T[], index: number): T {
  const item = items[index]
  if (item === undefined) throw new Error(`${index} 番目がない`)
  return item
}
function shuffle<T>(question: Question, items: readonly T[], dice: Dice): T[] {
  const left = [...items]
  return items.flatMap(() => left.splice(dice.roll(question, 0, left.length - 1), 1))
}
