import { rollDice } from './dice.ts'
import { charmChance } from './barriers.ts'
import type { MonstersView, MonsterView } from './pursuit.ts'
import type { Context, Foe, GameEvent, SpellStatus } from './result.ts'
import { rowOf, type Tables } from './tables.ts'

// 呪文が、敵の1つのグループに及ぼす効果。戦闘と移動画面で使う。効果は T-08、式は docs/design/combat.md

export type SpellRow = Tables['spells']['spells'][number]
export type Effect<Type extends SpellRow['effect']['type']> = Extract<SpellRow['effect'], { type: Type }>
type Group = MonstersView['groups'][number]

/** 呪文の当たるグループ */
export interface AimedGroup {
  readonly monsterParty: number
  readonly group: Group
  /** ボス自身か。必ず倒す呪文が効かない */
  readonly isBoss: boolean
  /** 唱えたか、品を使った者のレベル */
  readonly casterLevel: number
  /** 知らせに出す名前。見えない相手なら null（REQ-81） */
  readonly foe: Foe | null
}

/** 倒した者は、hp 0 で残す */
interface Affected {
  readonly group: Group
  readonly killed: number
  /** 倒した分の経験値 */
  readonly xp: number
  readonly events: readonly GameEvent[]
}

/** 1つのグループに効果を及ぼす。place は、1体だけを狙う呪文の、唱えた者の並び順の番号。全員に当たるなら null */
export function affectGroup(
  { monsterParty, group, isBoss, casterLevel, foe }: AimedGroup,
  effect: SpellRow['effect'],
  place: number | null,
  context: Pick<Context, 'dice' | 'rules' | 'tables'>,
): Affected {
  const row = rowOf(context.tables.monsters.monsters, group.monsterId)
  const alive = group.members.flatMap(({ hp }, index) => (hp > 0 ? [index] : []))
  const aimed = place === null ? alive : alive.slice(place % alive.length).slice(0, 1)
  if (effect.type === 'Rays')
    return shower({ monsterParty, group, isBoss, casterLevel, foe }, effect, aimed, row, context)
  const members = group.members.map((member, index) =>
    aimed.includes(index)
      ? affectFoe(member, row, effect, { isBoss, casterLevel, monsterParty }, context)
      : member,
  )
  const killed = aimed.filter((index) => members[index]?.hp === 0).length
  const affected = { group: { ...group, members }, killed, xp: killed * row.xp }
  const status = statusOf(effect)
  if (status) {
    const count = aimed.filter((index) => members[index] !== group.members[index]).length
    return { ...affected, events: [{ type: 'FoesAfflicted', foe, status, count }] }
  }
  const amounts = aimed.map((index) => (group.members[index]?.hp ?? 0) - (members[index]?.hp ?? 0))
  return { ...affected, events: [{ type: 'FoesHurt', foe, amounts, killed }] }
}

/** 1体ごとに、無作為に選んだ光線を浴びせる（REQ-230） */
function shower(
  { monsterParty, group, isBoss, casterLevel, foe }: AimedGroup,
  { count, rays }: Effect<'Rays'>,
  aimed: readonly number[],
  row: MonsterRow,
  context: Pick<Context, 'dice' | 'rules'>,
): Affected {
  const amounts: number[] = []
  const afflicted: SpellStatus[] = []
  let burnt = 0
  const members = group.members.map((member, index) => {
    if (!aimed.includes(index)) return member
    let current = member
    let damage = 0
    let statuses: SpellStatus[] = []
    let left = rays
    for (let i = 0; i < count && current.hp > 0; i++) {
      const ray = context.dice.pick({ kind: 'RayDrawn', monsterParty }, left)
      left = left.filter((other) => other !== ray)
      const struck = affectFoe(current, row, ray, { isBoss, casterLevel, monsterParty }, context)
      if (ray.type === 'Damage') {
        damage += current.hp - struck.hp
        if (struck.hp === 0) burnt++
      } else if (struck !== current) statuses.push(ray.status)
      // 倒れたら、その前に起きた状態は知らせない
      if (struck.hp === 0) statuses = statuses.filter((status) => status === 'Dead')
      current = struck
    }
    if (damage > 0) amounts.push(damage)
    afflicted.push(...statuses)
    return current
  })
  const killed = aimed.filter((index) => members[index]?.hp === 0).length
  const events: GameEvent[] = [...new Set(afflicted)].map((status) => ({
    ...{ type: 'FoesAfflicted', foe, status },
    count: afflicted.filter((other) => other === status).length,
  }))
  // 何も起きなければ、効かなかったと知らせる
  if (amounts.length > 0 || events.length === 0)
    events.unshift({ type: 'FoesHurt', foe, amounts: amounts.length > 0 ? amounts : [0], killed: burnt })
  return { group: { ...group, members }, killed, xp: killed * row.xp, events }
}

/** 知らせに出す、起きる状態。ダメージの呪文なら null */
function statusOf(effect: SpellRow['effect']) {
  if (effect.type === 'Inflict') return effect.status
  if (effect.type === 'Perish') return 'Dead'
  if (effect.type === 'Charm') return 'Charmed'
  return effect.type === 'Sap' ? 'Sapped' : null
}

