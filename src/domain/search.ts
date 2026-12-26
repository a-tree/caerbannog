import { SIDES } from './areas.ts'
import { isGround, isSameCell, placeOf, withFloor, type Cell, MARK } from './cells.ts'
import type { Game } from './game.ts'
import { ableMembers } from './party.ts'
import { accept, type Accepted, type Context, type GameEvent } from './result.ts'
import { rowOf } from './tables.ts'
import { distance, eyesOf, hasLineOfSight } from './vision.ts'

/** 見つける確率を上げる呪文（REQ-54） */
const REVEALS = 'calific'

/**
 * 周囲の隠しドアと罠を、1つずつ確率で見つける（REQ-53, 54）。turn は呼ぶ側が進める。
 * 明るさにはよらないが、壁とドアの向こうは探さない
 */
export function search(game: Game, context: Context): Accepted {
  const { dungeon, position, floor } = placeOf(game)
  const { probability, range } = skillOf(game, context)
  const eyes = eyesOf(floor, position)
  const isOpen = (cell: Cell) => eyes.some((eye) => hasLineOfSight(floor, eye, cell))
  /** ドアは、手前の壁に遮られないように、出入りする側のマスで調べる */
  const reaches = (cell: Cell): boolean => {
    const away = distance(position, cell)
    if (away <= 1 || away > range) return away <= 1
    if (isGround(floor, cell)) return isOpen(cell)
    return SIDES.some(({ dx, dy }) => {
      const side = { x: cell.x + dx, y: cell.y + dy }
      return isGround(floor, side) && isOpen(side)
    })
  }
  const finds = (cell: Cell) => reaches(cell) && context.dice.chance({ kind: 'SearchFinds' }, probability)
  const doors = floor.doors.filter((door) => door.hidden && finds(door))
  const traps = floor.traps.filter((trap) => trap.state === 'Hidden' && finds(trap))
  const found: readonly Cell[] = [...doors, ...traps]
  if (found.length === 0) return accept(game, [{ type: 'NothingFound' }])

  const events: GameEvent[] = [
    ...doors.map(() => ({ type: 'HiddenDoorFound' as const })),
    ...traps.map(({ trapType }) => ({ type: 'TrapFound' as const, trapType })),
  ]
  const changed = {
    ...floor,
    doors: floor.doors.map((door) => (doors.includes(door) ? { ...door, hidden: false } : door)),
    traps: floor.traps.map((trap) =>
      traps.includes(trap) ? { ...trap, state: 'Discovered' as const } : trap,
    ),
    // 暗くて見えない所で見つけた物も、地図に残す（REQ-185）
    explored: floor.explored.map((row, y) =>
      Array.from(row, (mark, x) =>
        found.some((cell) => isSameCell(cell, { x, y })) ? MARK.Seen : mark,
      ).join(''),
    ),
  }
  return accept({ ...game, dungeon: withFloor(dungeon, changed) }, events)
}

/** 行動可能な者のうち、最も上手い者に合わせる。確率と範囲は別々に選ぶ */
function skillOf(game: Game, { rules, tables }: Context): { probability: number; range: number } {
  const { calificPercent, maxPercent } = rules.exploration
  const skills = ableMembers(game).map(({ class: id, level }) => {
    const { percent, perLevel, levelsPerRange } = rowOf(tables.exploration.classes, id).search
    return {
      percent: percent + perLevel * level,
      range: 1 + (levelsPerRange === null ? 0 : Math.floor(level / levelsPerRange)),
    }
  })
  const bonus = game.party.activeEffects.some(({ spell }) => spell === REVEALS) ? calificPercent : 0
  const percent = Math.max(0, ...skills.map((skill) => skill.percent)) + bonus
  return {
    probability: Math.min(maxPercent, percent) / 100,
    range: Math.max(1, ...skills.map((skill) => skill.range)),
  }
}
