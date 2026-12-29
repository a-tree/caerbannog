import { rollDice } from './dice.ts'
import { charmChance } from './barriers.ts'
import type { MonstersView, MonsterView } from './pursuit.ts'
import type { Context, Foe, GameEvent, SpellStatus } from './result.ts'
import { rowOf, type Tables } from './tables.ts'

// 呪文が、敵の1つのグループに及ぼす効果。戦闘と移動画面で使う。効果は T-08、式は docs/design/combat.md

export type SpellRow = Tables['spells']['spells'][number]
export type Effect<Type extends SpellRow['effect']['type']> = Extract<SpellRow['effect'], { type: Type }>
type Group = MonstersView['groups'][number]

/** T-08 の行。まだ効果が決まっていない呪文なら undefined */
export const spellOf = (spell: string, { spells }: Tables): SpellRow | undefined =>
  spells.spells.find(({ id }) => id === spell)

/** 呪文の当たるグループ */
export interface AimedGroup {
  readonly monsterParty: number
  readonly group: Group
  /** ボス自身か。必ず倒す呪文が効かない */
  readonly isBoss: boolean
  /** 状態を起こす呪文をかわす確率（%）。防ぐ確率の下限になる（REQ-250） */
  readonly dodgePercent: number
  /** 呪文無効化を、願いでなくしてあるか（REQ-234） */
  readonly isStripped?: boolean
  /** 唱えたか、品を使った者のレベル */
  readonly casterLevel: number
  /** 唱えた者の、その呪文の系統の能力値。品と、召喚したモンスターの呪文なら null（REQ-238） */
  readonly casterAttribute: number | null
  /** 知らせに出す名前。見えない相手なら null（REQ-81） */
  readonly foe: Foe | null
}

/** 1体ごとの判定に要る分 */
type Aimed = Omit<AimedGroup, 'group' | 'foe'>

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
  target: AimedGroup,
  effect: SpellRow['effect'],
  place: number | null,
  context: Pick<Context, 'dice' | 'rules' | 'tables'>,
): Affected {
  const { group, foe } = target
  const row = rowOf(context.tables.monsters.monsters, group.monsterId)
  const alive = group.members.flatMap(({ hp }, index) => (hp > 0 ? [index] : []))
  const aimed = place === null ? alive : alive.slice(place % alive.length).slice(0, 1)
  if (effect.type === 'Rays') return shower(target, effect, aimed, row, context)
  const members = group.members.map((member, index) =>
    aimed.includes(index) ? affectFoe(member, row, effect, target, context) : member,
  )
  const affected = tally(group, members, aimed, row)
  const status = statusOf(effect)
  if (status) {
    const count = aimed.filter((index) => members[index] !== group.members[index]).length
    return { ...affected, events: [{ type: 'FoesAfflicted', foe, status, count }] }
  }
  const damages = aimed.map((index) => {
    const left = members[index]?.hp ?? 0
    return { amount: (group.members[index]?.hp ?? 0) - left, killed: left === 0 }
  })
  return { ...affected, events: [{ type: 'FoesHurt', foe, damages }] }
}

/** 倒した数と経験値を添える */
function tally(group: Group, members: Group['members'], aimed: readonly number[], { xp }: MonsterRow) {
  const killed = aimed.filter((index) => members[index]?.hp === 0).length
  return { group: { ...group, members }, killed, xp: killed * xp }
}

/** グループの1体ごとに光線を浴びせ、ダメージと、起きた状態ごとの数をまとめて知らせる（REQ-230） */
function shower(
  target: AimedGroup,
  effect: Effect<'Rays'>,
  aimed: readonly number[],
  row: MonsterRow,
  context: Pick<Context, 'dice' | 'rules'>,
): Affected {
  const { group, foe } = target
  const struck = new Map(
    aimed.flatMap((index) => {
      const member = group.members[index]
      return member ? [[index, showerFoe(member, row, effect, target, context)] as const] : []
    }),
  )
  const members = group.members.map((member, index) => struck.get(index)?.member ?? member)
  const results = [...struck.values()]
  const burnt = results.filter(({ damage }) => damage > 0)
  const statuses = results.flatMap((result) => result.statuses)
  const afflicted = [...new Set(statuses)].map((status): GameEvent => {
    const count = statuses.filter((other) => other === status).length
    return { type: 'FoesAfflicted', foe, status, count }
  })
  // 何も起きなければ、効かなかったと知らせる
  const isVain = burnt.length === 0 && afflicted.length === 0
  // 石化か即死で倒れた者は、FoesAfflicted で数える
  const damages = isVain
    ? [{ amount: 0, killed: false }]
    : burnt.map(({ member, damage, statuses: own }) => ({
        amount: damage,
        killed: member.hp === 0 && !own.includes('Dead'),
      }))
  const hurt: GameEvent[] = damages.length > 0 ? [{ type: 'FoesHurt', foe, damages }] : []
  return { ...tally(group, members, aimed, row), events: [...hurt, ...afflicted] }
}

