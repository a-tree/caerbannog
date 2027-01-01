import type { ShopStock } from '../generated/save-data.ts'
import { addItem, definitionOf, isStuck, memberOf, withCharacters } from './equipment.ts'
import type { DeepReadonly, Game } from './game.ts'
import { accept, reject, type Accepted, type Context, type Rejected } from './result.ts'
import type { Tables } from './tables.ts'

/** 商店の取引と、お金を集める・分ける。規則は docs/design/town-rules.md の「商店」 */
export type ShopCommand =
  | {
      readonly type: 'BuyItem'
      readonly character: number
      readonly definitionId: string
      readonly quantity: number
    }
  | {
      readonly type: 'SellItem' | 'UncurseItem'
      readonly character: number
      /** アイテムの番号 */
      readonly item: number
    }
  | { readonly type: 'GatherGold'; readonly character: number }
  | { readonly type: 'ShareGold'; readonly character: number }

type Member = Game['roster'][number]
type Entry = Member['inventory'][number]
type Stock = DeepReadonly<ShopStock[]>

/** 新しいゲームの在庫（T-05） */
export const initialStock = ({ items }: Tables): Stock =>
  items.items
    .filter(({ stock }) => stock !== 0)
    .map(({ id, stock }) => ({ definitionId: id, quantity: stock }))

/** 表にあって在庫の行がない品を、最初の在庫で補う。品が増える前のセーブデータのため（売り切れの行は残るので、補わない） */
export function restock(game: Game, tables: Tables): Game {
  const known = new Set(game.shopStock.map((row) => row.definitionId))
  const missing = initialStock(tables).filter((row) => !known.has(row.definitionId))
  return missing.length === 0 ? game : { ...game, shopStock: [...game.shopStock, ...missing] }
}

/** 店に並んでいる品。呪われた品は、在庫があっても並ばない（REQ-120） */
export const goodsOf = ({ shopStock }: Game, tables: Tables): Stock =>
  shopStock.filter(
    ({ definitionId, quantity }) => quantity !== 0 && !definitionOf(definitionId, tables).cursed,
  )

const percentOf = ({ item }: Entry, percent: number, tables: Tables): number =>
  Math.floor((definitionOf(item.definitionId, tables).price * item.quantity * percent) / 100)
/** 売値。束は全部の分 */
export const sellPrice = (entry: Entry, tables: Tables): number =>
  percentOf(entry, tables.townServices.shop.sellPercent, tables)
/** 解呪の料金 */
export const uncursePrice = (entry: Entry, tables: Tables): number =>
  percentOf(entry, tables.townServices.shop.uncursePercent, tables)

/** 呼ぶ側が、その操作のできる場面の入力待ちであることを確かめておく */
export function executeShop(game: Game, command: ShopCommand, context: Context): Accepted | Rejected {
  const customer = memberOf(game, command.character)
  if (!customer) return reject('NotInParty')
  if (command.type === 'GatherGold' || command.type === 'ShareGold') {
    return accept(command.type === 'GatherGold' ? gatherGold(game, customer) : shareGold(game, customer))
  }

  if (customer.status !== 'Ok') return reject('NotOk')
  if (command.type === 'BuyItem') return buy(game, customer, command, context)

  const entry = customer.inventory.find((e) => e.item.id === command.item)
  if (!entry) return reject('NoItem')
  const { tables } = context
  const inventory = customer.inventory.filter((e) => e !== entry)
  if (command.type === 'SellItem') {
    if (isStuck(entry)) return reject('Stuck')
    const paid = withCharacters(game, {
      ...customer,
      inventory,
      gold: customer.gold + sellPrice(entry, tables),
    })
    const { definitionId, quantity } = entry.item
    return accept({ ...paid, shopStock: changeStock(game.shopStock, definitionId, quantity) })
  }
  if (!entry.item.curseKnown) return reject('CurseNotKnown')
  const price = uncursePrice(entry, tables)
  if (customer.gold < price) return reject('NoGold')
  return accept(withCharacters(game, { ...customer, inventory, gold: customer.gold - price }))
}

function buy(
  game: Game,
  customer: Member,
  { definitionId, quantity }: Extract<ShopCommand, { type: 'BuyItem' }>,
  context: Context,
): Accepted | Rejected {
  const { tables } = context
  const goods = goodsOf(game, tables).find((row) => row.definitionId === definitionId)
  if (!goods) return reject('NotSold')
  const { price, maxStack } = definitionOf(definitionId, tables)
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > maxStack) return reject('InvalidQuantity')
  if (goods.quantity !== null && goods.quantity < quantity) return reject('OutOfStock')
  // 理由の順は、検証モデルに揃える
  if (customer.gold < price * quantity) return reject('NoGold')
  const item = { id: game.nextId, definitionId, quantity, curseKnown: false }
  const inventory = addItem(customer.inventory, item, context)
  if (!inventory) return reject('NoRoom')
  const paid = withCharacters(game, { ...customer, inventory, gold: customer.gold - price * quantity })
  return accept({
    ...paid,
    nextId: game.nextId + 1,
    shopStock: changeStock(game.shopStock, definitionId, -quantity),
  })
}

/** 在庫を増減する。無限の品は変わらない */
function changeStock(stock: Stock, definitionId: string, change: number): Stock {
  if (!stock.some((row) => row.definitionId === definitionId)) {
    return [...stock, { definitionId, quantity: change }]
  }
  return stock.map((row) =>
    row.definitionId === definitionId && row.quantity !== null
      ? { ...row, quantity: row.quantity + change }
      : row,
  )
}

const partyOf = ({ party, roster }: Game) => roster.filter((c) => party.members.includes(c.id))

/** パーティ全員のお金を1人に集める（REQ-182） */
function gatherGold(game: Game, holder: Member): Game {
  const members = partyOf(game)
  const total = members.reduce((sum, c) => sum + c.gold, 0)
  return withCharacters(game, ...members.map((c) => ({ ...c, gold: c.id === holder.id ? total : 0 })))
}

/** 1人のお金を全員に等しく分ける。端数はその者に残る（REQ-183） */
const shareGold = (game: Game, holder: Member): Game =>
  shareAmongAll(withCharacters(game, { ...holder, gold: 0 }), holder.gold, holder.id)

/** お金を、戦闘不能の者も含むパーティの全員に等しく分ける。端数は restTo の者が受け取る */
export function shareAmongAll(game: Game, amount: number, restTo: number): Game {
  const members = partyOf(game)
  const share = Math.floor(amount / members.length)
  const rest = amount - share * members.length
  return withCharacters(
    game,
    ...members.map((c) => ({ ...c, gold: c.gold + share + (c.id === restTo ? rest : 0) })),
  )
}
