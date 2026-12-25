import { isFloating, springNearby, type Arrival } from './arrival.ts'
import { canStep, isSameCell, placeOf, STEPS, withFloor, type Direction, type FloorView } from './cells.ts'
import type { Game } from './game.ts'
import { reject, type Context, type Rejected } from './result.ts'
import { rowOf } from './tables.ts'

/** 床の罠を解除する。宝箱の罠は Issue #8 */
export interface DisarmCommand {
  readonly type: 'DisarmTrap'
  readonly character: number
  readonly target: TrapTarget
}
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
  const { dice, rules, tables } = context
  const member = game.roster.find(({ id }) => id === character)
  if (!member || !game.party.members.includes(character)) return reject('NotInParty')
  if (member.status !== 'Ok') return reject('NotOk')
  const trap = trapToward(game, target)
  if (!trap) return reject('NoTrap')

  const { dungeon, position, floor } = placeOf(game)
  const { die, agilityDie } = tables.exploration.disarming
  const skill = rowOf(tables.exploration.classes, member.class).disarm
  const probability = Math.max(0, member.level - position.depth + skill) / die
  if (
    dice.chance(
      { kind: 'DisarmSucceeds', character },
      Math.min(rules.exploration.maxPercent / 100, probability),
    )
  ) {
    const traps = floor.traps.map((t) => (t === trap ? { ...t, state: 'Disarmed' as const } : t))
    return {
      type: 'Accepted',
      game: { ...game, dungeon: withFloor(dungeon, { ...floor, traps }) },
      events: [{ type: 'TrapDisarmed', character, trapType: trap.trapType }],
      next: 'Stay',
    }
  }
  const failed = { type: 'DisarmFailed', character } as const
  const slips =
    !isFloating(game) &&
    dice.roll({ kind: 'DisarmSlips', character }, 0, agilityDie - 1) >= member.attributes.agility
  if (!slips) return { type: 'Accepted', game, events: [failed], next: 'Stay' }
  const sprung = springNearby(game, trap, context)
  return { ...sprung, events: [failed, ...sprung.events] }
}
