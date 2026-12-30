import { changeLine, immunizeFoes, testFizzle } from './barriers.ts'
import {
  bossRowOf,
  bossTraits,
  changeParties,
  combatOf,
  enactAll,
  engaged,
  groupsOf,
  hasAlive,
  withGroup,
  withMember,
  type FoeGroupView,
  type Target,
} from './engagement.ts'
import { withCharacters } from './equipment.ts'
import type { Game } from './game.ts'
import { isDead, membersInOrder } from './party.ts'
import { freshMonsters } from './monsters.ts'
import { fullHpOf } from './recovery.ts'
import { accept, type Accepted, type Context, type Foe } from './result.ts'
import { reservedIds, rowOf, type Tables } from './tables.ts'

// ボスが唱える ABRIEL（REQ-142, 245）。味方の願い（wishes.ts）とは、起きることが違う。決まりは docs/design/combat.md

const ABRIEL = 'abriel'
/** 呪文の強さ。場が防ぐかと、場の弱まり方に使う */
const SPELL_LEVEL = 7
/** 1回の戦闘で唱える数。最初の1回は、呪文無効化になる */
const MOST_WISHES = 2

type BossWish = 'SilenceParty' | 'CallDemon' | 'PerfectArmor' | 'HealBoss' | 'RaiseMinions'
const WISHES: readonly BossWish[] = ['SilenceParty', 'CallDemon', 'PerfectArmor', 'HealBoss', 'RaiseMinions']

/** ABRIEL を唱えるボスで、まだ唱える分が残っているか */
export const mayWish = (game: Game, { monsterParty, found }: FoeGroupView, tables: Tables): boolean =>
  combatOf(game).bossWishes < MOST_WISHES &&
  bossTraits(game, monsterParty, found.monsterId, tables)?.castsAbriel === true

/** このラウンドに唱えるか。声が出て、気が散っていなければ、最初の1回は必ず唱える。2回目は、効果のあるものがあるときだけ、抽選する */
export function wantsBossWish(game: Game, view: FoeGroupView, index: number, context: Context): boolean {
  const { monsterParty, found } = view
  const boss = found.members[index]
  if (!mayWish(game, view, context.tables)) return false
  if (!boss || boss.silenced || boss.distracted !== undefined) return false
  if (combatOf(game).bossWishes === 0) return true
  if (usefulWishes(game, view, index, context).length === 0) return false
  return context.dice.chance({ kind: 'BossWishes', monsterParty }, context.rules.boss.abrielPercent / 100)
}

/** 唱える。行動できることは、呼ぶ側が確かめておく */
export function castBossWish(game: Game, target: Target, index: number, context: Context): Accepted {
  const view = viewAt(game, target)
  const boss = view?.found.members[index]
  if (!view || !boss) return accept(game)
  const { monsterId, identified } = view.found
  const told = { type: 'FoeSpellCast', foe: { monsterId, identified }, spell: ABRIEL } as const
  if (boss.silenced) return accept(spend(game), [told, { type: 'SpellInaudible' }])
  const isFirst = combatOf(game).bossWishes === 0
  // 選んだ後に、効果のあるものがなくなった
  const wishes = usefulWishes(game, view, index, context)
  if (!isFirst && wishes.length === 0) return accept(game)
  const level = rowOf(context.tables.monsters.monsters, monsterId).hp.count
  const field = testFizzle(spend(game), view, { level, wear: SPELL_LEVEL }, context)
  if (field.held) return accept(field.game, [told, ...field.events])
  const granted = isFirst
    ? immunizeFoes(field.game)
    : grant(field.game, target, index, context.dice.pick({ kind: 'WishGranted' }, wishes), context)
  return accept(granted.game, [told, ...field.events, ...granted.events])
}

function spend(game: Game): Game {
  const combat = combatOf(game)
  return { ...game, combat: { ...combat, bossWishes: combat.bossWishes + 1 } }
}

const viewAt = (game: Game, { monsterParty, group }: Target): FoeGroupView | undefined =>
  groupsOf(game).find((view) => view.monsterParty === monsterParty && view.group === group)

const usefulWishes = (game: Game, view: FoeGroupView, index: number, context: Context): readonly BossWish[] =>
  WISHES.filter((wish) => isUseful(game, view, index, wish, context))

function isUseful(
  game: Game,
  view: FoeGroupView,
  index: number,
  wish: BossWish,
  { rules, tables }: Context,
): boolean {
  const { hp } = rowOf(tables.monsters.monsters, view.found.monsterId)
  switch (wish) {
    case 'SilenceParty':
      return audible(game).some(({ knownSpells }) => knownSpells.length > 0)
    case 'CallDemon':
      return hasRoom(game, rules)
    case 'PerfectArmor':
      return armorClassOf(view, tables) > rules.wish.bestArmorClass
    case 'HealBoss':
      return (view.found.members[index]?.hp ?? 0) < fullHpOf(hp)
    case 'RaiseMinions': {
      const minions = bossRowOf(game, tables)?.minions
      if (!minions) return false
      const { alive, standing } = minionsIn(game, view.monsterParty, minions.monster)
      return alive < minions.count && (standing !== undefined || hasRoom(game, rules))
    }
  }
}

