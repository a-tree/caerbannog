import type { Position } from '../generated/save-data.ts'
import { SIDES } from './areas.ts'
import { doorAt, floorAt, isGround, isSameCell, withFloor, type Cell, type FloorView } from './cells.ts'
import type { DeepReadonly, Game } from './game.ts'
import { rowOf, type Tables } from './tables.ts'

// パーティから見えるマス（REQ-52, 127, 185, 186）

/** 今いる階の、見えるマス */
export interface Visible {
  has(cell: Cell): boolean
}

/** 隣のマスまで（REQ-52） */
const ADJACENT = 1
/** Dark のマスを明るくする呪文（REQ-32） */
const LIGHTS: ReadonlySet<string> = new Set(['milwa', 'lomilwa'])

/** 斜めも 1 と数える距離 */
const distance = (a: Cell, b: Cell): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))

/**
 * 壁とドアに遮られずに見通せるか（REQ-186）。両端のマスは調べない。
 * Math.round は .5 を常に正の向きに丸めるので、どちらから見ても同じマスを通り、同じ結果になる
 */
export function hasLineOfSight(floor: FloorView, a: Cell, b: Cell): boolean {
  const steps = distance(a, b)
  for (let i = 1; i < steps; i++) {
    const cell = {
      x: a.x + Math.round(((b.x - a.x) * i) / steps),
      y: a.y + Math.round(((b.y - a.y) * i) / steps),
    }
    if (!isGround(floor, cell)) return false
  }
  return true
}

/** 暗い所で見える距離。行動可能な者のうち、最も広い者に合わせる（REQ-127） */
function sightOf({ party, roster }: Game, { exploration }: Tables): number {
  const able = roster.filter((c) => party.members.includes(c.id) && c.status === 'Ok')
  return Math.max(ADJACENT, ...able.map((c) => rowOf(exploration.classes, c.class).sight))
}

export function visibleCells(game: Game, tables: Tables): Visible {
  const { position, activeEffects } = game.party
  if (!game.dungeon || !position) throw new Error('ダンジョンの中にいない')
  const floor = floorAt(game.dungeon, position.depth)
  const { width, height, lighting } = floor
  const lightAt = ({ x, y }: Cell) => lighting[y]?.[x]
  const seen = new Uint8Array(width * height)
  const visible: Visible = {
    has: ({ x, y }) => x >= 0 && x < width && y >= 0 && y < height && seen[y * width + x] === 1,
  }
  if (lightAt(position) === 'Z') return visible

  const sight = sightOf(game, tables)
  const hasLight = activeEffects.some(({ spell }) => LIGHTS.has(spell))
  const isLit = (cell: Cell) => lightAt(cell) === 'L' || (hasLight && lightAt(cell) === 'D')
  const eyes = eyesOf(floor, position)
  const cells = Array.from({ length: width * height }, (_, i) => ({ x: i % width, y: Math.floor(i / width) }))
  const isInSight = (cell: Cell) => eyes.some((eye) => hasLineOfSight(floor, eye, cell))

  /** 明るくて見えている床。囲む壁とドアも見える */
  const litGround: Cell[] = []
  for (const cell of cells) {
    if (lightAt(cell) === 'Z') continue
    const near = distance(position, cell) <= sight
    const lit = isLit(cell) && isGround(floor, cell)
    if (!(near || lit) || !isInSight(cell)) continue
    seen[cell.y * width + cell.x] = 1
    if (lit) litGround.push(cell)
  }
  // 壁は、線で調べると、手前の壁に遮られて見えない所ができる
  for (const { x, y } of litGround) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cell = { x: x + dx, y: y + dy }
        if (!isGround(floor, cell) && isLit(cell)) seen[cell.y * width + cell.x] = 1
      }
    }
  }
  return visible
}

/** 見る所。ドアのマスでは、両側のマスから見たものも合わせる。部屋の隅が、ドアの横の壁に遮られないようにするため */
function eyesOf(floor: FloorView, position: Cell): Cell[] {
  if (!doorAt(floor, position)) return [position]
  const sides = SIDES.map(({ dx, dy }) => ({ x: position.x + dx, y: position.y + dy }))
  return [position, ...sides.filter((cell) => isGround(floor, cell))]
}

/** 今見えるマスを、見た所として記録する（REQ-185） */
export function recordSeen(game: Game, tables: Tables): Game {
  const { dungeon, party } = game
  if (!dungeon || !party.position) throw new Error('ダンジョンの中にいない')
  const visible = visibleCells(game, tables)
  const floor = floorAt(dungeon, party.position.depth)
  const explored = floor.explored.map((row, y) =>
    Array.from(row, (mark, x) => (visible.has({ x, y }) ? '1' : mark)).join(''),
  )
  return { ...game, dungeon: withFloor(dungeon, { ...floor, explored }) }
}

/** 見えているモンスターパーティの番号（REQ-185） */
export function visibleMonsters(game: Game, tables: Tables): number[] {
  const { dungeon, party } = game
  if (!dungeon || !party.position) return []
  const visible = visibleCells(game, tables)
  return floorAt(dungeon, party.position.depth)
    .monsters.filter((monsters) => visible.has(monsters))
    .map(({ id }) => id)
}

/** そのマスに、足を止める物があるか（REQ-36）。見つけていない罠は、教えないように数えない */
export function hasLandmark(
  dungeon: DeepReadonly<Game['dungeon']>,
  position: DeepReadonly<Position>,
): boolean {
  if (!dungeon) return false
  const floor = floorAt(dungeon, position.depth)
  const things: readonly Cell[] = [
    ...[
      floor.doors,
      floor.stairs,
      floor.items,
      floor.keyItems,
      floor.oneTimeEvents,
      floor.repeatableEvents,
    ].flat(),
    ...floor.chests.filter(({ opened }) => !opened),
    ...floor.traps.filter(({ state }) => state === 'Discovered'),
    ...[
      ...dungeon.markers,
      ...dungeon.elevators.flatMap(({ stops }) => stops.map((stop) => stop.position)),
    ].filter(({ depth }) => depth === position.depth),
  ]
  return things.some((thing) => isSameCell(thing, position))
}
