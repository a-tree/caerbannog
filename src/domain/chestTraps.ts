import type { AntiCasterTrap, BlastTrap, ChestTrap } from '../generated/t10-traps.ts'
import { resists } from './afflictions.ts'
import { placeOf, withFloor } from './cells.ts'
import type { DeepReadonly, Game } from './game.ts'
import { isDead, membersInOrder } from './party.ts'
import { changeMonsters, pursue, wake } from './pursuit.ts'
import { resistChance } from './resistance.ts'
import { accept, type Accepted, type Context, type GameEvent } from './result.ts'
import { keyOf, stepsTo } from './route.ts'
import { rowOf, type Tables } from './tables.ts'
import { changeMembers, rollDamage, wound } from './traps.ts'

// 宝箱の罠の効果（T-10）。作動させるのは chest.ts

export const chestTrapOf = (trapType: string, { traps }: Tables): DeepReadonly<ChestTrap> =>
  rowOf(traps.chestTraps, trapType)

/** パーティを移す罠（Teleport）のほかの効果。opener は担当者。知らせの順は、起きた順と同じ */
export function harmFromChest(
  game: Game,
  trap: DeepReadonly<Exclude<ChestTrap, { effect: 'Teleport' }>>,
  opener: number,
  context: Context,
): Accepted {
  const { depth } = placeOf(game).position
  switch (trap.effect) {
    case 'Needle':
      return poison(game, [opener], context)
    case 'PoisonGas': {
      const { dice, tables } = context
      const exposed = membersInOrder(game).filter((c) => !isDead(c))
      const failing = exposed.filter(
        (c) => !dice.chance({ kind: 'Resist', character: c.id }, resistChance(c, 'Breath', tables)),
      )
      return poison(
        game,
        failing.map(({ id }) => id),
        context,
      )
    }
    case 'Bolt':
      return wound(game, new Map([[opener, rollDamage(opener, depth, trap.damageSides, context)]]))
    case 'Blast':
      return blast(game, trap, context)
    case 'Stun':
      return paralyze(game, [opener])
    case 'AntiCaster':
      return strikeCasters(game, trap, context)
    case 'Alarm':
      return accept(alert(game, context.rules.trap))
  }
}

/** 外れたら、もう一度判定して、弱いダメージを受ける */
function blast(game: Game, { damageSides, hitPercent }: DeepReadonly<BlastTrap>, context: Context): Accepted {
  const { depth } = placeOf(game).position
  const amounts = new Map<number, number>()
  for (const { id } of membersInOrder(game).filter((c) => !isDead(c))) {
    const hits = () => context.dice.chance({ kind: 'TrapHits', character: id }, hitPercent / 100)
    const sides = [damageSides, Math.floor(damageSides / 2) + 1].find(hits)
    if (sides !== undefined) amounts.set(id, rollDamage(id, depth, sides, context))
  }
  return wound(game, amounts)
}

/** すでに石化しているか死亡している者には、判定しない */
function strikeCasters(
  game: Game,
  { caster, halfCaster }: DeepReadonly<AntiCasterTrap>,
  { dice, tables }: Context,
): Accepted {
  const paralyzed: number[] = []
  const petrified: number[] = []
  for (const member of membersInOrder(game).filter((c) => !isDead(c) && c.status !== 'Petrified')) {
    if (member.class !== caster && member.class !== halfCaster) continue
    const { id } = member
    const resists = dice.chance({ kind: 'Resist', character: id }, resistChance(member, 'Silence', tables))
    if (member.class === halfCaster && resists) continue
    if (member.class === caster && !resists) petrified.push(id)
    else if (member.status !== 'Paralyzed') paralyzed.push(id)
  }
  const stiffened = paralyze(game, paralyzed)
  if (petrified.length === 0) return stiffened
  return accept(changeMembers(stiffened.game, new Set(petrified), { status: 'Petrified' }), [
    ...stiffened.events,
    { type: 'Petrified', characters: petrified },
  ])
}

const paralyze = (game: Game, characters: readonly number[]): Accepted =>
  characters.length === 0
    ? accept(game)
    : accept(changeMembers(game, new Set(characters), { status: 'Paralyzed' }), [
        { type: 'Paralyzed', characters },
      ])

/** すでに毒を受けている者と、毒を防ぐ品を持つ者は変わらない */
function poison(game: Game, characters: readonly number[], { tables }: Context): Accepted {
  const affected = game.roster
    .filter((c) => characters.includes(c.id) && !c.poisoned && !resists(c, 'Poison', tables))
    .map(({ id }) => id)
  const events: GameEvent[] = characters
    .filter((id) => affected.includes(id))
    .map((character) => ({ type: 'Poisoned', character }))
  return accept(changeMembers(game, new Set(affected), { poisoned: true }), events)
}

/** 警報の聞こえる所にいるモンスターを目覚めさせ、Hostile にする（REQ-193）。友好的な相手は変わらない */
function alert(game: Game, { alarmDistance }: Context['rules']['trap']): Game {
  const { dungeon, position, floor } = placeOf(game)
  const hearing = stepsTo(floor, position, (steps) => steps >= alarmDistance)
  const monsters = floor.monsters.map((party) =>
    party.friendly || !hearing.has(keyOf(party)) ? party : pursue(changeMonsters(party, wake), position),
  )
  return { ...game, dungeon: withFloor(dungeon, { ...floor, monsters }) }
}
