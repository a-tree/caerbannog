import { useContext, useState } from 'react'
import { definitionOf, fitsClass, itemName } from '../domain/equipment.ts'
import { goodsOf, sellPrice, uncursePrice } from '../domain/shop.ts'
import type { Command } from '../domain/turn.ts'
import type { Items } from '../generated/t05-items.ts'
import { Gold, GOLD_ITEMS } from './Gold.tsx'
import { itemLabel, KINDS, listKey, partyItems, rangeLabel } from './labels.ts'
import { CONFIRM_ITEMS, Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { disabledBy, messageOf } from './messages.ts'
import type { TownProps } from './Town.tsx'
import { TrailContext } from './trail.ts'

type Kind = Items['items'][number]['kind']
const KIND_LIST = Object.keys(KINDS) as Kind[]

/** 商店の中で開いている画面。customer は、取引する者 */
type Place =
  | { readonly at: 'Entrance' }
  | { readonly at: 'Who' }
  | { readonly at: 'Gold'; readonly action: 'GatherGold' | 'ShareGold' }
  | { readonly at: 'Counter' | 'Kinds' | 'Sell' | 'Uncurse'; readonly customer: number }
  | { readonly at: 'ConfirmSell'; readonly customer: number; readonly item: number }
  | { readonly at: 'Goods'; readonly customer: number; readonly kind: Kind }
  | {
      readonly at: 'Quantity' | 'ConfirmClass'
      readonly customer: number
      readonly kind: Kind
      readonly goods: string
      readonly quantity: number
    }

/** 商店（REQ-11, 12, 180） */
export function Shop(props: TownProps & { readonly onClose: () => void }) {
  const { game, session, tables, onMessage, onClose } = props
  const [place, setPlace] = useState<Place>({ at: 'Entrance' })
  const trail = useContext(TrailContext)
  const go = (next: Place) => {
    onMessage('')
    setPlace(next)
  }
  /** 操作して、できたら次の画面へ移る */
  const perform = (command: Command, done: string, next: Place) => {
    const result = session.dispatch(command)
    if (result.type === 'Accepted') {
      // 売るか解呪した後は先頭に置く。Enter の連打で「売る」を開き直し、次の品まで失うのを防ぐ
      if (next.at === 'Counter') trail.point('shop/Counter', 0)
      setPlace(next)
    }
    onMessage(result.type === 'Accepted' ? done : messageOf(result))
  }
  const check = (command: Command) => disabledBy(session.check(command))
  const menu = <Id extends string>(
    title: string,
    items: readonly MenuItem<Id>[],
    onChoose: (id: Id) => void,
    back: () => void,
    onAdjust?: (id: Id, delta: 1 | -1) => void,
  ) => (
    <Menu
      key={place.at}
      name={`shop/${place.at}`}
      {...{ title, items, onChoose, onAdjust, onMessage }}
      onBack={back}
    />
  )

  if (place.at === 'Entrance') {
    const { members } = game.party
    const disabled = members.length === 0 ? 'パーティに誰もいません' : undefined
    const items = [{ id: 'Who' as const, key: 't', label: '取引する' }, ...GOLD_ITEMS]
    return menu(
      '商店',
      items.map((item) => ({ ...item, disabled })),
      (id) => {
        go(id === 'Who' ? { at: 'Who' } : { at: 'Gold', action: id })
      },
      onClose,
    )
  }
  if (place.at === 'Gold') {
    return (
      <Gold
        {...{ game, session, tables, onMessage }}
        action={place.action}
        onClose={() => {
          setPlace({ at: 'Entrance' })
        }}
      />
    )
  }
  if (place.at === 'Who') {
    const cannotTrade = (id: number) =>
      // 行動可能かどうかは、品より先に調べられる
      session.check({ type: 'SellItem', character: id, item: 0 }) === 'NotOk'
        ? disabledBy('NotOk')
        : undefined
    return menu(
      '誰が取引しますか？',
      partyItems(game, tables, game.party.members, cannotTrade),
      (id) => {
        go({ at: 'Counter', customer: Number(id) })
      },
      () => {
        go({ at: 'Entrance' })
      },
    )
  }

  const { customer } = place
  const person = game.roster.find((c) => c.id === customer)
  if (!person) throw new Error(`取引する ${customer} がいない`)
  const counter = { at: 'Counter', customer } as const
  const title = (text: string) => `${person.name}（${person.gold} G）: ${text}`
  const backToCounter = () => {
    go(counter)
  }
  const goods = goodsOf(game, tables).map((row) => ({ ...row, ...definitionOf(row.definitionId, tables) }))
  const buy = (definitionId: string, quantity: number): Command => ({
    ...{ type: 'BuyItem', character: customer },
    ...{ definitionId, quantity },
  })
  const usable = (definitionId: string) => fitsClass(definitionOf(definitionId, tables), person)

  /** 買い切ったら、一覧が詰まるので種別の選択に戻る */
  const afterBuying = (id: string, quantity: number, list: Place): Place =>
    goods.some((row) => row.id === id && row.quantity === quantity) ? { at: 'Kinds', customer } : list

  switch (place.at) {
    case 'Counter': {
      const disabled = person.inventory.length === 0 ? '何も持っていません' : undefined
      return menu(
        title('何をしますか？'),
        [
          { id: 'Kinds', key: 'b', label: '買う' },
          { id: 'Sell', key: 's', label: '売る', disabled },
          { id: 'Uncurse', key: 'u', label: '呪いを解く（品は消えます）', disabled },
        ],
        (id) => {
          go({ at: id, customer })
        },
        () => {
          go({ at: 'Who' })
        },
      )
    }
    case 'Kinds':
      return menu(
        title('何を買いますか？'),
        KIND_LIST.map((kind, index) => ({
          id: kind,
          key: String(index + 1),
          label: KINDS[kind],
          disabled: goods.some((row) => row.kind === kind) ? undefined : '売り切れです',
        })),
        (kind) => {
          go({ at: 'Goods', customer, kind })
        },
        backToCounter,
      )
    case 'Goods': {
      const { kind } = place
      return menu(
        title(`どの${KINDS[kind]}を買いますか？`),
        goods
          .filter((row) => row.kind === kind)
          .map(({ id, name, price, quantity }, index) => ({
            id,
            key: listKey(index),
            label: [
              ...[name, `${price} G`],
              rangeLabel(definitionOf(id, tables), tables) ?? [],
              ...(quantity === null ? [] : [`残り ${quantity}`]),
              ...(usable(id) ? [] : ['（クラスが合わない）']),
            ]
              .flat()
              .join('  '),
            disabled: check(buy(id, 1)),
          })),
        (id) => {
          const { maxStack } = definitionOf(id, tables)
          const chosen = { customer, kind, goods: id, quantity: 1 }
          if (maxStack > 1) go({ at: 'Quantity', ...chosen })
          else if (!usable(id)) go({ at: 'ConfirmClass', ...chosen })
          else perform(buy(id, 1), `${definitionOf(id, tables).name}を買いました`, afterBuying(id, 1, place))
        },
        () => {
          go({ at: 'Kinds', customer })
        },
      )
    }
    case 'Quantity':
    case 'ConfirmClass': {
      const { kind, goods: id, quantity } = place
      const { name, price, maxStack } = definitionOf(id, tables)
      const list = { at: 'Goods', customer, kind } as const
      const back = () => {
        go(list)
      }
      const purchase = () => {
        perform(buy(id, quantity), `${name}を買いました`, afterBuying(id, quantity, list))
      }
      if (place.at === 'ConfirmClass') {
        return menu(
          title(`${name}は、クラスが合わないので使えません。買いますか？`),
          CONFIRM_ITEMS,
          (answer) => {
            if (answer === 'yes') purchase()
            else back()
          },
          back,
        )
      }
      return menu(
        title(`${name}をいくつ買いますか？（左右キーか h l で増減）`),
        [
          {
            id: 'buy',
            key: 'b',
            label: `${quantity} 個  ${price * quantity} G`,
            disabled: check(buy(id, quantity)),
          },
          { id: 'more', key: '+', label: '増やす' },
          { id: 'less', key: '-', label: '減らす' },
          { id: 'most', key: 'm', label: `${maxStack} 個にする` },
        ],
        (chosen) => {
          if (chosen === 'more') adjust(1)
          else if (chosen === 'less') adjust(-1)
          else if (chosen === 'most') adjust(maxStack)
          else if (usable(id)) purchase()
          else go({ ...place, at: 'ConfirmClass' })
        },
        back,
        (_id, delta) => {
          adjust(delta)
        },
      )
      function adjust(delta: number) {
        go({
          ...list,
          at: 'Quantity',
          goods: id,
          quantity: Math.min(maxStack, Math.max(1, quantity + delta)),
        })
      }
    }
    case 'ConfirmSell': {
      const { item } = place
      const entry = person.inventory.find((e) => e.item.id === item)
      if (!entry) throw new Error(`${customer} が ${item} を持っていない`)
      const name = itemName(entry.item, tables)
      const back = () => {
        go({ at: 'Sell', customer })
      }
      return menu(
        title(`${name}は装備中です。売りますか？`),
        CONFIRM_ITEMS,
        (answer) => {
          if (answer === 'no') back()
          else perform({ type: 'SellItem', character: customer, item }, `${name}を売りました`, counter)
        },
        back,
      )
    }
    case 'Sell':
    case 'Uncurse': {
      const selling = place.at === 'Sell'
      const trade = (item: number): Command => ({
        type: selling ? 'SellItem' : 'UncurseItem',
        character: customer,
        item,
      })
      return menu(
        title(selling ? 'どれを売りますか？' : 'どの呪いを解きますか？'),
        person.inventory.map((entry, index) => ({
          id: String(entry.item.id),
          key: listKey(index),
          label: `${itemLabel(entry, tables)}  ${(selling ? sellPrice : uncursePrice)(entry, tables)} G`,
          disabled: check(trade(entry.item.id)),
        })),
        (id) => {
          const entry = person.inventory.find((e) => String(e.item.id) === id)
          if (!entry) return
          const name = itemName(entry.item, tables)
          if (selling && entry.equipped) go({ at: 'ConfirmSell', customer, item: entry.item.id })
          // 一覧が詰まって、2度押しで次の品まで売らないように、店のメニューに戻る
          else
            perform(
              trade(entry.item.id),
              selling ? `${name}を売りました` : `${name}は消え去りました`,
              counter,
            )
        },
        backToCounter,
      )
    }
  }
}
