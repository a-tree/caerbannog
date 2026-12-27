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
import { summon } from './summoning.ts'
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
  return accept(withCharacters(game, weaker), [
    { type: 'LevelSpent', character, level: weaker.level, maxHp: weaker.maxHp },
  ])
}

const aliveGroups = (game: Game): readonly FoeGroupView[] => groupsOf(game).filter(hasAlive)
const aliveGroupAt = (game: Game, target: Target | undefined): FoeGroupView | undefined =>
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
  return scopeOf(wish) === 'FoeGroup' && !aliveGroupAt(game, target) ? 'NoTarget' : null
}
/** その願いで、選ばせる相手。Party なら選ばせない */
export const scopeOf = (wish: WishName): 'FoeGroup' | 'Party' => (wish === 'SlayGroup' ? 'FoeGroup' : 'Party')

/** 今、叶えられる願い。選ぶ呪文なら、選んだものだけ。もう勝っていれば、選べない呪文では、代償が無駄になるので願わない */
export function wishesFor(
  game: Game,
  { chosen, wishes }: Effect<'Wish'>,
  { wish, target }: { readonly wish?: WishName; readonly target?: Target },
  context: Context,
): readonly WishName[] {
  if (!chosen && aliveGroups(game).length === 0) return []
  return wishes
    .filter((name) => !chosen || name === wish)
    .filter((name) => isUseful(game, name, chosen ? target : undefined, context))
}

const isAiling = ({ status, poisoned, silenced }: Member): boolean => status !== 'Ok' || poisoned || silenced
const canRise = ({ status }: Member): boolean => status === 'Dead' || status === 'Ashes'

/** 味方を癒やす願いで、今、効く相手がいるか。画面で、選ぶ前に知らせる */
export function hasPatient(game: Game, wish: 'HealAll' | 'CureAll' | 'RaiseAll'): boolean {
  const members = membersInOrder(game)
  if (wish === 'RaiseAll') return members.some(canRise)
  const living = members.filter((member) => !isDead(member))
  return living.some((m) => (wish === 'HealAll' ? m.hp < m.maxHp : isAiling(m)))
}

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
    case 'CureAll':
    case 'RaiseAll':
      return hasPatient(game, wish)
    case 'Shield':
      return !isOver
    case 'PerfectArmor':
      return !isOver && living.some((m) => currentArmorClass(game, m, tables) > rules.wish.bestArmorClass)
    case 'SilenceFoes':
      return groups.some(
        (view) =>
          !view.entry.felled &&
          view.found.members.some((m) => m.hp > 0 && !m.silenced && canCast(view, m, tables)),
      )
    case 'StripImmunity':
      return groups.some((view) => isImmune(view, tables))
    case 'SlayGroup':
      return target ? aliveGroupAt(game, target) !== undefined : !isOver
    case 'FellFoes':
      return groups.some(({ entry }) => !entry.felled)
    case 'SummonDemon':
      // 倒れた組も、ラウンドの終わりまで残る。入れ替えると、来た者がすぐに行動する（REQ-217）
      return !isOver && combatOf(game).summoned.length === 0
  }
}

/** 唱えられる呪文が残っているか。唱え疲れた分と、HAKANIDO で奪われた分を引く */
function canCast({ found, entry }: FoeGroupView, { sapped }: MonsterView, { monsters }: Tables): boolean {
  const { mageSpells, priestSpells } = rowOf(monsters.monsters, found.monsterId)
  const lost = sapped?.levels ?? 0
  return mageSpells - (entry.tired?.Mage ?? 0) > lost || priestSpells - (entry.tired?.Priest ?? 0) > lost
}
const isImmune = ({ found, entry }: FoeGroupView, { monsters }: Tables): boolean =>
  !entry.stripped && rowOf(monsters.monsters, found.monsterId).spellImmunity > 0

/** 願いを起こす。敵は、耐性でも魔法の壁でも防げない（REQ-235） */
export function grantWish(
  game: Game,
  { character, spell }: { readonly character: number; readonly spell: string },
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
      return changeMembersAc(game, living, spell, rules.wish.armorClass)
    case 'PerfectArmor':
      return perfectArmor(game, living, spell, context)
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
      // もう麻痺していても、解けなくなるので知らせる
      return accept(
        groups.reduce<Game>((now, view) => changeLine(now, view, (e) => ({ ...e, felled: true })), {
          ...felled.game,
          combat: { ...combatOf(felled.game), fellsNewcomers: true },
        }),
        groups.map(({ found }) => ({ type: 'FoesFelled', foe: nameOf(found) })),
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
      const view = aliveGroupAt(game, target) ?? dice.pick({ kind: 'WishedGroup' }, aliveGroups(game))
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
  // このラウンドに選んであった行動は、もう行わない（REQ-91）
  const risen = [...combat.risen, ...fallen.map(({ id }) => id)]
  return accept(
    withCharacters({ ...game, combat: { ...combat, deadAtStart, risen } }, ...raised),
    fallen.map(({ id }) => ({ type: 'Revived', character: id })),
  )
}

/** 全員の AC を、決まった値にする。それより良い者は変えない */
function perfectArmor(
  game: Game,
  living: readonly Member[],
  spell: string,
  { rules, tables }: Context,
): Accepted {
  const { bestArmorClass } = rules.wish
  const after = living.reduce((now, member) => {
    const change = bestArmorClass - currentArmorClass(game, member, tables)
    return change < 0 ? changeMembersAc(now, [member], spell, change).game : now
  }, game)
  return accept(after, [{ type: 'ArmorPerfected', armorClass: bestArmorClass }])
}