/** 1体に、違う光線を順に浴びせる。倒れたら、残りは浴びせない */
function showerFoe(
  member: MonsterView,
  row: MonsterRow,
  { count, rays }: Effect<'Rays'>,
  target: AimedGroup,
  context: Pick<Context, 'dice' | 'rules'>,
): { readonly member: MonsterView; readonly damage: number; readonly statuses: readonly SpellStatus[] } {
  const { monsterParty } = target
  let current = member
  let damage = 0
  let left = rays
  const statuses: SpellStatus[] = []
  for (let i = 0; i < count && current.hp > 0; i++) {
    const ray = context.dice.pick({ kind: 'RayDrawn', monsterParty }, left)
    left = left.filter((other) => other !== ray)
    const next = affectFoe(current, row, ray, target, context)
    if (ray.type === 'Damage') damage += current.hp - next.hp
    else if (next !== current) statuses.push(ray.status)
    current = next
  }
  // 倒れたら、その前に起きた状態は知らせない
  const told = current.hp > 0 ? statuses : statuses.filter((status) => status === 'Dead')
  return { member: current, damage, statuses: told }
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
  target: Aimed,
  context: Pick<Context, 'dice' | 'rules'>,
): MonsterView {
  const { isBoss, isStripped, casterLevel, monsterParty } = target
  const { dice, rules } = context
  switch (effect.type) {
    case 'Damage': {
      if (effect.onlyKind !== null && effect.onlyKind !== row.kind) return member
      if (
        row.spellImmunity > 0 &&
        !isStripped &&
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
      return inflictFoe(member, row, effect, target, context)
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
      if (withstands(row, effect.foeResist, target, context)) return member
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
    case 'Quicken':
    case 'Sharpen':
    case 'Unbind':
    case 'Revive':
    case 'Boon':
    case 'Summon':
    case 'Screen':
    case 'Fizzle':
    case 'Dissolve':
    case 'Rays':
    case 'Wish':
      throw new Error(`${effect.type} は、敵にかけられない`)
  }
}

function inflictFoe(
  member: MonsterView,
  row: MonsterRow,
  { status, foeResist, onlyKind, immuneKinds, needsSleepable }: Effect<'Inflict'>,
  target: Aimed,
  context: Pick<Context, 'dice' | 'rules'>,
): MonsterView {
  const { rules } = context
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
    (status === 'Dead' && target.isBoss)
  if (isSame || isDeeper || isImmune) return member
  if (withstands(row, foeResist, target, context)) return member
  if (status === 'Silenced') return { ...member, silenced: true }
  if (status === 'Distracted') return { ...member, distracted: rules.duration.shortTurns }
  if (status === 'Stunned') return { ...member, status: 'Paralyzed', stunned: true }
  return status === 'Dead' ? { ...member, hp: 0 } : { ...member, status }
}

/** 敵が防ぐか（REQ-238）。防げない呪文なら、かわせるボスのほかは、判定しない */
function withstands(
  { hp }: MonsterRow,
  resist: Effect<'Inflict'>['foeResist'],
  { casterLevel, casterAttribute, dodgePercent, monsterParty }: Aimed,
  { dice, rules }: Pick<Context, 'dice' | 'rules'>,
): boolean {
  const question = { kind: 'FoeWithstands', monsterParty } as const
  if (resist === null) return dodgePercent > 0 && dice.chance(question, dodgePercent / 100)
  const { percentPerLevel, percentPerAttribute, attributeBase, maxPercent, classes } = rules.foeResist
  const { basePercent, minPercent } = classes[resist]
  const byLevel = percentPerLevel * (hp.count - casterLevel)
  const byAttribute = percentPerAttribute * ((casterAttribute ?? attributeBase) - attributeBase)
  const percent = Math.min(maxPercent, Math.max(minPercent, basePercent + byLevel - byAttribute))
  return dice.chance(question, Math.max(dodgePercent, percent) / 100)
}

/** 端数は切り上げる。ブレスと同じ */
export const halve = (damage: number): number => Math.ceil(damage / 2)
