import type { School } from '../generated/t07-spell-learning.ts'
import type { Element } from '../generated/t09-monsters.ts'
import { breathWearOf, testBarrier } from './barriers.ts'
import { memberBeheadingChance } from './afflictions.ts'
import { landMonsterBlows } from './blows.ts'
import {
  creditKill,
  engaged,
  groupsOf,
  hasAlive,
  isBossKind,
  withGroup,
  type FoeGroupView,
  type Target,
} from './engagement.ts'
import type { Game, SummonedGroup } from './game.ts'
import { charmedAc, jolt, monsterHitChance } from './melee.ts'
import type { MonsterView } from './pursuit.ts'
import { accept, type Accepted, type ClashOutcome, type Context, type Foe } from './result.ts'
import { halve } from './spellEffects.ts'
import { hurlAtFoes, pickMonsterSpell, tireOf } from './spells.ts'
import { SUMMONED_PARTY, summonedGroup, withSummoned } from './summoning.ts'
import { rowOf, type Tables } from './tables.ts'

// 召喚したモンスターの行動と、敵がそれを打つこと（REQ-217, 218）。式は docs/design/combat.md

type MonsterRow = Tables['monsters']['monsters'][number]
const question = { monsterParty: SUMMONED_PARTY } as const

/** 生きている者から、無作為に1体を選ぶ。その番号（0 から） */
const pickVictim = (members: readonly MonsterView[], monsterParty: number, { dice }: Context): number =>
  dice.pick(
    { kind: 'ClashTarget', monsterParty },
    members.flatMap(({ hp }, index) => (hp > 0 ? [index] : [])),
  )

/** 召喚した組の1体の行動。することも相手も、順番が来たときに決める。行動できないか、敵がいなければ、何もしない。inReach は、打撃の届くグループ */
export function actAsSummoned(
  game: Game,
  index: number,
  inReach: readonly Target[],
  context: Context,
): Accepted {
  const { dice, tables } = context
  const group = summonedGroup(game)
  const actor = group?.members[index]
  const foes = groupsOf(game).filter(hasAlive)
  if (!group || actor?.status !== 'Ok' || actor.hp === 0 || foes.length === 0) return accept(game)

  const row = rowOf(tables.monsters.monsters, group.monsterId)
  const aim = (views: readonly FoeGroupView[]) => dice.pick({ kind: 'SummonedAims', ...question }, views)
  const spell = pickMonsterSpell(row, group.tired, SUMMONED_PARTY, () => false, context)
  if (spell) return castAsSummoned(game, group, spell, foes, aim, context)
  const { breath } = row
  if (breath && dice.chance({ kind: 'MonsterBreathes', ...question }, tables.combat.breath.percent / 100))
    return breatheAsSummoned(game, group, breath, actor.hp, aim(foes), context)
  const near = foes.filter((foe) =>
    inReach.some((other) => other.monsterParty === foe.monsterParty && other.group === foe.group),
  )
  return near.length === 0 ? accept(game) : strikeAsSummoned(game, group, aim(near), context)
}

function castAsSummoned(
  game: Game,
  group: SummonedGroup,
  { spell, school }: { readonly spell: string; readonly school: School },
  foes: readonly FoeGroupView[],
  aim: (views: readonly FoeGroupView[]) => FoeGroupView,
  context: Context,
): Accepted {
  const row = rowOf(context.tables.spells.spells, spell)
  const views = row.target === 'AllFoes' ? foes : [aim(foes)]
  // 1体を狙う呪文は、グループの生きている者の何番目に当てるかを選ぶ
  const alive = views[0]?.found.members.filter(({ hp }) => hp > 0) ?? []
  const place =
    row.target === 'Foe' ? context.dice.pick({ kind: 'ClashTarget', ...question }, [...alive.keys()]) : 0
  const tired = tireOf(group.tired, school, group.members, SUMMONED_PARTY, context)
  const result = hurlAtFoes(
    withSummoned(game, { ...group, ...(tired && { tired }) }),
    views,
    row,
    {
      place,
      casterLevel: rowOf(context.tables.monsters.monsters, group.monsterId).hp.count,
      casterAttribute: null,
    },
    context,
  )
  return accept(result.game, [{ type: 'SummonedCast', monsterId: group.monsterId, spell }, ...result.events])
}

