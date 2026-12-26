import { SIDES } from './areas.ts'
import {
  doorAt,
  isGround,
  isSameCell,
  placeOf,
  STEPS,
  withFloor,
  type Cell,
  type FloorView,
  MARK,
} from './cells.ts'
import type { Game } from './game.ts'
import { ableMembers } from './party.ts'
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

/** 透明なモンスターが見えるようになる呪文（REQ-81） */
const REVEALS: ReadonlySet<string> = new Set(['basopic', 'masopic'])

/** 斜めも 1 と数える距離 */
export const distance = (a: Cell, b: Cell): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))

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
const sightOf = (game: Game, { exploration }: Tables): number =>
  Math.max(ADJACENT, ...ableMembers(game).map((c) => rowOf(exploration.classes, c.class).sight))

/** マスは、聞かれたときに調べる。少しのマスだけを聞くなら速い */
export function visibleCells(game: Game, tables: Tables): Visible {
  const { position, floor } = placeOf(game)
  const { lighting } = floor
  const lightAt = ({ x, y }: Cell) => lighting[y]?.[x]
  if (lightAt(position) === 'Z') return { has: () => false }

  const sight = sightOf(game, tables)
  const hasLight = game.party.activeEffects.some(({ spell }) => LIGHTS.has(spell))
  const isLit = (cell: Cell) => lightAt(cell) === 'L' || (hasLight && lightAt(cell) === 'D')
  const isNear = (cell: Cell) => distance(position, cell) <= sight
  const eyes = eyesOf(floor, position)
  const seesGround = (cell: Cell) =>
    isGround(floor, cell) &&
    lightAt(cell) !== 'Z' &&
    (isNear(cell) || isLit(cell)) &&
    eyes.some((eye) => hasLineOfSight(floor, eye, cell))
  // 壁とドアは、見えている床の隣なら見える。線で調べると、手前の壁に遮られて見えない所ができる
  const seesWall = (cell: Cell) =>
    Object.values(STEPS).some(({ dx, dy }) => {
      const ground = { x: cell.x + dx, y: cell.y + dy }
      return (isNear(cell) || (isLit(cell) && isLit(ground))) && seesGround(ground)
    })
  return {
    has: (cell) => {
      const light = lightAt(cell)
      if (light === undefined || light === 'Z') return false
      if (distance(position, cell) <= ADJACENT) return true
      return isGround(floor, cell) ? seesGround(cell) : seesWall(cell)
    },
  }
}

/** 見る所。ドアのマスでは、両側のマスから見たものも合わせる。部屋の隅が、ドアの横の壁に遮られないようにするため */
export function eyesOf(floor: FloorView, position: Cell): Cell[] {
  if (!doorAt(floor, position)) return [position]
  const sides = SIDES.map(({ dx, dy }) => ({ x: position.x + dx, y: position.y + dy }))
  return [position, ...sides.filter((cell) => isGround(floor, cell))]
}

/**
 * 今見えるマスと立っているマスを、見た所として記録する（REQ-185）。DarkZone では、立っているマスだけになる。Exploration で入力を待つ状態になるたびに呼ぶ。
 * 新しく見えた所がなければ、同じ game を返す
 */
export function recordSeen(game: Game, tables: Tables): Game {
  const { dungeon, position, floor } = placeOf(game)
  const visible = visibleCells(game, tables)
  const explored = floor.explored.map((row, y) =>
    Array.from(row, (mark, x) =>
      mark === MARK.Seen || isSameCell({ x, y }, position) || visible.has({ x, y }) ? MARK.Seen : mark,
    ).join(''),
  )
  if (explored.every((row, y) => row === floor.explored[y])) return game
  return { ...game, dungeon: withFloor(dungeon, { ...floor, explored }) }
}

/**
 * 今いる階の地形、階段、エレベーターを明らかにし、隠しドアを発見済みにする（REQ-95）。
 * 見たことのないマスと、壁に見えていた隠しドアは「地図で知っただけ」になり、そこにある物や条件は、見るまで分からない
 */
export function mapFloor(game: Game): Game {
  const { dungeon, floor } = placeOf(game)
  const isNew = (mark: string, cell: Cell) =>
    (mark === MARK.Unknown && floor.terrain[cell.y]?.[cell.x] !== ' ') || doorAt(floor, cell)?.hidden === true
  const explored = floor.explored.map((row, y) =>
    Array.from(row, (mark, x) => (isNew(mark, { x, y }) ? MARK.Mapped : mark)).join(''),
  )
  const doors = floor.doors.map((door) => ({ ...door, hidden: false }))
  return { ...game, dungeon: withFloor(dungeon, { ...floor, explored, doors }) }
}

/** 透明なモンスターも見えるか（REQ-81） */
export const seesInvisible = ({ party }: Game): boolean =>
  party.activeEffects.some(({ spell }) => REVEALS.has(spell))

/** 見えているモンスターパーティの番号（REQ-185）。全員が透明なら、BASOPIC か MASOPIC が有効な間だけ見える（REQ-81） */
export function visibleMonsters(game: Game, tables: Tables): number[] {
  const { monsters } = placeOf(game).floor
  if (monsters.length === 0) return []
  const visible = visibleCells(game, tables)
  const seesAll = seesInvisible(game)
  const isInvisible = ({ groups }: FloorView['monsters'][number]) =>
    groups.every(({ monsterId }) => rowOf(tables.monsters.monsters, monsterId).invisible)
  return monsters
    .filter((party) => visible.has(party) && (seesAll || !isInvisible(party)))
    .map(({ id }) => id)
}
