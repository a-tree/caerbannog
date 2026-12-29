import { definitionOf } from '../domain/equipment.ts'
import type { Game } from '../domain/game.ts'
import { itemProblem, spellIn } from '../domain/itemUse.ts'
import type { Tables } from '../domain/tables.ts'
import type { Command, Reason } from '../domain/turn.ts'
import { itemLabel, listKey, rangeLabel } from './labels.ts'
import type { MenuItem } from './menu.ts'
import { disabledBy } from './messages.ts'

// 「仲間を見る」のアイテムの選択肢。行動を先に、品を後に選ぶ（docs/design/ui.md）

type Member = Game['roster'][number]
export type ItemAction = 'equip' | 'unequip' | 'use' | 'give' | 'discard'

/** 行動と、品を選ぶ画面の見出しと、できる品が1つもないときの理由 */
const ACTIONS: Record<ItemAction, { key: string; label: string; question: string; nothing: string }> = {
  equip: {
    ...{ key: 'e', label: '装備する' },
    ...{ question: '何を装備しますか？', nothing: '今装備できる品がありません' },
  },
  unequip: {
    ...{ key: 'r', label: 'はずす' },
    ...{ question: '何をはずしますか？', nothing: '今はずせる品がありません' },
  },
  use: {
    ...{ key: 'u', label: '使う' },
    ...{ question: '何を使いますか？', nothing: 'ここで使える品がありません' },
  },
  give: {
    ...{ key: 'g', label: '仲間に渡す' },
    ...{ question: '何を渡しますか？', nothing: '今渡せる品がありません' },
  },
  discard: {
    ...{ key: 'd', label: '捨てる' },
    ...{ question: '何を捨てますか？', nothing: '今捨てられる品がありません' },
  },
}
const ACTION_IDS = ['equip', 'unequip', 'use', 'give', 'discard'] as const satisfies readonly ItemAction[]
export const questionOf = (action: ItemAction): string => ACTIONS[action].question

export interface ItemContext {
  readonly game: Game
  readonly tables: Tables
  /** 操作できない理由。できるなら null */
  readonly check: (command: Command) => Reason | null
}

/** その品に、その行動ができない理由 */
function problemOf(
  { game, tables, check }: ItemContext,
  member: Member,
  action: ItemAction,
  { id: item, definitionId }: Member['inventory'][number]['item'],
): string | undefined {
  const character = member.id
  if (action === 'equip') return disabledBy(check({ type: 'EquipItem', character, item }))
  if (action === 'unequip') return disabledBy(check({ type: 'UnequipItem', character, item }))
  if (action === 'discard')
    return disabledBy(check({ type: 'DiscardItem', character, item, confirmed: true }))
  if (action === 'give') {
    const others = game.party.members.filter((id) => id !== character)
    const reasons = others.map((to) => check({ type: 'GiveItem', from: character, to, item }))
    if (reasons.length === 0) return '渡せる仲間がいません'
    return reasons.includes(null) ? undefined : disabledBy(reasons[0] ?? null)
  }
  const inCamp = game.mode === 'Camp'
  if (definitionOf(definitionId, tables).kind === 'Marker')
    return disabledBy(inCamp ? check({ type: 'PlaceMarker', character, item }) : 'ItemNotUsableHere')
  if (member.status !== 'Ok') return disabledBy('NotOk')
  return disabledBy(itemProblem(member, item, inCamp ? 'Camp' : 'Town', { tables }))
}

/** 品の後に付ける説明。装備する品なら射程、使う品なら効果 */
function noteOf(
  member: Member,
  action: ItemAction,
  { id, definitionId }: Member['inventory'][number]['item'],
  tables: Tables,
): string | undefined {
  const definition = definitionOf(definitionId, tables)
  if (action === 'equip') return rangeLabel(definition, tables)
  if (action !== 'use') return undefined
  if (definition.kind === 'Marker') return 'キャンプで、今いるマスに置く'
  return spellIn(member, id, tables)?.summary
}

/** その行動をする品の選択肢。できない品も、理由を付けて並べる。id はアイテムの番号 */
export const pickItems = (context: ItemContext, member: Member, action: ItemAction): MenuItem[] =>
  member.inventory.map((entry, index) => {
    const note = noteOf(member, action, entry.item, context.tables)
    return {
      ...{ id: String(entry.item.id), key: listKey(index) },
      label: `${itemLabel(entry, context.tables)}${note === undefined ? '' : `（${note}）`}`,
      disabled: problemOf(context, member, action, entry.item),
    }
  })

/** その行動の相手にならない品の理由。これだけなら、行動ごとの文で示す */
const UNRELATED = new Set(
  (
    [
      ...(['Equipped', 'AlreadyEquipped', 'NotEquipped'] as const),
      ...(['NotEquippable', 'NotUsable', 'ItemNotUsableHere'] as const),
    ] satisfies Reason[]
  ).map((reason) => disabledBy(reason)),
)
/** できる品が1つもない理由。1つでもできるなら undefined */
function actionProblem(context: ItemContext, member: Member, action: ItemAction): string | undefined {
  if (member.inventory.length === 0) return '持ち物はありません'
  const reasons = new Set(pickItems(context, member, action).map(({ disabled }) => disabled))
  if (reasons.has(undefined)) return undefined
  if (member.status !== 'Ok' && (action === 'equip' || action === 'use')) return disabledBy('NotOk')
  const related = [...reasons].filter((reason) => !UNRELATED.has(reason))
  // 仲間の持ち物が一杯、呪われているなど、どれも同じ理由なら、それを示す
  return related.length === 1 ? related[0] : ACTIONS[action].nothing
}

/** 「アイテム」の行動の選択肢。できる品がなければ選べない */
export const actionItems = (context: ItemContext, member: Member): MenuItem<ItemAction>[] =>
  ACTION_IDS.map((id) => {
    const { key, label } = ACTIONS[id]
    return { id, key, label, disabled: actionProblem(context, member, id) }
  })

/** お金を集められない理由。ほかの者が誰も持っていなければ、集めても変わらない（REQ-182） */
export const gatherProblem = ({ party, roster }: Game, holder: number): string | undefined =>
  roster.some(({ id, gold }) => id !== holder && gold > 0 && party.members.includes(id))
    ? undefined
    : 'ほかの仲間は、お金を持っていません'
