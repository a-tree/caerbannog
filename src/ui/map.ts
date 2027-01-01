import { isGround, isSameCell, placeOf, type Cell, type FloorView, MARK } from '../domain/cells.ts'
import { definitionOf } from '../domain/equipment.ts'
import type { Game } from '../domain/game.ts'
import { isGoalOpen } from '../domain/scenario.ts'
import type { Tables } from '../domain/tables.ts'
import { visibleCells, visibleMonsters } from '../domain/vision.ts'

// 今いる階を文字で描く。記号の正は docs/requirements/glossary.md の「移動画面の記号」

/** 同じ見え方の、続いた文字 */
export interface Segment {
  readonly text: string
  /** 今見えているか。false なら、覚えているだけ */
  readonly visible: boolean
}
interface Size {
  readonly width: number
  readonly height: number
}

/** 地図の呪文で分かる物。階段とエレベーター */
const MAPPED: ReadonlySet<string> = new Set(['>', '<', '~'])

/** パーティを中心に size の範囲を描く。階の端では寄せる。size を省くか、階より広ければ、階の全体を描く */
export function drawMap(game: Game, tables: Tables, size?: Size): Segment[][] {
  const { position, floor } = placeOf(game)
  const visible = visibleCells(game, tables)
  const things = placedThings(game, tables)
  const seenMonsters = visibleMonsters(game, tables)
  const monsters = floor.monsters.filter(({ id }) => seenMonsters.includes(id))

  const symbolAt = (cell: Cell, isVisible: boolean): string => {
    if (isSameCell(cell, position)) return '@'
    const mark = floor.explored[cell.y]?.[cell.x]
    const symbols = things.get(keyOf(cell)) ?? []
    // 地図で知っただけのマスにある物は、見るまで分からない（REQ-95）
    if (!isVisible && mark === MARK.Mapped)
      return symbols.find((s) => MAPPED.has(s)) ?? terrainAt(floor, cell)
    if (!isVisible && mark !== MARK.Seen) return ' '
    const monster = monsters.find((party) => isSameCell(party, cell))
    return monster?.letter ?? symbols[0] ?? terrainAt(floor, cell)
  }
  const across = windowOf(position.x, size?.width, floor.width)
  return windowOf(position.y, size?.height, floor.height).map((y) => {
    const row: { text: string; visible: boolean }[] = []
    for (const x of across) {
      const cell = { x, y }
      const isVisible = visible.has(cell) || isSameCell(cell, position)
      const text = symbolAt(cell, isVisible)
      const last = row.at(-1)
      if (last?.visible === isVisible) last.text += text
      else row.push({ text, visible: isVisible })
    }
    return row
  })
}

/** そのマスにある物の記号。優先して表示する順。見つけていない罠は含めない */
export const thingsAt = (game: Game, tables: Tables, cell: Cell): readonly string[] =>
  placedThings(game, tables).get(keyOf(cell)) ?? []

const keyOf = ({ x, y }: Cell): string => `${x},${y}`

/** 階にある物の記号を、マスごとに、優先して表示する順に並べたもの */
function placedThings(game: Game, tables: Tables): Map<string, string[]> {
  const { dungeon, scenario, position, floor } = placeOf(game)
  const { depth } = position
  const placed = new Map<string, string[]>()
  const put = (symbol: string, cells: readonly Cell[]) => {
    for (const cell of cells) {
      const symbols = placed.get(keyOf(cell)) ?? []
      if (!symbols.includes(symbol)) placed.set(keyOf(cell), [...symbols, symbol])
    }
  }
  // 階段や罠は、上に品が落ちていても分かるように、先に並べる
  for (const stairs of floor.stairs) put(stairs.direction === 'Down' ? '>' : '<', [stairs])
  const stops = dungeon.elevators.flatMap((elevator) => elevator.stops.map((stop) => stop.position))
  put(
    '~',
    stops.filter((stop) => stop.depth === depth),
  )
  put(
    '^',
    floor.traps.filter(({ state }) => state === 'Discovered'),
  )
  put('"', [...floor.keyItems, ...floor.collectionItems])
  put(
    '$',
    floor.chests.filter(({ opened }) => !opened),
  )
  put('?', floor.oneTimeEvents)
  if (isGoalOpen(scenario) && dungeon.goalAt.depth === depth) put('?', [dungeon.goalAt])
  put('!', floor.repeatableEvents)
  for (const { x, y, item } of floor.items) put(itemSymbol(item.definitionId, tables), [{ x, y }])
  put(
    '_',
    dungeon.markers.filter((marker) => marker.depth === depth),
  )
  return placed
}

function itemSymbol(definitionId: string, tables: Tables): string {
  const { kind } = definitionOf(definitionId, tables)
  return kind === 'Weapon' || kind === 'Ammo' ? ')' : kind === 'Armor' ? ']' : '%'
}

/** 見つけていない隠しドアは、壁に見せる（REQ-186） */
function terrainAt(floor: FloorView, { x, y }: Cell): string {
  const terrain = floor.terrain[y]?.[x] ?? ' '
  if (!floor.doors.some((door) => door.hidden && isSameCell(door, { x, y }))) return terrain
  // 左右が通れるなら、縦の壁にあるドア
  return isGround(floor, { x: x - 1, y }) || isGround(floor, { x: x + 1, y }) ? '|' : '-'
}

/** center を真ん中にした length 個の番号。0〜total の端では寄せる */
function windowOf(center: number, length = Infinity, total: number): number[] {
  const count = Math.min(length, total)
  const start = Math.max(0, Math.min(center - Math.floor(count / 2), total - count))
  return Array.from({ length: count }, (_, i) => start + i)
}
