import type { School } from '../generated/t07-spell-learning.ts'
import type { Element } from '../generated/t09-monsters.ts'
import { memberBeheadingChance } from './afflictions.ts'
import { rollDice } from './dice.ts'
import {
  changeParties,
  creditKill,
  engaged,
  groupsOf,
  isBossKind,
  type FoeGroupView,
  type Target,
} from './engagement.ts'
import type { Game, SummonedGroup } from './game.ts'
import { monsterHitChance } from './melee.ts'
import type { MonsterView } from './pursuit.ts'
import { accept, type Accepted, type ClashOutcome, type Context, type Foe } from './result.ts'
import { halve } from './spellEffects.ts'
import { affectFoes, pickMonsterSpell, tireOf } from './spells.ts'
import { SUMMONED_PARTY, summonedGroup, withSummoned } from './summoning.ts'
import { rowOf, type Tables } from './tables.ts'

// 召喚したモンスターの行動と、敵がそれを打つこと（REQ-217, 218）。式は docs/design/combat.md

type MonsterRow = Tables['monsters']['monsters'][number]
const question = { monsterParty: SUMMONED_PARTY } as const
const hasAlive = ({ found }: FoeGroupView): boolean => found.members.some(({ hp }) => hp > 0)

/** 生きている者から、無作為に1体を選ぶ。その番号（0 から） */
const pickVictim = (members: readonly MonsterView[], monsterParty: number, { dice }: Context): number =>
  dice.pick(
    { kind: 'ClashTarget', monsterParty },
    members.flatMap(({ hp }, index) => (hp > 0 ? [index] : [])),
  )

/** 召喚した組の1体の行動。することも相手も、順番が来たときに決める。行動できないか、敵がいなければ、何もしない */
export function actAsAlly(game: Game, index: number, context: Context): Accepted {
  const { dice, tables } = context
  const group = summonedGroup(game)
  const actor = group?.members[index]
  const foes = groupsOf(game).filter(hasAlive)
  if (!group || actor?.status !== 'Ok' || actor.hp === 0 || foes.length === 0) return accept(game)

  const row = rowOf(tables.monsters.monsters, group.monsterId)
  const aim = (views: readonly FoeGroupView[]) => dice.pick({ kind: 'AllyAims', ...question }, views)
  const spell = pickMonsterSpell(row, group.tired, SUMMONED_PARTY, context)
  if (spell) return castAsAlly(game, group, spell, foes, aim, context)
  const { breath } = row
  if (breath && dice.chance({ kind: 'MonsterBreathes', ...question }, tables.combat.breath.percent / 100))
    return breatheAsAlly(game, group, breath, actor.hp, aim(foes), context)
  // 打撃は、前列の素手と同じ所まで届く
  return strikeAsAlly(game, group, aim(foes.slice(0, tables.combat.reach.unarmed.front)), context)
}

function castAsAlly(
  game: Game,
  group: SummonedGroup,
  { spell, school }: { readonly spell: string; readonly school: School },
  foes: readonly FoeGroupView[],
  aim: (views: readonly FoeGroupView[]) => FoeGroupView,
  context: Context,
): Accepted {
  const row = rowOf(context.tables.spells.spells, spell)
  const views = row.target === 'AllFoes' ? foes : [aim(foes)]
  const [only] = views
  const isSingle = row.target === 'Foe' && only !== undefined
  // 並び順の番号の代わりに、生きている者の何番目かを渡す
  const victim = isSingle ? pickVictim(only.found.members, SUMMONED_PARTY, context) : 0
  const place = isSingle ? only.found.members.slice(0, victim).filter(({ hp }) => hp > 0).length : 0
  const tired = tireOf(group.tired, school, group.members, SUMMONED_PARTY, context)
  const result = affectFoes(
    withSummoned(game, { ...group, ...(tired && { tired }) }),
    views,
    row,
    place,
    context,
  )
  return accept(result.game, [{ type: 'AllyCast', monsterId: group.monsterId, spell }, ...result.events])
}

/** 敵の1グループの、生きている全員に当たる。属性に強い敵には半分 */
function breatheAsAlly(
  game: Game,
  { monsterId }: SummonedGroup,
  element: Element,
  hp: number,
  { monsterParty, group, found }: FoeGroupView,
  { tables }: Context,
): Accepted {
  const { resists, xp } = rowOf(tables.monsters.monsters, found.monsterId)
  const full = Math.floor(hp / tables.combat.breath.hpDivisor)
  const damage = resists.some((other) => other === element) ? halve(full) : full
  const members = found.members.map((m) => ({ ...m, hp: Math.max(0, m.hp - damage) }))
  const alive = found.members.filter((m) => m.hp > 0)
  const killed = alive.filter((m) => m.hp <= damage).length
  const burnt = withMembers(game, { monsterParty, group }, members)
  return accept(killed > 0 ? creditKill(burnt, monsterParty, killed * xp) : burnt, [
    { type: 'AllyBreathed', monsterId, element },
    {
      ...{ type: 'FoesHurt', foe: nameOf(found), killed },
      amounts: alive.map((m) => Math.min(m.hp, damage)),
    },
  ])
}