/** 死亡しておらず、声の出る者 */
const audible = (game: Game) => membersInOrder(game).filter((member) => !isDead(member) && !member.silenced)

/** グループを1つ増やせるか（REQ-90） */
const hasRoom = (game: Game, { limits }: Context['rules']): boolean =>
  groupsOf(game).length < limits.enemyGroups

const armorClassOf = ({ found, entry }: FoeGroupView, { monsters }: Tables): number =>
  rowOf(monsters.monsters, found.monsterId).ac + (entry.acChange ?? 0)

/** 生きている手下の数と、手下の生きているグループ */
function minionsIn(game: Game, monsterParty: number, monsterId: string) {
  const views = groupsOf(game).filter(
    (view) => view.monsterParty === monsterParty && view.found.monsterId === monsterId,
  )
  const alive = views.flatMap(({ found }) => found.members).filter(({ hp }) => hp > 0).length
  return { alive, standing: views.find(hasAlive) }
}

/** 起こす。味方は、耐性でも魔法の壁でも防げない */
function grant(game: Game, target: Target, index: number, wish: BossWish, context: Context): Accepted {
  const { dice, rules, tables } = context
  const { monsterParty, group } = target
  const view = viewAt(game, target)
  if (!view) return accept(game)
  const { monsterId, identified } = view.found
  const foe: Foe = { monsterId, identified }
  switch (wish) {
    case 'SilenceParty': {
      const heard = audible(game)
      return accept(withCharacters(game, ...heard.map((member) => ({ ...member, silenced: true }))), [
        { type: 'Silenced', characters: heard.map(({ id }) => id) },
      ])
    }
    case 'CallDemon': {
      const reserved = reservedIds(tables)
      const demons = tables.monsters.monsters.filter(({ id, kind }) => kind === 'Demon' && !reserved.has(id))
      const { id } = dice.pick({ kind: 'DemonCalled', monsterParty }, demons)
      const called = addGroup(game, monsterParty, { monsterId: id, identified: false }, 1, context)
      return accept(called.game, [
        { type: 'DemonJoined', foe: { monsterId: id, identified: false } },
        ...called.events,
      ])
    }
    case 'PerfectArmor': {
      const { bestArmorClass } = rules.wish
      const change = bestArmorClass - armorClassOf(view, tables)
      const armored = changeLine(game, target, (entry) => ({
        ...entry,
        acChange: (entry.acChange ?? 0) + change,
      }))
      return accept(armored, [{ type: 'BossArmored', foe, armorClass: bestArmorClass }])
    }
    case 'HealBoss': {
      const full = fullHpOf(rowOf(tables.monsters.monsters, monsterId).hp)
      const amount = full - (view.found.members[index]?.hp ?? full)
      const healed = changeParties(game, (party) =>
        party.id === monsterParty ? withMember(party, group, index, { hp: full }) : party,
      )
      return accept(healed, [{ type: 'BossHealed', foe, amount }])
    }
    case 'RaiseMinions':
      return raiseMinions(game, monsterParty, context)
  }
}

/** いなくなった手下を、元の数まで戻す。名前は、もう分かっているものとする。来た者は、次のラウンドから行動する */
function raiseMinions(game: Game, monsterParty: number, context: Context): Accepted {
  const minions = bossRowOf(game, context.tables)?.minions
  if (!minions) return accept(game)
  const { alive, standing } = minionsIn(game, monsterParty, minions.monster)
  const count = minions.count - alive
  const foe: Foe = { monsterId: minions.monster, identified: true }
  const told = { type: 'MinionsRose', foe, count } as const
  if (!standing) {
    const added = addGroup(game, monsterParty, foe, count, context)
    return accept(added.game, [told, ...added.events])
  }
  // 行動不能と沈黙の願いが叶っていれば、ボスも唱えられないので、来た者に及ぼすことはない
  const members = [...standing.found.members, ...freshMonsters(minions.monster, count, context)]
  return accept(withGroup(game, standing, { ...standing.found, identified: true, members }), [told])
}

/** ボスの組の後ろに、新しいグループを加える。味方のかけた願いも及ぶ（REQ-236） */
function addGroup(game: Game, monsterParty: number, foe: Foe, count: number, context: Context): Accepted {
  const group = engaged(game).find(({ id }) => id === monsterParty)?.groups.length ?? 0
  const members = freshMonsters(foe.monsterId, count, context)
  const grown = changeParties(game, (party) =>
    party.id === monsterParty ? { ...party, groups: [...party.groups, { ...foe, members }] } : party,
  )
  const combat = combatOf(grown)
  const lined: Game = { ...grown, combat: { ...combat, line: [...combat.line, { monsterParty, group }] } }
  return enactAll(lined, (view) => view.monsterParty === monsterParty && view.group === group, context.tables)
}
