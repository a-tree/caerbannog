import type { Item } from '../generated/save-data.ts'
import { definitionOf, isMisaligned, memberOf, weaponOf, withCharacters } from './equipment.ts'
import type { DeepReadonly, Game } from './game.ts'
import type { MonsterView } from './pursuit.ts'
import {
  accept,
  type Accepted,
  type Context,
  type Foe,
  type GameEvent,
  type PoisonOutcome,
} from './result.ts'
import type { Tables } from './tables.ts'

// 武器に塗る毒（REQ-269, 270）と、当たった敵を毒にすること（REQ-271）。HP が減るのは foePoison.ts、値は rules.json の foePoison

type Member = Game['roster'][number]
type MonsterRow = Tables['monsters']['monsters'][number]

/** 毒を落とした品 */
export function withoutCoat(item: DeepReadonly<Item>): DeepReadonly<Item> {
  const { coated, ...rest } = item
  return coated ? rest : item
}

/** 毒の効く武器。属性の合わない武器は、素手とみなすので効かない */
function coatableOf(member: Member, tables: Tables) {
  const held = weaponOf(member, tables)
  return held && !isMisaligned(definitionOf(held.item.definitionId, tables), member) ? held : undefined
}

/** 装備中の武器に、毒を塗ってあるか */
export const hasCoat = (member: Member, tables: Tables): boolean =>
  coatableOf(member, tables)?.item.coated === true

/** 毒を塗れない理由 */
export function coatProblem(member: Member, tables: Tables): 'NoWeaponToCoat' | 'AlreadyCoated' | null {
  const held = coatableOf(member, tables)
  if (!held) return 'NoWeaponToCoat'
  return held.item.coated ? 'AlreadyCoated' : null
}

/** 装備中の武器に毒を塗る。呼ぶ側が、塗れることを確かめておく */
export function coat(game: Game, id: number, tables: Tables): Accepted {
  const member = memberOf(game, id)
  const held = member && coatableOf(member, tables)
  if (!held) throw new Error(`${id} に、毒を塗れる武器がない`)
  const inventory = member.inventory.map((e) =>
    e === held ? { ...e, item: { ...e.item, coated: true as const } } : e,
  )
  return accept(withCharacters(game, { ...member, inventory }), [
    { type: 'WeaponCoated', character: id, definitionId: held.item.definitionId },
  ])
}

/** 装備中の武器の毒を落とす。塗ってなければ、変わらない */
export function uncoat(member: Member): Member {
  if (!member.inventory.some(({ item, equipped }) => equipped && item.coated)) return member
  const inventory = member.inventory.map((e) => (e.equipped ? { ...e, item: withoutCoat(e.item) } : e))
  return { ...member, inventory }
}

type FoePoison = Context['rules']['foePoison']
type Chances = Pick<Context, 'dice' | 'rules'>
type Change = Pick<MonsterView, 'poison'>

/** 毒の効かない種類か、毒を防ぐ敵か（REQ-271） */
export const defiesPoison = ({ kind, resists }: MonsterRow, { immuneKinds }: FoePoison): boolean =>
  immuneKinds.includes(kind) || resists.includes('Poison')

/** 敵の1体を毒にしようとする。change は、その者に起きる変化。効かない敵と、もう毒を受けている者には、判定しない */
export function poisonFoe(
  aimed: MonsterView,
  row: MonsterRow,
  monsterParty: number,
  { dice, rules: { foePoison } }: Chances,
): { readonly outcome: PoisonOutcome; readonly change: Change } {
  if (aimed.poison) return { outcome: 'Already', change: {} }
  if (defiesPoison(row, foePoison)) return { outcome: 'Immune', change: {} }
  const { damage, turns, resistPercentPerLevel, maxResistPercent } = foePoison
  const percent = Math.min(maxResistPercent, resistPercentPerLevel * row.hp.count)
  if (dice.chance({ kind: 'FoeResistsPoison', monsterParty }, percent / 100))
    return { outcome: 'Resisted', change: {} }
  return { outcome: 'Poisoned', change: { poison: { damage, remainingTurns: turns } } }
}

/** 毒の結果の知らせ。正体の分からない敵なら、効かない種類であることは教えない */
export const toldPoison = (foe: Foe | null, outcome: PoisonOutcome): GameEvent => ({
  ...{ type: 'FoePoisoned', foe },
  outcome: outcome === 'Immune' && !foe?.identified ? 'Resisted' : outcome,
})

interface Struck {
  readonly aimed: MonsterView
  readonly row: MonsterRow
  readonly monsterParty: number
  /** 知らせに出す名前 */
  readonly foe: Foe | null
  readonly damage: number
  /** 打撃の後の HP */
  readonly hp: number
}
/** 打撃か射撃が当たった後に、塗った毒が起こすこと。ダメージを与え、倒していなければ、毒にしようとする（REQ-271） */
export function coatedBlow(
  member: Member,
  { aimed, row, monsterParty, foe, damage, hp }: Struck,
  { dice, rules, tables }: Chances & Pick<Context, 'tables'>,
): { readonly change: Change; readonly events: readonly GameEvent[] } {
  if (damage === 0 || hp === 0 || !hasCoat(member, tables)) return { change: {}, events: [] }
  const { outcome, change } = poisonFoe(aimed, row, monsterParty, { dice, rules })
  return { change, events: outcome === 'Already' ? [] : [toldPoison(foe, outcome)] }
}