const nameOf = ({ monsterId, identified }: Foe): Foe => ({ monsterId, identified })
const withMembers = (game: Game, { monsterParty, group }: Target, members: readonly MonsterView[]): Game =>
  changeParties(game, (party) =>
    party.id === monsterParty
      ? { ...party, groups: party.groups.map((g, i) => (i === group ? { ...g, members } : g)) }
      : party,
  )

function strikeAsAlly(game: Game, summoned: SummonedGroup, view: FoeGroupView, context: Context): Accepted {
  const { monsterParty, group, found, entry } = view
  const { monsters } = context.tables.monsters
  const index = pickVictim(found.members, SUMMONED_PARTY, context)
  const row = rowOf(monsters, found.monsterId)
  const clash = strikeMonster(
    rowOf(monsters, summoned.monsterId),
    SUMMONED_PARTY,
    { members: found.members, index, row, acChange: entry.acChange ?? 0 },
    isBossKind(game, monsterParty, found.monsterId),
    context,
  )
  const struck = withMembers(game, { monsterParty, group }, clash.members)
  return accept(clash.members[index]?.hp === 0 ? creditKill(struck, monsterParty, row.xp) : struck, [
    { ...clash.event, isAlly: true, attacker: nameOf(summoned), target: nameOf(found) },
  ])
}

/** 敵の1体が、召喚した組の1体を打つ。どちらかが、先に行動できなくなったか、いなくなっていれば、何もしない（REQ-91） */
export function strikeAlly(
  game: Game,
  { monsterParty, group }: Target,
  index: number,
  context: Context,
): Accepted {
  const found = engaged(game).find(({ id }) => id === monsterParty)?.groups[group]
  const attacker = found?.members[index]
  const summoned = summonedGroup(game)
  if (!found || attacker?.status !== 'Ok' || attacker.hp === 0 || !summoned) return accept(game)
  const { monsters } = context.tables.monsters
  const clash = strikeMonster(
    rowOf(monsters, found.monsterId),
    monsterParty,
    {
      ...{ members: summoned.members, index: pickVictim(summoned.members, monsterParty, context) },
      ...{ row: rowOf(monsters, summoned.monsterId), acChange: 0 },
    },
    false,
    context,
  )
  return accept(withSummoned(game, { ...summoned, members: [...clash.members] }), [
    { ...clash.event, isAlly: false, attacker: nameOf(found), target: nameOf(summoned) },
  ])
}

interface Struck {
  readonly members: readonly MonsterView[]
  /** 打たれる者の番号（0 から） */
  readonly index: number
  readonly row: MonsterRow
  readonly acChange: number
}
/** モンスターどうしの打撃。毒とレベルの低下は、モンスターには効かない。monsterParty は、打つ者の組 */
function strikeMonster(
  attacker: MonsterRow,
  monsterParty: number,
  { members, index, row, acChange }: Struck,
  isBoss: boolean,
  { dice, rules, tables }: Context,
) {
  const victim = members[index]
  if (!victim) throw new Error('打たれる者がいない')
  const level = attacker.hp.count
  const chance = monsterHitChance(level, row.ac + acChange, false, tables)
  let hits = 0
  let sum = 0
  for (const attack of attacker.attacks) {
    if (!dice.chance({ kind: 'MonsterHits', monsterParty }, chance)) continue
    hits++
    sum += rollDice(dice, { kind: 'MonsterDamage', monsterParty }, attack)
  }
  const damage = sum * (victim.status === 'Asleep' ? tables.combat.damage.asleepMultiplier : 1)

  let struck: MonsterView = { ...victim, hp: Math.max(0, victim.hp - damage) }
  let outcome: ClashOutcome | null = damage > 0 && struck.hp === 0 ? 'Killed' : null
  const suffers = (effect: MonsterRow['onHit'][number]) =>
    damage > 0 && struck.hp > 0 && attacker.onHit.includes(effect)
  const withstood = Math.min(1, (rules.summon.withstandPercentPerLevel * row.hp.count) / 100)
  const withstands = () => dice.chance({ kind: 'FoeWithstands', monsterParty }, withstood)
  if (suffers('Paralyze') && struck.status !== 'Paralyzed' && !withstands()) {
    struck = { ...struck, status: 'Paralyzed' }
    outcome = 'Paralyzed'
  }
  if (suffers('Petrify') && !isBoss && !withstands()) {
    struck = { ...struck, hp: 0 }
    outcome = 'Petrified'
  }
  if (
    suffers('CriticalHit') &&
    dice.chance({ kind: 'MonsterFells', monsterParty }, memberBeheadingChance(level, row.hp.count, tables))
  ) {
    struck = { ...struck, hp: 0 }
    outcome = 'Beheaded'
  }
  return {
    members: members.map((m, i) => (i === index ? struck : m)),
    event: { type: 'MonstersClashed' as const, hits, damage, outcome },
  }
}
