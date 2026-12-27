import type { ResistanceCategory } from '../generated/t03-class-abilities.ts'
import type { Element } from '../generated/t09-monsters.ts'
import { definitionOf } from './equipment.ts'
import type { Game } from './game.ts'
import { xpToReach } from './level.ts'
import { isDead } from './party.ts'
import { resistChance } from './resistance.ts'
import type { Context, GameEvent } from './result.ts'
import type { Tables } from './tables.ts'

// 敵の打撃が当たった後に起きること（REQ-196〜198）と、持っているだけで働く品（REQ-199, 200）。順は docs/design/combat.md

type Member = Game['roster'][number]
type MonsterRow = Tables['monsters']['monsters'][number]
type Item = Tables['items']['items'][number]

/** 持っている品。装備は問わない */
const carried = ({ inventory }: Member, tables: Tables): readonly Item[] =>
  inventory.map(({ item }) => definitionOf(item.definitionId, tables))

/** その攻撃を防ぐ品を持っているか。敵の打撃にも、罠の毒にも、ブレスにも効く。石化を防ぐ品はない */
export const resists = (member: Member, attack: Element, tables: Tables): boolean =>
  carried(member, tables).some((item) => item.resists.some((element) => element === attack))

/** その種類の敵の打撃を防ぐ確率（REQ-199）。防ぐ品がなければ 0 */
export const wardChance = (member: Member, kind: MonsterRow['kind'], tables: Tables): number =>
  carried(member, tables).some(({ protectsFrom }) => protectsFrom.some((other) => other === kind))
    ? tables.combat.ward.percent / 100
    : 0

/** 持っている品による、1ターンの HP の増減（REQ-200） */
export const regenerationOf = (member: Member, tables: Tables): number =>
  carried(member, tables).reduce((sum, { regeneration }) => sum + regeneration, 0)

/** レベルによる、首をはねる確率（REQ-198） */
const beheadingChance = (level: number, { combat: { beheading } }: Tables): number =>
  Math.min(beheading.maxPercent, level * beheading.percentPerLevel) / 100

/** 味方が、レベル foeLevel の敵の首をはねる確率 */
export function memberBeheadingChance(level: number, foeLevel: number, tables: Tables): number {
  const { monsterDie, monsterBase } = tables.combat.beheading
  return (beheadingChance(level, tables) * Math.max(0, monsterDie - monsterBase - foeLevel)) / monsterDie
}

interface Afflicted {
  readonly member: Member
  /** レベルを下げられたか */
  readonly drained: boolean
  readonly events: readonly GameEvent[]
}

/** ダメージを受けた者に、打撃の残りの効果を順に起こす。drainable は、この戦闘でまだレベルを下げられていないか */
export function afflict(struck: Member, row: MonsterRow, drainable: boolean, context: Context): Afflicted {
  const { dice, tables } = context
  const { id } = struck
  const events: GameEvent[] = []
  let member = struck
  let drained = false
  const fails = (category: ResistanceCategory): boolean =>
    !dice.chance({ kind: 'Resist', character: id }, resistChance(member, category, tables))
  const suffers = (effect: MonsterRow['onHit'][number]): boolean =>
    !isDead(member) && row.onHit.includes(effect)

  if (suffers('Poison') && !member.poisoned && !resists(member, 'Poison', tables) && fails('Poison')) {
    member = { ...member, poisoned: true }
    events.push({ type: 'Poisoned', character: id })
  }
  const isStiff = member.status === 'Paralyzed' || member.status === 'Petrified'
  if (suffers('Paralyze') && !isStiff && fails('Poison')) {
    member = { ...member, status: 'Paralyzed' }
    events.push({ type: 'Paralyzed', characters: [id] })
  }
  if (suffers('Petrify') && member.status !== 'Petrified' && fails('Petrify')) {
    member = { ...member, status: 'Petrified' }
    events.push({ type: 'Petrified', characters: [id] })
  }
  if (row.drain > 0 && !isDead(member) && drainable && !resists(member, 'LevelDrain', tables)) {
    member = drain(member, row.drain, context)
    drained = true
    events.push(
      isDead(member)
        ? { type: 'LifeDrained', character: id }
        : { type: 'LevelDrained', character: id, level: member.level },
    )
  }
  if (
    suffers('CriticalHit') &&
    fails('Poison') &&
    dice.chance({ kind: 'MonsterBeheads', character: id }, beheadingChance(row.hp.count, tables))
  ) {
    member = { ...member, hp: 0, status: 'Dead' }
    events.push({ type: 'Beheaded', character: id })
  }
  return { member, drained, events }
}

/**
 * レベルを下げる（REQ-197, 232）。経験値は、今のクラスで新しいレベルにちょうど届く値になる。
 * レベルを保ったまま NINJA になった者（town-rules.md の BecomeNinja）なら、増えることもある
 */
export function drain(member: Member, levels: number, context: Context): Member {
  const level = Math.max(1, member.level - levels)
  const maxHp = Math.max(1, Math.floor(member.maxHp / member.level) * level)
  const drained = { ...member, level, maxHp, xp: xpToReach({ class: member.class, level }, context) }
  return member.level - levels < 1
    ? { ...drained, hp: 0, status: 'Dead' }
    : { ...drained, hp: Math.min(member.hp, maxHp) }
}
