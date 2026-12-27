import { drain } from './afflictions.ts'
import { changeLine } from './barriers.ts'
import {
  combatOf,
  creditKill,
  groupsOf,
  hasAlive,
  withGroup,
  type FoeGroupView,
  type Target,
} from './engagement.ts'
import { memberOf, withCharacters } from './equipment.ts'
import type { Game } from './game.ts'
import { changeMembersAc, currentArmorClass } from './memberEffects.ts'
import { isDead, membersInOrder } from './party.ts'
import type { MonsterView } from './pursuit.ts'
import { accept, type Accepted, type Context, type Foe, type GameEvent } from './result.ts'
import { expose, isHidden } from './skills.ts'
import type { Effect } from './spellEffects.ts'
import { summon, summonProblem } from './summoning.ts'
import { rowOf, type Tables } from './tables.ts'

// 願いの呪文（HAMAN、MAHAMAN、ABRIEL）。REQ-232〜235。一覧は T-08、決まりは docs/design/combat.md

type Member = Game['roster'][number]
export type WishName = Effect<'Wish'>['wishes'][number]

/** 代償に、レベルを下げられるか（REQ-233） */
export const canWish = ({ level }: Member): boolean => level > 1

/** 願いの代償に、レベルを1つ下げる（REQ-232） */
export function payLevel(game: Game, character: number, context: Context): Accepted {
  const member = memberOf(game, character)
  if (!member) return accept(game)
  const weaker = drain(member, 1, context)
  return accept(withCharacters(game, weaker), [{ type: 'LevelSpent', character, level: weaker.level }])
}

const aliveGroups = (game: Game): readonly FoeGroupView[] => groupsOf(game).filter(hasAlive)
const groupAt = (game: Game, target: Target | undefined): FoeGroupView | undefined =>
  aliveGroups(game).find((v) => v.monsterParty === target?.monsterParty && v.group === target.group)

/** 選んだ願いを唱えられない理由。効果があるかは調べない */
export function wishProblem(
  game: Game,
  { chosen, wishes }: Effect<'Wish'>,
  wish: WishName | undefined,
  target: Target | undefined,
): 'NoWish' | 'NoTarget' | null {
  if (!chosen) return null
  if (wish === undefined || !wishes.includes(wish)) return 'NoWish'
  return wish === 'SlayGroup' && !groupAt(game, target) ? 'NoTarget' : null
}

/** 今、叶えられる願い。選ぶ呪文なら、選んだものだけ */
export function wishesFor(
  game: Game,
  { chosen, wishes }: Effect<'Wish'>,
  { wish, target }: { readonly wish?: WishName; readonly target?: Target },
  context: Context,
): readonly WishName[] {
  return wishes
    .filter((name) => !chosen || name === wish)
    .filter((name) => isUseful(game, name, chosen ? target : undefined, context))
}

const isAiling = ({ status, poisoned, silenced }: Member): boolean => status !== 'Ok' || poisoned || silenced
const canRise = ({ status }: Member): boolean => status === 'Dead' || status === 'Ashes'

/** その願いで、何かが変わるか（REQ-234）。target は、選んだグループ */
function isUseful(
  game: Game,
  wish: WishName,
  target: Target | undefined,
  { rules, tables }: Context,
): boolean {
  const living = membersInOrder(game).filter((member) => !isDead(member))
  const groups = aliveGroups(game)
  // もう勝っているので、戦いを助ける願いは要らない
  const isOver = groups.length === 0
  switch (wish) {
    case 'HealAll':
      return living.some(({ hp, maxHp }) => hp < maxHp)
    case 'CureAll':
      return living.some(isAiling)
    case 'RaiseAll':
      return membersInOrder(game).some(canRise)
    case 'Shield':
      return !isOver
    case 'PerfectArmor':
      return !isOver && living.some((m) => currentArmorClass(game, m, tables) > rules.wish.bestArmorClass)
    case 'SilenceFoes':
      return groups.some(
        ({ found }) =>
          castsSpells(found.monsterId, tables) &&
          found.members.some(({ hp, silenced }) => hp > 0 && !silenced),
      )
    case 'StripImmunity':
      return groups.some((view) => isImmune(view, tables))
    case 'SlayGroup':
      return target ? groupAt(game, target) !== undefined : !isOver
    case 'FellFoes':
      return groups.some(({ entry }) => !entry.felled)
    case 'SummonDemon':
      return !isOver && summonProblem(game) === null
  }
}

function castsSpells(monsterId: string, { monsters }: Tables): boolean {
  const { mageSpells, priestSpells } = rowOf(monsters.monsters, monsterId)
  return mageSpells + priestSpells > 0
}
const isImmune = ({ found, entry }: FoeGroupView, { monsters }: Tables): boolean =>
  !entry.stripped && rowOf(monsters.monsters, found.monsterId).spellImmunity > 0

