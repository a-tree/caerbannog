import { combatOf } from './engagement.ts'
import { armorClass } from './equipment.ts'
import type { Game } from './game.ts'
import { attackOf, delayOf, type MemberAttack } from './melee.ts'
import { accept, type Accepted } from './result.ts'
import { spellOf, type Effect } from './spellEffects.ts'
import type { Tables } from './tables.ts'

// 呪文も含めた、味方の今の AC と打撃の回数と、それを変えること

type Member = Game['roster'][number]

/** 呪文も含めた、今の AC */
export function currentArmorClass(game: Game, member: Member, tables: Tables): number {
  const inCombat = (game.combat?.acChanges ?? [])
    .filter(({ character }) => character === member.id)
    .reduce((sum, { change }) => sum + change, 0)
  // 続く効果は、パーティの全員に効く
  const lasting = !game.party.members.includes(member.id)
    ? 0
    : game.party.activeEffects.reduce((sum, { spell }) => {
        const effect = spellOf(spell, tables)?.effect
        return sum + (effect?.type === 'Lasting' ? effect.armorClass : 0)
      }, 0)
  return armorClass(member, tables) + inCombat + lasting
}

/** 呪文も含めた、今の打撃の回数 */
export function currentAttacks(game: Game, member: Member, tables: Tables): number {
  const extra = combatOf(game).hasted.filter((id) => id === member.id).length
  return Math.min(tables.classAbilities.limits.maxAttacks, attackOf(member, tables).attacks + extra)
}

/** 効果も含めた、戦闘での今の素早さ。キャラクターの上限を超えない（REQ-261） */
export function currentAgility(game: Game, { id, attributes }: Member, { races }: Tables): number {
  const gained = (game.combat?.quickened ?? [])
    .filter(({ character }) => character === id)
    .reduce((sum, { agility }) => sum + agility, 0)
  return Math.min(Math.max(races.creation.attributeMax, attributes.agility), attributes.agility + gained)
}

/** 行動の順番の、振った値に足す値と、最小（REQ-261） */
export function initiativeOf(
  game: Game,
  member: Member,
  tables: Tables,
): { readonly delay: number; readonly min: number } {
  const { memberMin, quickenedMin } = tables.combat.initiative
  const boosts = combatOf(game).quickened.filter(({ character }) => character === member.id)
  const delay = delayOf(currentAgility(game, member, tables), tables)
  return {
    delay: boosts.reduce((sum, { initiative }) => sum + initiative, delay),
    min: boosts.length > 0 ? quickenedMin : memberMin,
  }
}

export const isSharpened = (game: Game, id: number): boolean =>
  game.combat?.sharpened.some(({ character }) => character === id) ?? false

/** 効果も含めた、戦闘での打撃。近接にも投擲にも効く（REQ-262） */
export function currentAttack(game: Game, member: Member, tables: Tables): MemberAttack {
  const attack = attackOf(member, tables)
  const edge = combatOf(game).sharpened.find(({ character }) => character === member.id)
  if (!edge) return attack
  return {
    ...attack,
    hit: attack.hit + edge.hit,
    dice: { ...attack.dice, bonus: attack.dice.bonus + edge.damage },
    thrown: attack.thrown && { ...attack.thrown, hit: attack.thrown.hit + edge.hit },
  }
}

/** 戦闘の間、効いている呪文を覚える */
export function withEffect(game: Game, spell: string): Game {
  const combat = combatOf(game)
  if (combat.effects.includes(spell)) return game
  return { ...game, combat: { ...combat, effects: [...combat.effects, spell] } }
}

/** 戦闘の間の AC の増減を加える */
export function changeMembersAc(
  game: Game,
  members: readonly Member[],
  spell: string,
  change: number,
): Accepted {
  const combat = combatOf(game)
  const characters = members.map(({ id }) => id)
  const acChanges = [...combat.acChanges, ...characters.map((character) => ({ character, change }))]
  return accept(withEffect({ ...game, combat: { ...combat, acChanges } }, spell), [
    { type: 'MembersAcChanged', characters, change },
  ])
}

/** 戦闘の間、打撃の回数を増やす。上限に達している者は、AC だけが変わる */
export function hasten(
  game: Game,
  members: readonly Member[],
  spell: string,
  { attacks, armorClass: change }: Effect<'Haste'>,
  tables: Tables,
): Accepted {
  const changed = changeMembersAc(game, members, spell, change)
  const { maxAttacks } = tables.classAbilities.limits
  const characters = members.flatMap((m) => (currentAttacks(game, m, tables) < maxAttacks ? [m.id] : []))
  if (characters.length === 0) return changed
  const added = characters.flatMap((id) => Array.from({ length: attacks }, () => id))
  const combat = combatOf(changed.game)
  return accept({ ...changed.game, combat: { ...combat, hasted: [...combat.hasted, ...added] } }, [
    ...changed.events,
    { type: 'Hastened', characters, attacks },
  ])
}

/** 戦闘の間、行動を早める。今のラウンドの順番は、もう決まっているので、次のラウンドから効く（REQ-261） */
export function quicken(
  game: Game,
  members: readonly Member[],
  spell: string,
  { initiative, agility }: Effect<'Quicken'>,
): Accepted {
  const combat = combatOf(game)
  const added = members.map(({ id: character }) => ({ character, initiative, agility }))
  return accept(
    withEffect({ ...game, combat: { ...combat, quickened: [...combat.quickened, ...added] } }, spell),
    members.map(({ id }) => ({ type: 'Quickened', character: id })),
  )
}

/** 戦闘の間、打撃を強める。呼ぶ側が、まだ強めていないことを確かめておく（REQ-262） */
export function sharpen(
  game: Game,
  members: readonly Member[],
  spell: string,
  { hit, damage }: Effect<'Sharpen'>,
): Accepted {
  const combat = combatOf(game)
  const added = members.map(({ id: character }) => ({ character, hit, damage }))
  return accept(
    withEffect({ ...game, combat: { ...combat, sharpened: [...combat.sharpened, ...added] } }, spell),
    added.map((edge) => ({ type: 'Sharpened', ...edge })),
  )
}
