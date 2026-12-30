import type { Game } from './game.ts'
import { definitionOf, isMisaligned } from './equipment.ts'
import type { MonsterView } from './pursuit.ts'
import type { Context } from './result.ts'
import { rowOf, type Tables } from './tables.ts'

// 打撃の計算（T-12）。式は docs/design/combat.md

type Member = Game['roster'][number]
interface DiceCount {
  readonly count: number
  readonly sides: number
  readonly bonus: number
}

/** 味方1人の打撃 */
export interface MemberAttack {
  /** 命中。大きいほど当たる */
  readonly hit: number
  /** 1ラウンドに打撃を行う回数 */
  readonly attacks: number
  /** 1回当たるごとのダメージ */
  readonly dice: DiceCount
  /** ダメージが増える、モンスターの種類 */
  readonly slays: readonly string[]
  /** 首をはねることがあるか（REQ-198） */
  readonly beheads: boolean
  /** 前列と後列のそれぞれから、前から数えていくつ目のグループまで届くか（REQ-195） */
  readonly range: { readonly front: number; readonly back: number }
  /** 使うのに要る弾。戦闘では減らない */
  readonly ammo: string | null
  /** 投げたときの違い。投げられる武器でなければ null */
  readonly thrown: Throw | null
}

export interface Throw {
  /** 命中。クラスの基本値が、近接と違う（REQ-259） */
  readonly hit: number
  /** ダメージの倍率（REQ-259） */
  readonly multiplier: number
  /** 投げても手元に戻るか（REQ-260） */
  readonly returns: boolean
}

export function attackOf(member: Member, tables: Tables): MemberAttack {
  const { classes, limits, misaligned } = tables.classAbilities
  const { damage, reach } = tables.combat
  const job = rowOf(classes, member.class)
  const { attacksBase, attacksLevelDivisor } = job
  const { above, below } = strengthOf(member, tables)

  const worn = member.inventory
    .filter(({ equipped }) => equipped)
    .map(({ item }) => definitionOf(item.definitionId, tables))
  // 属性の合わない品は、命中を下げるだけで、ほかの力を出さない
  const fitting = worn.filter((definition) => !isMisaligned(definition, member))
  const weapon = fitting.find(({ slot }) => slot === 'Weapon')
  const ammo = weapon?.ammo ?? null
  const modifiers =
    above -
    below +
    (ammo === null ? 0 : job.bowHit) +
    fitting.reduce((sum, definition) => sum + definition.hit, 0) -
    (worn.length - fitting.length) * misaligned.hitPenalty
  const throwing = weapon?.throwing ?? null
  const byClass =
    attacksBase + (attacksLevelDivisor === null ? 0 : Math.floor(member.level / attacksLevelDivisor))
  const attacks = Math.min(limits.maxAttacks, Math.max(byClass, ...fitting.map((item) => item.attacks)))

  const unarmed = member.class === 'Ninja' ? damage.unarmedNinja : damage.unarmed
  const dice = weapon?.damage ?? unarmed
  return {
    hit: job.hitBase + Math.floor(member.level / job.hitLevelDivisor) + modifiers,
    attacks,
    dice: { ...dice, bonus: dice.bonus + above },
    slays: fitting.flatMap(({ doubleDamageTo }) => doubleDamageTo),
    // 属性の合わない品を1つでも装備していると、NINJA もはねられない
    beheads:
      worn.length === fitting.length &&
      (member.class === 'Ninja' || fitting.some(({ criticalHit }) => criticalHit)),
    range: weapon?.range ?? reach.unarmed,
    ammo,
    thrown: throwing && {
      hit: throwHitOf(member, tables) + modifiers,
      multiplier: job.throwDamagePercent / 100,
      returns: throwing === 'Returns',
    },
  }
}

/** 力による修正。above はプラスの分、below はマイナスの分 */
function strengthOf({ attributes: { strength } }: Member, { combat: { damage } }: Tables) {
  return {
    above: Math.max(0, strength - damage.strengthAbove),
    below: Math.max(0, damage.strengthBelow - strength),
  }
}

/** 投げたときの命中の、クラスとレベルによる分（REQ-259） */
function throwHitOf(member: Member, { classAbilities }: Tables): number {
  const { throwHitBase, throwHitLevelDivisor } = rowOf(classAbilities.classes, member.class)
  return throwHitBase + Math.floor(member.level / throwHitLevelDivisor)
}

/** 武器でない品を投げたときの命中。装備の修正は加わらない */
export function lobHit(member: Member, tables: Tables): number {
  const { above, below } = strengthOf(member, tables)
  return throwHitOf(member, tables) + above - below
}

/** 味方の打撃が当たる確率。groupNumber は、敵の前から何番目のグループか（1 から） */
export function memberHitChance(hit: number, ac: number, groupNumber: number, tables: Tables): number {
  const { memberBase, firstGroupBonus, groupStep } = tables.combat.hit
  return chanceFor(memberBase - ac - hit - firstGroupBonus + groupStep * (groupNumber - 1), tables)
}

/** 敵の打撃が当たる確率 */
export function monsterHitChance(level: number, ac: number, defending: boolean, tables: Tables): number {
  const { monsterBase, defendBonus } = tables.combat.hit
  return chanceFor(monsterBase - ac - level + (defending ? defendBonus : 0), tables)
}

/** 0〜die−1 の乱数が needed 以上になる確率 */
function chanceFor(needed: number, { combat: { hit } }: Tables): number {
  return (hit.die - Math.min(hit.maximum, Math.max(hit.minimum, needed))) / hit.die
}

/** 行動の順番の、素早さによる修正 */
export function delayOf(agility: number, { combat }: Tables): number {
  const row = combat.initiative.agility.find(({ from, to }) => from <= agility && agility <= to)
  if (!row) throw new Error(`素早さ ${agility} の修正が T-12 にない`)
  return row.delay
}

/** 前から groupNumber 番目のグループの、index 番目（0 から）の者が、前列に打撃を行える確率 */
export function reachChance(groupNumber: number, index: number, { combat: { reach } }: Tables): number {
  if (index < reach.alwaysInFirstGroup - (groupNumber - 1)) return 1
  return Math.min(1, (reach.otherPercent + reach.otherPercentPerGroup * groupNumber) / 100)
}

/** 魅了されている敵の、悪くなる AC（REQ-226） */
export const charmedAc = ({ status }: MonsterView, { hindrance }: Context['rules']): number =>
  status === 'Charmed' ? hindrance.charmedArmorClass : 0

/** 魅了されている敵が、打撃でダメージを受けて生き残ったとき、解けるかを判定する（REQ-226） */
export function jolt<M extends MonsterView>(
  struck: M,
  damage: number,
  monsterParty: number,
  { dice, rules }: Pick<Context, 'dice' | 'rules'>,
): M {
  if (struck.status !== 'Charmed' || damage === 0 || struck.hp === 0) return struck
  const breaks = dice.chance({ kind: 'CharmBreaks', monsterParty }, rules.hindrance.charmBreakPercent / 100)
  return breaks ? { ...struck, status: 'Ok' } : struck
}
