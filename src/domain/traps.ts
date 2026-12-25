import type { Position } from '../generated/save-data.ts'
import type { ArrowTrap, FloorTrap, PitTrap } from '../generated/t10-traps.ts'
import { floorAt, isGround, isSameCell, monsterAt, placeOf } from './cells.ts'
import { rollDice } from './dice.ts'
import { armorClass } from './equipment.ts'
import type { DeepReadonly, Game } from './game.ts'
import { safePlaces } from './judgement.ts'
import { ableMembers, isDead, isDown } from './party.ts'
import { resistChance } from './resistance.ts'
import { accept, type Accepted, type Context, type GameEvent } from './result.ts'
import { rowOf, type Tables } from './tables.ts'
import { loseHp } from './wipe.ts'

// 床の罠の効果（T-10）。作動させるのは arrival.ts

type Member = Game['roster'][number]

export const floorTrapOf = (trapType: string, { traps }: Tables): DeepReadonly<FloorTrap> =>
  rowOf(traps.floorTraps, trapType)

/** 床か宝箱の罠の、名前と文 */
export const trapTextOf = (
  trapType: string,
  { traps }: Tables,
): DeepReadonly<Pick<FloorTrap, 'id' | 'name' | 'text'>> =>
  rowOf([...traps.floorTraps, ...traps.chestTraps], trapType)

/** パーティを移す罠（Fall と Teleport）のほかの効果。知らせの順は、起きた順と同じ */
export function harm(
  game: Game,
  trap: DeepReadonly<Exclude<FloorTrap, { effect: 'Fall' | 'Teleport' }>>,
  context: Context,
): Accepted {
  switch (trap.effect) {
    case 'Pit':
      return openPit(game, trap, context)
    case 'Arrow':
      return shoot(game, trap, context)
    case 'SleepGas':
      return spreadGas(game, context)
    case 'Hold':
      return accept({ ...game, party: { ...game.party, heldTurns: trap.turns } })
  }
}

/** 死亡していない全員が、それぞれ素早さで避ける */
function openPit(game: Game, { damageSides }: DeepReadonly<PitTrap>, context: Context): Accepted {
  const { agilityDie } = context.tables.traps.evasion
  const { depth } = placeOf(game).position
  const amounts = new Map<number, number>()
  for (const { id, attributes } of membersInOrder(game).filter((c) => !isDead(c))) {
    const falls = chanceOf(agilityDie - 1 + depth - attributes.agility, agilityDie)
    if (context.dice.chance({ kind: 'TrapHits', character: id }, falls)) {
      amounts.set(id, rollDamage(id, diceCount(game, context), damageSides, context))
    }
  }
  return wound(game, amounts)
}

/** 戦闘不能でない1人を狙う */
function shoot(
  game: Game,
  { damageSides, hitBonus, poisons }: DeepReadonly<ArrowTrap>,
  context: Context,
): Accepted {
  const { dice, tables } = context
  const target = dice.pick(
    { kind: 'TrapTarget' },
    membersInOrder(game).filter((c) => !isDown(c)),
  )
  const { id } = target
  const { armorDie } = tables.traps.evasion
  const hits = chanceOf(armorClass(target, tables) + placeOf(game).position.depth + hitBonus, armorDie)
  if (!dice.chance({ kind: 'TrapHits', character: id }, hits)) {
    return accept(game, [{ type: 'ArrowMissed', character: id }])
  }
  const wounded = wound(game, new Map([[id, rollDamage(id, diceCount(game, context), damageSides, context)]]))
  const survivor = wounded.game.roster.find((c) => c.id === id && !isDead(c) && !c.poisoned)
  if (!poisons || !survivor) return wounded
  if (dice.chance({ kind: 'Resist', character: id }, resistChance(survivor, 'Poison', tables))) return wounded
  return accept(changeMembers(wounded.game, new Set([id]), { poisoned: true }), [
    ...wounded.events,
    { type: 'Poisoned', character: id },
  ])
}

/** 行動可能な全員が、それぞれ耐性で防ぐ */
function spreadGas(game: Game, { dice, tables }: Context): Accepted {
  const able = new Set(ableMembers(game).map(({ id }) => id))
  const asleep = membersInOrder(game)
    .filter((c) => able.has(c.id))
    .filter((c) => !dice.chance({ kind: 'Resist', character: c.id }, resistChance(c, 'Breath', tables)))
    .map(({ id }) => id)
  if (asleep.length === 0) return accept(game)
  return accept(changeMembers(game, new Set(asleep), { status: 'Asleep' }), [
    { type: 'FellAsleep', characters: asleep },
  ])
}

/**
 * テレポーターの行き先（REQ-175）。同じ階の、街に戻れる空きマスから選ぶ。なければ undefined。
 * ドアのマスと、今いるマスと、テレポーターのマスは除く。テレポーターは、続けて飛び、終わらなくなるのを防ぐため
 */
export function teleportTarget(game: Game, { dice, tables }: Context): Position | undefined {
  const { dungeon, scenario, position } = placeOf(game)
  const { depth } = position
  const floor = floorAt(dungeon, depth)
  const isSafe = safePlaces(dungeon, scenario)
  const isTeleporter = (cell: Position) =>
    floor.traps.some(
      (trap) =>
        isSameCell(trap, cell) &&
        trap.state !== 'Disarmed' &&
        floorTrapOf(trap.trapType, tables).effect === 'Teleport',
    )
  const cells = floor.terrain
    .flatMap((row, y) => Array.from(row, (_, x): Position => ({ depth, x, y })))
    .filter((cell) => isGround(floor, cell) && !isSameCell(cell, position) && !monsterAt(floor, cell))
    .filter((cell) => !isTeleporter(cell) && isSafe(cell))
  return cells.length > 0 ? dice.pick({ kind: 'TeleportCell' }, cells) : undefined
}

/** パーティの者を、並び順に並べる。判定と知らせの順に使う */
export const membersInOrder = ({ party, roster }: Game): readonly Member[] =>
  party.members.flatMap((id) => roster.find((c) => c.id === id) ?? [])

const chanceOf = (favorable: number, die: number): number => Math.min(1, Math.max(0, favorable / die))

/** 深い階ほど、ダイスの個数が増える */
const diceCount = (game: Game, { rules }: Context): number =>
  1 + Math.floor((placeOf(game).position.depth - 1) / rules.trap.depthPerDie)

export const rollDamage = (character: number, count: number, sides: number, { dice }: Context): number =>
  rollDice(dice, { kind: 'TrapDamage', character }, { count, sides, bonus: 0 })

/** 番号ごとのダメージを与える */
export function wound(game: Game, amounts: ReadonlyMap<number, number>): Accepted {
  if (amounts.size === 0) return accept(game)
  const roster = game.roster.map((c) => loseHp(c, amounts.get(c.id) ?? 0))
  const died = [...amounts.keys()].filter((id) => roster.some((c) => c.id === id && isDead(c)))
  const events: GameEvent[] = [
    { type: 'Hurt', damages: Array.from(amounts, ([character, amount]) => ({ character, amount })) },
    ...died.map((character) => ({ type: 'Died' as const, character })),
  ]
  return accept({ ...game, roster }, events)
}

export const changeMembers = (game: Game, ids: ReadonlySet<number>, changes: Partial<Member>): Game => ({
  ...game,
  roster: game.roster.map((c) => (ids.has(c.id) ? { ...c, ...changes } : c)),
})
