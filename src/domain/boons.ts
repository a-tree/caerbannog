import { rollDice } from './dice.ts'
import { definitionOf, isStuck, withCharacters } from './equipment.ts'
import type { Game } from './game.ts'
import { accept, type Accepted, type Context } from './result.ts'
import { ATTRIBUTES } from './roster.ts'
import type { Effect } from './spellEffects.ts'
import type { Tables } from './tables.ts'

// IHALON の恩恵（REQ-231）。値は T-08

type Member = Game['roster'][number]

/** 唱える者が選ぶ恩恵。能力値は、どれが上がるかを選べない。item は、外す品の番号 */
export type Boon =
  | { readonly type: 'Attribute' }
  | { readonly type: 'Youth' }
  | { readonly type: 'Unbind'; readonly item: number }

const raisable = ({ attributes }: Member, { races }: Tables) =>
  ATTRIBUTES.filter((attribute) => attributes[attribute] < races.creation.attributeMax)

/** その恩恵が効かない理由。死亡しているかは調べない */
export function boonProblem(
  member: Member,
  boon: Boon | undefined,
  { youth }: Effect<'Boon'>,
  tables: Tables,
): 'NoBoon' | 'AttributesAtMax' | 'TooYoung' | 'NotStuck' | null {
  switch (boon?.type) {
    case undefined:
      return 'NoBoon'
    case 'Attribute':
      return raisable(member, tables).length > 0 ? null : 'AttributesAtMax'
    case 'Youth':
      return member.age >= youth.minYears * tables.races.aging.weeksPerYear ? null : 'TooYoung'
    case 'Unbind':
      return unbindProblem(member, boon.item)
  }
}

/** 恩恵を与える。呼ぶ側が、効くことを確かめておく */
export function bestow(
  game: Game,
  member: Member,
  boon: Boon,
  { youth }: Effect<'Boon'>,
  { dice, tables }: Context,
): Accepted {
  const { id: character, attributes } = member
  switch (boon.type) {
    case 'Attribute': {
      const attribute = dice.pick({ kind: 'AttributeBlessed', character }, raisable(member, tables))
      const raised = { ...attributes, [attribute]: attributes[attribute] + 1 }
      return accept(withCharacters(game, { ...member, attributes: raised }), [
        { type: 'AttributeChanged', character, attribute, change: 1 },
      ])
    }
    case 'Youth': {
      const years = rollDice(dice, { kind: 'YearsShed', character }, youth.years)
      const age = member.age - years * tables.races.aging.weeksPerYear
      return accept(withCharacters(game, { ...member, age }), [{ type: 'GrewYounger', character, years }])
    }
    case 'Unbind':
      return unbind(game, member, boon.item, tables)
  }
}

/** その品を、呪いから外せない理由 */
export const unbindProblem = ({ inventory }: Member, item: number | undefined): 'NotStuck' | null =>
  inventory.some((e) => e.item.id === item && isStuck(e)) ? null : 'NotStuck'

/** 呪いで外せない装備を外す。元から呪われた品は、呪われたまま残る。属性が合わずに呪われた品は、外せば元に戻る。呪いを解く巻物（REQ-263）でも使う */
export function unbind(game: Game, member: Member, item: number, tables: Tables): Accepted {
  const inventory = member.inventory.map((e) =>
    e.item.id === item
      ? {
          item: { ...e.item, curseKnown: definitionOf(e.item.definitionId, tables).cursed },
          equipped: false,
        }
      : e,
  )
  return accept(withCharacters(game, { ...member, inventory }), [
    { type: 'Unbound', character: member.id, item },
  ])
}
