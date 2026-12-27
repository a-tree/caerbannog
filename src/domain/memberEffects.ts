import { combatOf } from './engagement.ts'
import { armorClass } from './equipment.ts'
import type { Game } from './game.ts'
import { attackOf } from './melee.ts'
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
