import { isFloating, springNearby, type Arrival } from './arrival.ts'
import { canStep, isSameCell, placeOf, STEPS, withFloor, type Direction, type FloorView } from './cells.ts'
import { memberOf } from './equipment.ts'
import type { Game } from './game.ts'
import { reject, type Context, type Rejected } from './result.ts'
import { rowOf } from './tables.ts'

/** 床の罠を解除する。宝箱の罠は chest.ts */
export interface DisarmCommand {
  readonly type: 'DisarmTrap'
  readonly character: number
  readonly target: TrapTarget
}
type Member = Game['roster'][number]
/** パーティから見た、罠の場所。Here は足元 */
export type TrapTarget = Direction | 'Here'

/** そこにある、発見済みで未解除の罠。隣は、歩いて入れるマスだけ */
export function trapToward(game: Game, target: TrapTarget): FloorView['traps'][number] | undefined {
  const { position, floor } = placeOf(game)
  const { dx, dy } = target === 'Here' ? { dx: 0, dy: 0 } : STEPS[target]
  const cell = { x: position.x + dx, y: position.y + dy }
  if (target !== 'Here' && !canStep(floor, position, cell)) return undefined
  return floor.traps.find((trap) => trap.state === 'Discovered' && isSameCell(trap, cell))
}

/** 罠を解除してみる（REQ-57, 58）。失敗しても turn は進む。turn は呼ぶ側が進める */
export function disarmTrap(
  game: Game,
  { character, target }: DisarmCommand,
  context: Context,
): Arrival | Rejected {
  const member = memberOf(game, character)
  if (!member) return reject('NotInParty')
  if (member.status !== 'Ok') return reject('NotOk')
  const trap = trapToward(game, target)
  if (!trap) return reject('NoTrap')

  const { dungeon, position, floor } = placeOf(game)
  if (attemptDisarm(member, position.depth, context)) {
    const traps = floor.traps.map((t) => (t === trap ? { ...t, state: 'Disarmed' as const } : t))
    return {
      type: 'Accepted',
      game: { ...game, dungeon: withFloor(dungeon, { ...floor, traps }) },
      events: [{ type: 'TrapDisarmed', character, trapType: trap.trapType }],
      next: 'Stay',
    }
  }
  const failed = { type: 'DisarmFailed', character } as const
  if (isFloating(game) || !slips(member, 'DisarmSlips', context))
    return { type: 'Accepted', game, events: [failed], next: 'Stay' }
  const sprung = springNearby(game, trap, context)
  return { ...sprung, events: [failed, ...sprung.events] }
}

/** 罠を外せたか（REQ-57, 194）。床と宝箱で同じ */
export function attemptDisarm(
  { id, class: chosen, level }: Member,
  depth: number,
  { dice, rules, tables }: Context,
): boolean {
  const { classes, disarming } = tables.exploration
  const probability = Math.max(0, level - depth + rowOf(classes, chosen).disarm) / disarming.die
  return dice.chance(
    { kind: 'DisarmSucceeds', character: id },
    Math.min(rules.exploration.maxPercent / 100, probability),
  )
}

/** 失敗した者が、罠を作動させてしまうか（REQ-58, 192, 194） */
export const slips = (
  { id, attributes }: Member,
  kind: 'DisarmSlips' | 'InspectSlips',
  { dice, tables }: Context,
): boolean =>
  dice.roll({ kind, character: id }, 0, tables.exploration.disarming.agilityDie - 1) >= attributes.agility