/** 願いを起こす。敵は、耐性でも魔法の壁でも防げない（REQ-235） */
export function grantWish(
  game: Game,
  character: number,
  wish: WishName,
  target: Target | undefined,
  context: Context,
): Accepted {
  const { dice, rules, tables } = context
  const living = membersInOrder(game).filter((member) => !isDead(member))
  switch (wish) {
    case 'HealAll': {
      const hurt = living.filter(({ hp, maxHp }) => hp < maxHp)
      const healed = hurt.map((member) => ({ ...member, hp: member.maxHp }))
      return accept(
        withCharacters(game, ...healed),
        hurt.map(({ id, hp, maxHp }) => ({ type: 'Healed', character: id, amount: maxHp - hp })),
      )
    }
    case 'CureAll': {
      const ailing = living.filter(isAiling)
      const cured = ailing.map((m): Member => ({ ...m, status: 'Ok', poisoned: false, silenced: false }))
      return accept(
        withCharacters(game, ...cured),
        ailing.map(({ id }) => ({ type: 'Cured', character: id })),
      )
    }
    case 'RaiseAll':
      return raiseAll(game)
    case 'Shield':
      return changeMembersAc(game, living, 'mahaman', rules.wish.armorClass)
    case 'PerfectArmor':
      return perfectArmor(game, living, context)
    case 'SummonDemon':
      // 強さの上限をなくすと、最も強い者だけが残る
      return summon(game, Infinity, { type: 'Summon', kinds: ['Demon'] }, context)
    case 'SilenceFoes':
      return afflictFoes(seenBy(game, character), aliveGroups(game), 'Silenced', (member) =>
        member.silenced ? member : { ...member, silenced: true },
      )
    case 'FellFoes': {
      const groups = aliveGroups(game)
      const felled = afflictFoes(seenBy(game, character), groups, 'Paralyzed', (member) =>
        member.status === 'Paralyzed' ? member : { ...member, status: 'Paralyzed' },
      )
      return accept(
        groups.reduce((now, view) => changeLine(now, view, (e) => ({ ...e, felled: true })), felled.game),
        felled.events,
      )
    }
    case 'StripImmunity': {
      const immune = aliveGroups(game).filter((view) => isImmune(view, tables))
      return accept(
        immune.reduce(
          (now, view) => changeLine(now, view, (e) => ({ ...e, stripped: true })),
          seenBy(game, character),
        ),
        immune.map(({ found }) => ({ type: 'FoesStripped', foe: nameOf(found) })),
      )
    }
    case 'SlayGroup': {
      const view = groupAt(game, target) ?? dice.pick({ kind: 'WishedGroup' }, aliveGroups(game))
      const { monsterParty, found } = view
      const count = found.members.filter(({ hp }) => hp > 0).length
      const { xp } = rowOf(tables.monsters.monsters, found.monsterId)
      const slain = afflictFoes(seenBy(game, character), [view], 'Dead', (member) => ({ ...member, hp: 0 }))
      return accept(creditKill(slain.game, monsterParty, count * xp), slain.events)
    }
  }
}

const nameOf = ({ monsterId, identified }: Foe): Foe => ({ monsterId, identified })
/** 敵にかけると、姿を現す（REQ-202） */
const seenBy = (game: Game, character: number): Game =>
  isHidden(game, character) ? expose(game, character) : game

/** 生きている全員に、状態を起こす。もう起きている者は、change で元の値を返す */
function afflictFoes(
  game: Game,
  views: readonly FoeGroupView[],
  status: 'Silenced' | 'Paralyzed' | 'Dead',
  change: (member: MonsterView) => MonsterView,
): Accepted {
  const events: GameEvent[] = []
  const after = views.reduce((now, view) => {
    const { found } = view
    const members = found.members.map((member) => (member.hp > 0 ? change(member) : member))
    const count = members.filter((member, i) => member !== found.members[i]).length
    if (count > 0) events.push({ type: 'FoesAfflicted', foe: nameOf(found), status, count })
    return withGroup(now, view, { ...found, members })
  }, game)
  return accept(after, events)
}

/** 必ず成功し、生命力も下がらない。続けて全滅したら、この戦闘で死亡した者として扱う（REQ-109） */
function raiseAll(game: Game): Accepted {
  const fallen = membersInOrder(game).filter(canRise)
  const raised = fallen.map((m): Member => ({
    ...m,
    status: 'Ok',
    hp: m.maxHp,
    poisoned: false,
    silenced: false,
  }))
  const combat = combatOf(game)
  const deadAtStart = combat.deadAtStart.filter((id) => !fallen.some((member) => member.id === id))
  return accept(
    withCharacters({ ...game, combat: { ...combat, deadAtStart } }, ...raised),
    fallen.map(({ id }) => ({ type: 'Revived', character: id })),
  )
}

/** 全員の AC を、決まった値にする。それより良い者は変えない */
function perfectArmor(game: Game, living: readonly Member[], { rules, tables }: Context): Accepted {
  return living.reduce((result, member) => {
    const change = rules.wish.bestArmorClass - currentArmorClass(game, member, tables)
    if (change >= 0) return result
    const changed = changeMembersAc(result.game, [member], 'abriel', change)
    return accept(changed.game, [...result.events, ...changed.events])
  }, accept(game))
}
