import { useState } from 'react'
import type { Session } from '../application/session.ts'
import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import type { Command } from '../domain/turn.ts'
import type { CharacterClass } from '../generated/save-data.ts'
import { AllocateBonus, startCreation, StartCreation } from './Creation.tsx'
import { listKey, summaryOf } from './labels.ts'
import { Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { disabledBy, messageOf } from './messages.ts'

export interface TownProps {
  readonly game: Game
  readonly session: Session
  readonly tables: Tables
  readonly onMessage: (text: string) => void
}

/** 街の中で開いている画面。target は、選んだキャラクター */
type Place =
  | {
      readonly at:
        | 'Town'
        | 'Tavern'
        | 'Add'
        | 'Remove'
        | 'Outskirts'
        | 'Training'
        | 'Create'
        | 'PickForChange'
        | 'PickForDelete'
    }
  | { readonly at: 'ChangeClass' | 'ConfirmDelete'; readonly target: number }

const NOT_YET = 'まだ作っていません'

export function Town({ game, session, tables, onMessage, onSystem }: TownProps & { onSystem: () => void }) {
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
  /** キャラクターの一覧。選べない者には、その理由を付ける */
  const people = (ids: readonly number[], reasonOf?: (id: number) => string | undefined): MenuItem[] =>
    ids.flatMap((id, index) => {
      const c = game.roster.find((candidate) => candidate.id === id)
      if (!c) return []
      return [{ id: String(id), key: listKey(index), label: summaryOf(c, tables), disabled: reasonOf?.(id) }]
    })
  const everyone = game.roster.map((c) => c.id)
  const { members } = game.party

  if (game.phase.kind === 'BonusAllocation') {
    return <AllocateBonus creation={game.phase} session={session} tables={tables} onMessage={onMessage} />
  }
  const menu = <Id extends string>(
    title: string,
    items: readonly MenuItem<Id>[],
    onChoose: (id: Id) => void,
    back?: Place,
  ) => (
    <Menu
      key={place.at}
      title={title}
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
          else go({ at: id === 'tavern' ? 'Tavern' : 'Outskirts' })
        })
      case 'Tavern':
        return menu(
          '酒場',
          [
            { id: 'Add', key: 'a', label: '仲間を加える', disabled: emptyReason(everyone, '名簿') },
            { id: 'Remove', key: 'r', label: '仲間を外す', disabled: emptyReason(members, 'パーティ') },
          ],
          (id) => {
            go({ at: id })
          },
          { at: 'Town' },
        )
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
          people(members),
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
          OUTSKIRTS_ITEMS,
          () => {
            go({ at: 'Training' })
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
            { id: 'PickForChange', key: 'h', label: '転職する', disabled },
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
            perform(changeClass(target, id), `${nameOf(target)}は転職しました`, { at: 'Training' })
          },
          { at: 'PickForChange' },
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
          CONFIRM_DELETE_ITEMS,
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
    <>
      {screen()}
      <section>
        <h2>パーティ</h2>
        {members.length === 0 ? (
          <p>誰もいません</p>
        ) : (
          <ol>
            {people(members).map(({ id, label }) => (
              <li key={id}>{label}</li>
            ))}
          </ol>
        )}
      </section>
    </>
  )
}

const emptyReason = (ids: readonly number[], where: string) =>
  ids.length === 0 ? `${where}に誰もいません` : undefined

const TOWN_ITEMS: MenuItem<'shop' | 'temple' | 'inn' | 'tavern' | 'outskirts' | 'system'>[] = [
  { id: 'shop', key: 'b', label: '商店', disabled: NOT_YET },
  { id: 'temple', key: 'p', label: '寺院', disabled: NOT_YET },
  { id: 'inn', key: 'i', label: '宿屋', disabled: NOT_YET },
  { id: 'tavern', key: 't', label: '酒場' },
  { id: 'outskirts', key: 'e', label: '町外れ' },
  { id: 'system', key: 's', label: 'システム' },
]
const OUTSKIRTS_ITEMS: MenuItem[] = [
  { id: 'training', key: 't', label: '訓練所' },
  { id: 'dungeon', key: 'd', label: 'ダンジョン入口', disabled: NOT_YET },
]
// 押し間違いで失わないように、「いいえ」を最初に選んでおく
const CONFIRM_DELETE_ITEMS: MenuItem<'no' | 'yes'>[] = [
  { id: 'no', key: 'n', label: 'いいえ' },
  { id: 'yes', key: 'y', label: 'はい' },
]
