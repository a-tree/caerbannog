import { useState } from 'react'
import type { Session } from '../application/session.ts'
import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import type { Command } from '../domain/turn.ts'
import type { CharacterClass } from '../generated/save-data.ts'
import { classChangeLines } from './classChange.ts'
import { AllocateBonus, startCreation, StartCreation } from './Creation.tsx'
import { Gold, GOLD_ITEMS } from './Gold.tsx'
import { Guild } from './Guild.tsx'
import { stageNews } from './guildText.ts'
import { InnRoom } from './InnRoom.tsx'
import { classNameOf, partyItems, peopleOf } from './labels.ts'
import { Members } from './Members.tsx'
import { CONFIRM_ITEMS, Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { disabledBy, messageOf } from './messages.ts'
import { newsOf } from './news.ts'
import { PartyStatus } from './PartyStatus.tsx'
import { Reorder, reorderItem } from './Reorder.tsx'
import { RosterViewer } from './RosterViewer.tsx'
import { Shop } from './Shop.tsx'
import { Temple } from './Temple.tsx'

export interface TownProps {
  readonly game: Game
  readonly session: Session
  readonly tables: Tables
  readonly onMessage: (text: string) => void
}

interface Props extends TownProps {
  readonly onLog: (log: readonly string[]) => void
  /** ダンジョンに入った。着いたマスのメニュー（REQ-176）を出せるようにする */
  readonly onLand: () => void
  readonly onSystem: () => void
}

/** 街の中で開いている画面。target は、選んだキャラクター */
type Place =
  | {
      readonly at:
        | 'Town'
        | 'Tavern'
        | 'Members'
        | 'Reorder'
        | 'View'
        | 'Shop'
        | 'Temple'
        | 'Inn'
        | 'Guild'
        | 'Rest'
        | 'Add'
        | 'Remove'
        | 'Outskirts'
        | 'Training'
        | 'Create'
        | 'PickForChange'
        | 'PickForDelete'
    }
  | { readonly at: 'Gold'; readonly action: 'GatherGold' | 'ShareGold'; readonly from: 'Tavern' | 'Inn' }
  | { readonly at: 'ChangeClass' | 'ConfirmDelete'; readonly target: number }
  | { readonly at: 'ConfirmChange'; readonly target: number; readonly to: CharacterClass }

export function Town(props: Props) {
  const { game, session, tables, onMessage, onSystem, onLog, onLand } = props
  const [place, setPlace] = useState<Place>({ at: 'Town' })
  const go = (next: Place) => {
    onMessage('')
    setPlace(next)
  }
  /** 操作して、できたら次の画面へ移る */
  const perform = (command: Command, done: string, next: Place) => {
    const result = session.dispatch(command)
    if (result.type === 'Accepted') setPlace(next)
    onMessage(result.type === 'Accepted' ? done : messageOf(result))
  }
  /** 一覧がなければ作り、信頼の段階が進むなら、ここで1回だけ進める（REQ-285, 295） */
  const openGuild = () => {
    perform({ type: 'OpenGuild' }, '', { at: 'Guild' })
    const { game: after } = session.getState()
    const [news] = after ? stageNews(game.guildTrust, after.guildTrust) : []
    if (news !== undefined) onMessage(news)
  }
  /** 入口がふさがっていると、階段・エレベーター・宝箱のマスに着くことがある（REQ-158, 167） */
  const enter = () => {
    const result = session.dispatch({ type: 'EnterDungeon' })
    onMessage(messageOf(result))
    const { game: after, events } = session.getState()
    if (result.type === 'Rejected' || !after) return
    onLog(newsOf(events, after, tables))
    onLand()
  }
  const nameOf = (id: number) => game.roster.find((c) => c.id === id)?.name ?? ''
  const check = (command: Command) => disabledBy(session.check(command))
  const classes = tables.classRequirements.classes
  const changeClass = (character: number, to: CharacterClass): Command => ({
    type: 'ChangeClass',
    character,
    class: to,
  })
  /** どのクラスにも転職できない理由 */
  const cannotChange = (id: number): string | undefined => {
    const reasons = classes.map((row) => session.check(changeClass(id, row.id)))
    if (reasons.includes(null)) return undefined
    return reasons.includes('NotOk') ? disabledBy('NotOk') : '転職できるクラスがありません'
  }
  const people = (ids: readonly number[], reasonOf?: (id: number) => string | undefined) =>
    peopleOf(game, tables, ids, reasonOf)
  const everyone = game.roster.map((c) => c.id)
  const { members } = game.party
  const goldItems = GOLD_ITEMS.map((item) => ({ ...item, disabled: emptyReason(members, 'パーティ') }))

  if (game.phase.kind === 'BonusAllocation') {
    return <AllocateBonus creation={game.phase} session={session} tables={tables} onMessage={onMessage} />
  }
  const menu = <Id extends string>(
    title: string,
    items: readonly MenuItem<Id>[],
    onChoose: (id: Id) => void,
    back?: Place,
    initial?: Id,
  ) => (
    <Menu
      key={place.at}
      name={`town/${place.at}`}
      title={title}
      initial={initial}
      items={items}
      onChoose={onChoose}
      onBack={
        back &&
        (() => {
          go(back)
        })
      }
      onMessage={onMessage}
    />
  )

  const screen = () => {
    switch (place.at) {
      case 'Town':
        return menu('街', TOWN_ITEMS, (id) => {
          if (id === 'system') onSystem()
          else if (id === 'guild') openGuild()
          else go({ at: PLACES[id] })
        })
      case 'Tavern':
        return menu(
          '酒場',
          [
            {
              ...{
                id: 'Members' as const,
                key: 'm',
                label: '仲間を見る（アイテム・呪文・お金・名前）',
              },
              disabled: emptyReason(members, 'パーティ'),
            },
            reorderItem(members),
            ...goldItems,
            { id: 'Add' as const, key: 'a', label: '仲間を加える', disabled: emptyReason(everyone, '名簿') },
            {
              id: 'Remove' as const,
              key: 'r',
              label: '仲間を外す',
              disabled: emptyReason(members, 'パーティ'),
            },
          ],
          (id) => {
            if (id === 'GatherGold' || id === 'ShareGold') go({ at: 'Gold', action: id, from: 'Tavern' })
            else go({ at: id })
          },
          { at: 'Town' },
          // 始めたばかりで誰もいなければ、「仲間を加える」に合わせる
          members.length === 0 ? 'Add' : undefined,
        )
      case 'Inn':
        return menu(
          '宿屋',
          [
            { id: 'Rest' as const, key: 'r', label: '泊まる', disabled: emptyReason(members, 'パーティ') },
            ...goldItems,
          ],
          (id) => {
            go(id === 'Rest' ? { at: 'Rest' } : { at: 'Gold', action: id, from: 'Inn' })
          },
          { at: 'Town' },
        )
      case 'Gold':
        return (
          <Gold
            {...{ game, session, tables, onMessage }}
            action={place.action}
            onClose={() => {
              setPlace({ at: place.from })
            }}
          />
        )
      case 'Members':
      case 'Reorder':
      case 'View':
      case 'Shop':
      case 'Temple':
      case 'Guild':
      case 'Rest': {
        const [Screen, back] = SCREENS[place.at]
        return (
          <Screen
            {...{ game, session, tables, onMessage }}
            onClose={() => {
              go({ at: back })
            }}
          />
        )
      }
      case 'Add': {
        const add = (id: number): Command => ({ type: 'AddToParty', character: id })
        return menu(
          '誰を加えますか？',
          people(everyone, (id) => check(add(id))),
          (id) => {
            perform(add(Number(id)), `${nameOf(Number(id))}が加わりました`, place)
          },
          { at: 'Tavern' },
        )
      }
      case 'Remove':
        return menu(
          '誰を外しますか？',
          partyItems(game, tables, members),
          (id) => {
            perform(
              { type: 'RemoveFromParty', character: Number(id) },
              `${nameOf(Number(id))}を外しました`,
              members.length === 1 ? { at: 'Tavern' } : place,
            )
          },
          { at: 'Tavern' },
        )
      case 'Outskirts':
        return menu(
          '町外れ',
          [
            {
              ...{ id: 'dungeon' as const, key: 'd', label: 'ダンジョン入口' },
              disabled: check({ type: 'EnterDungeon' }),
            },
            { id: 'training' as const, key: 't', label: '訓練所' },
          ],
          (id) => {
            if (id === 'training') go({ at: 'Training' })
            else enter()
          },
          { at: 'Town' },
        )
      case 'Training': {
        const disabled = emptyReason(everyone, '名簿')
        // 名簿の空きは、名前より先に調べられる
        const full = session.check(startCreation('')) === 'RosterFull'
        return menu(
          '訓練所',
          [
            {
              id: 'Create',
              key: 'c',
              label: 'キャラクターを作る',
              disabled: full ? disabledBy('RosterFull') : undefined,
            },
            { id: 'View', key: 'v', label: 'キャラクターを見る（名前の変更）', disabled },
            { id: 'PickForChange', key: 'r', label: '転職する', disabled },
            { id: 'PickForDelete', key: 'd', label: '削除する', disabled },
          ],
          (id) => {
            go({ at: id })
          },
          { at: 'Outskirts' },
        )
      }
      case 'Create':
        return (
          <StartCreation
            session={session}
            tables={tables}
            onMessage={onMessage}
            onClose={() => {
              setPlace({ at: 'Training' })
            }}
          />
        )
      case 'PickForChange':
        return menu(
          '誰が転職しますか？',
          people(everyone, cannotChange),
          (id) => {
            go({ at: 'ChangeClass', target: Number(id) })
          },
          { at: 'Training' },
        )
      case 'ChangeClass': {
        const { target } = place
        return menu(
          `${nameOf(target)}: どのクラスに転職しますか？`,
          classes.map(({ id, name }, index) => ({
            id,
            key: String(index + 1),
            label: name,
            disabled: check(changeClass(target, id)),
          })),
          (id) => {
            go({ at: 'ConfirmChange', target, to: id })
          },
          { at: 'PickForChange' },
        )
      }
      case 'ConfirmChange': {
        const { target, to } = place
        const person = game.roster.find((c) => c.id === target)
        if (!person) throw new Error(`転職する ${target} がいない`)
        const back: Place = { at: 'ChangeClass', target }
        return (
          <>
            {menu(
              `${person.name}: ${classNameOf(person.class, tables)}から${classNameOf(to, tables)}に転職します。元に戻せません。よろしいですか？`,
              CONFIRM_ITEMS,
              (id) => {
                if (id === 'no') go(back)
                else perform(changeClass(target, to), `${person.name}は転職しました`, { at: 'Training' })
              },
              back,
            )}
            {classChangeLines(person, tables).map((line) => (
              <p key={line}>{line}</p>
            ))}
          </>
        )
      }
      case 'PickForDelete':
        return menu(
          '誰を削除しますか？',
          people(everyone, (id) => check({ type: 'DeleteCharacter', character: id, confirmed: true })),
          (id) => {
            go({ at: 'ConfirmDelete', target: Number(id) })
          },
          { at: 'Training' },
        )
      case 'ConfirmDelete': {
        const { target } = place
        return menu(
          `${nameOf(target)}を持ち物ごと削除します。元に戻せません。よろしいですか？`,
          CONFIRM_ITEMS,
          (id) => {
            if (id === 'no') go({ at: 'PickForDelete' })
            else
              perform(
                { type: 'DeleteCharacter', character: target, confirmed: true },
                `${nameOf(target)}を削除しました`,
                { at: 'Training' },
              )
          },
          { at: 'PickForDelete' },
        )
      }
    }
  }
  return (
    <div className="with-party">
      <PartyStatus {...{ game, session, tables }} />
      {screen()}
    </div>
  )
}

const emptyReason = (ids: readonly number[], where: string) =>
  ids.length === 0 ? `${where}に誰もいません` : undefined

/** 別のファイルの画面と、閉じたときに戻る先 */
const SCREENS = {
  Members: [Members, 'Tavern'],
  Reorder: [Reorder, 'Tavern'],
  View: [RosterViewer, 'Training'],
  Shop: [Shop, 'Town'],
  Temple: [Temple, 'Town'],
  Guild: [Guild, 'Town'],
  Rest: [InnRoom, 'Inn'],
} as const
const PLACES = {
  shop: 'Shop',
  temple: 'Temple',
  inn: 'Inn',
  tavern: 'Tavern',
  outskirts: 'Outskirts',
} as const
const TOWN_ITEMS: MenuItem<'shop' | 'temple' | 'inn' | 'tavern' | 'outskirts' | 'guild' | 'system'>[] = [
  { id: 'guild', key: 'g', label: '冒険者ギルド' },
  { id: 'shop', key: 'b', label: '商店' },
  { id: 'temple', key: 'p', label: '寺院' },
  { id: 'inn', key: 'i', label: '宿屋' },
  { id: 'tavern', key: 't', label: '酒場' },
  { id: 'outskirts', key: 'e', label: '町外れ' },
  { id: 'system', key: 's', label: 'システム' },
]
