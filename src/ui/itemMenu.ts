import { itemName } from '../domain/equipment.ts'
import type { Game } from '../domain/game.ts'
import { itemProblem, spellIn, type UsePlace } from '../domain/itemUse.ts'
import type { Tables } from '../domain/tables.ts'
import { peopleOf } from './labels.ts'
import { BACK, type MenuItem } from './menu.ts'
import { disabledBy } from './messages.ts'

// 使う品の選択肢。戦闘と移動画面で使う（docs/design/ui.md）

type Member = Game['roster'][number]

/** 移動画面で、使う品を選ぶ途中 */
export type ItemStep = { readonly at: 'Who' } | { readonly at: 'Item'; readonly user: number }

/** 選んだ品。item はアイテムの番号。壊れると、番号はそのままで種類が変わるので、選んだときの種類も覚える */
export interface ItemChoice {
  readonly user: number
  readonly item: number
  readonly definitionId: string
}

/** 呪文と同じく、前のカーソルの位置を別の者のメニューに持ち込まないように、名前を分ける */
export const itemMenuName = (step: ItemStep): string =>
  step.at === 'Who' ? 'items/Who' : `items/Item/${step.user}`

/** その場面で使える呪文の品の選択肢。使う品でないものと、その場面では使えないものは出さない。id はアイテムの番号 */
export const usableItems = (member: Member, place: UsePlace, tables: Tables): MenuItem[] =>
  member.inventory
    .flatMap(({ item }) => {
      const problem = itemProblem(member, item.id, place, { tables })
      const row = spellIn(member, item.id, tables)
      if (!row || problem === 'NotUsable' || problem === 'ItemNotUsableHere') return []
      return [{ item, summary: row.summary, disabled: disabledBy(problem) }]
    })
    .map(({ item, summary, disabled }, i) => ({
      ...{ id: String(item.id), key: String(i + 1), label: `${itemName(item, tables)}: ${summary}` },
      disabled,
    }))

/** 品を使う者の選択肢 */
export const userItems = (game: Game, place: UsePlace, tables: Tables): MenuItem[] =>
  peopleOf(game, tables, game.party.members, (id) => {
    const member = game.roster.find((c) => c.id === id)
    if (!member) return undefined
    if (member.status !== 'Ok') return disabledBy('NotOk')
    return usableItems(member, place, tables).length === 0 ? 'ここで使える品を持っていません' : undefined
  })

const firstEnabled = (items: readonly MenuItem[]) => items.find(({ disabled }) => disabled === undefined)?.id

/** 使う者の一覧で、初めに合わせる者。前の者が、もう使えなければ、選べる先頭の者 */
export function initialUser(items: readonly MenuItem[], last: ItemChoice | null): string | undefined {
  const before = items.find(({ id, disabled }) => id === String(last?.user) && disabled === undefined)
  return before?.id ?? firstEnabled(items)
}

/** 品の一覧で、初めに合わせる品。前の品が壊れたら同じ種類の品、それもなければ「戻る」。Enter の連打で、別の品を失わないため */
export function initialItem(
  member: Member,
  items: readonly MenuItem[],
  last: ItemChoice | null,
): string | undefined {
  if (last?.user !== member.id) return firstEnabled(items)
  const same = member.inventory
    .filter(({ item }) => item.definitionId === last.definitionId)
    .map(({ item }) => String(item.id))
  const kept = items.filter(({ id, disabled }) => same.includes(id) && disabled === undefined)
  return (kept.find(({ id }) => id === String(last.item)) ?? kept[0])?.id ?? BACK
}