type MonsterRow = Tables['monsters']['monsters'][number]
/** 効かなければ、元のままの値を返す */
function affectFoe(
  member: MonsterView,
  row: MonsterRow,
  effect: SpellRow['effect'],
  { isBoss, casterLevel, monsterParty }: Pick<AimedGroup, 'isBoss' | 'casterLevel' | 'monsterParty'>,
  { dice, rules }: Pick<Context, 'dice' | 'rules'>,
): MonsterView {
  switch (effect.type) {
    case 'Damage': {
      if (effect.onlyKind !== null && effect.onlyKind !== row.kind) return member
      if (
        row.spellImmunity > 0 &&
        dice.chance({ kind: 'FoeUnaffected', monsterParty }, row.spellImmunity / 100)
      )
        return member
      const full = rollDice(dice, { kind: 'SpellAmount' }, effect.dice)
      const isEased = row.resists.some((element) => element === effect.element)
      return { ...member, hp: Math.max(0, member.hp - (isEased ? halve(full) : full)) }
    }
    case 'LeaveHp':
      if (isBoss) return member
      return { ...member, hp: Math.min(member.hp, rollDice(dice, { kind: 'SpellAmount' }, effect.dice)) }
    case 'Perish': {
      // 必ず倒す呪文は、解呪と同じく、ボス自身には効かない
      const survives = isBoss || row.hp.count > effect.maxLevel || effect.immuneKinds.includes(row.kind)
      return survives ? member : { ...member, hp: 0 }
    }
    case 'Inflict':
      return inflictFoe(member, row, effect, isBoss, monsterParty, { dice, rules })
    case 'Charm': {
      // 眠りと麻痺は、魅了に置き換えない
      if (isBoss || member.status !== 'Ok') return member
      const chance = charmChance(casterLevel, row.hp.count, rules)
      return dice.chance({ kind: 'FoeCharmed', monsterParty }, chance)
        ? { ...member, status: 'Charmed' }
        : member
    }
    case 'Sap': {
      // 呪文を使わない敵には、奪うものがない
      if (row.mageSpells + row.priestSpells === 0) return member
      if (withstands(row, effect.foeResist, monsterParty, dice)) return member
      const levels = (member.sapped?.levels ?? 0) + effect.levels
      return { ...member, sapped: { levels, remainingTurns: rules.duration.shortTurns } }
    }
    case 'Heal':
    case 'ArmorClass':
    case 'Lasting':
    case 'MapFloor':
    case 'Relocate':
    case 'Unlock':
    case 'XRay':
    case 'Haste':
    case 'Revive':
    case 'Summon':
    case 'Screen':
    case 'Fizzle':
    case 'Dissolve':
    case 'Rays':
      throw new Error(`${effect.type} は、敵にかけられない`)
  }
}

function inflictFoe(
  member: MonsterView,
  row: MonsterRow,
  { status, foeResist, onlyKind, immuneKinds, needsSleepable }: Effect<'Inflict'>,
  isBoss: boolean,
  monsterParty: number,
  { dice, rules }: Pick<Context, 'dice' | 'rules'>,
): MonsterView {
  const isSame =
    status === 'Silenced'
      ? member.silenced
      : status === 'Stunned'
        ? member.stunned === true
        : status === 'Distracted'
          ? // 移動画面で残りが減っていれば、かけ直して延ばす
            member.distracted === rules.duration.shortTurns
          : member.status === status
  // 麻痺している者は、もう眠らない
  const isDeeper = status === 'Asleep' && member.status === 'Paralyzed'
  const isImmune =
    (needsSleepable && !row.sleepable) ||
    (onlyKind !== null && onlyKind !== row.kind) ||
    immuneKinds.includes(row.kind) ||
    (status === 'Dead' && isBoss)
  if (isSame || isDeeper || isImmune) return member
  if (withstands(row, foeResist, monsterParty, dice)) return member
  if (status === 'Silenced') return { ...member, silenced: true }
  if (status === 'Distracted') return { ...member, distracted: rules.duration.shortTurns }
  if (status === 'Stunned') return { ...member, status: 'Paralyzed', stunned: true }
  return status === 'Dead' ? { ...member, hp: 0 } : { ...member, status }
}

/** レベルによる確率で、敵が防ぐか */
function withstands(
  { hp }: MonsterRow,
  {
    basePercent,
    percentPerLevel,
    maxPercent = 100,
  }: Effect<'Inflict'>['foeResist'] & {
    readonly maxPercent?: number
  },
  monsterParty: number,
  dice: Context['dice'],
): boolean {
  const percent = Math.min(maxPercent, basePercent + percentPerLevel * hp.count)
  return dice.chance({ kind: 'FoeWithstands', monsterParty }, percent / 100)
}

/** 端数は切り上げる。ブレスと同じ */
export const halve = (damage: number): number => Math.ceil(damage / 2)