/** 敵の1グループの、生きている全員に当たる。属性に強い敵には半分 */
function breatheAsSummoned(
  game: Game,
  { monsterId }: SummonedGroup,
  element: Element,
  hp: number,
  view: FoeGroupView,
  context: Context,
): Accepted {
  const { tables } = context
  const level = rowOf(tables.monsters.monsters, monsterId).hp.count
  const wall = testBarrier(game, 'foeScreen', { level, wear: breathWearOf(level, context) }, context)
  const { monsterParty, found } = view
  const breath = { type: 'SummonedBreathed', monsterId, element, foe: nameOf(found) } as const
  if (wall.held) return accept(wall.game, [{ ...breath, damages: [] }, ...wall.events])
  const { resists, xp } = rowOf(tables.monsters.monsters, found.monsterId)
  const full = Math.floor(hp / tables.combat.breath.hpDivisor)
  const damage = resists.some((other) => other === element) ? halve(full) : full
  const members = found.members.map((m) => ({ ...m, hp: Math.max(0, m.hp - damage) }))
  const alive = found.members.filter((m) => m.hp > 0)
  const killed = alive.filter((m) => m.hp <= damage).length
  const burnt = withGroup(wall.game, view, { ...found, members })
  return accept(killed > 0 ? creditKill(burnt, monsterParty, killed * xp) : burnt, [
    { ...breath, damages: alive.map((m) => ({ amount: Math.min(m.hp, damage), killed: m.hp <= damage })) },
    ...wall.events,
  ])
}

const nameOf = ({ monsterId, identified }: Foe): Foe => ({ monsterId, identified })

function strikeAsSummoned(
  game: Game,
  summoned: SummonedGroup,
  view: FoeGroupView,
  context: Context,
): Accepted {
  const { monsterParty, found, entry } = view
  const { monsters } = context.tables.monsters
  const index = pickVictim(found.members, SUMMONED_PARTY, context)
  const row = rowOf(monsters, found.monsterId)
  const victim = found.members[index]
  const clash = strikeMonster(
    rowOf(monsters, summoned.monsterId),
    SUMMONED_PARTY,
    {
      members: found.members,
      index,
      row,
      acChange: (entry.acChange ?? 0) + (victim ? charmedAc(victim, context.rules) : 0),
    },
    isBossKind(game, monsterParty, found.monsterId),
    context,
  )
  const struck = withGroup(game, view, { ...found, members: clash.members })
  const foe = nameOf(found)
  const freed = clash.freed ? [{ type: 'FoesFreed', foe, from: 'Charmed', count: 1 } as const] : []
  return accept(clash.members[index]?.hp === 0 ? creditKill(struck, monsterParty, row.xp) : struck, [
    { ...clash.event, bySummoned: true, attacker: nameOf(summoned), target: foe },
    ...freed,
  ])
}

/** 敵の1体が、召喚した組の1体を打つ。どちらかが、先に行動できなくなったか、いなくなっていれば、何もしない（REQ-91） */
export function strikeSummoned(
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
    { ...clash.event, bySummoned: false, attacker: nameOf(found), target: nameOf(summoned) },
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
  const { hits, damage: sum } = landMonsterBlows(attacker, monsterParty, chance, { dice })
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
  const roused = jolt(struck, damage, monsterParty, { dice, rules })
  return {
    members: members.map((m, i) => (i === index ? roused : m)),
    freed: roused !== struck,
    event: { type: 'MonstersClashed' as const, hits, damage, outcome },
  }
}
