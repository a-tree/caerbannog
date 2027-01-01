import { useState } from 'react'
import { stayResult, suggestedWeeks, weeksToHeal, type RoomId } from '../domain/inn.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import type { Command } from '../domain/turn.ts'
import { partyItems } from './labels.ts'
import { levelUpLines } from './levelUp.ts'
import { Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { disabledBy, messageOf } from './messages.ts'
import { NoticeDialog, type NoticeLine } from './NoticeDialog.tsx'
import type { TownProps } from './Town.tsx'

type Place =
  | { readonly at: 'Who' }
  /** レベルが上がったことを、何か押されるまで示す（REQ-255） */
  | { readonly at: 'LevelUp'; readonly name: string; readonly lines: readonly NoticeLine[] }
  | { readonly at: 'Room'; readonly guest: number }
  | { readonly at: 'Weeks'; readonly guest: number; readonly room: RoomId; readonly weeks: number }

/** 宿泊（REQ-15）。泊まる者 → 部屋 → 週数 */
export function InnRoom(props: TownProps & { readonly onClose: () => void }) {
  const { game, session, tables, onMessage, onClose } = props
  const [place, setPlace] = useState<Place>({ at: 'Who' })
  const go = (next: Place) => {
    onMessage('')
    setPlace(next)
  }
  /** レベルアップの下には、続けて泊まれるように、人を選ぶ一覧を出しておく */
  const at = place.at === 'LevelUp' ? 'Who' : place.at
  const menu = <Id extends string>(
    title: string,
    items: readonly MenuItem<Id>[],
    onChoose: (id: Id) => void,
    back: () => void,
    onAdjust?: (id: Id, delta: 1 | -1) => void,
  ) => (
    <Menu key={at} name={`rest/${at}`} {...{ title, items, onChoose, onAdjust, onMessage }} onBack={back} />
  )
  const stay = (character: number, room: RoomId, weeks: number): Command => ({
    ...{ type: 'RestAtInn', character },
    ...{ room, weeks },
  })

  const who = () =>
    menu(
      '誰が泊まりますか？',
      partyItems(game, tables, game.party.members, (id) => disabledBy(session.check(stay(id, 'stables', 0)))),
      (id) => {
        go({ at: 'Room', guest: Number(id) })
      },
      onClose,
    )
  if (place.at === 'Who') return who()

  if (place.at === 'LevelUp') {
    return (
      <>
        {who()}
        <NoticeDialog
          notice={{ title: place.name, lines: place.lines }}
          seconds={null}
          ignoresDoublePress
          onClose={() => {
            go({ at: 'Who' })
          }}
        />
      </>
    )
  }

  const { guest } = place
  const person = game.roster.find((c) => c.id === guest)
  if (!person) throw new Error(`泊まる ${guest} がいない`)
  const title = (text: string) =>
    `${person.name}（${person.gold} G、HP ${person.hp}/${person.maxHp}）: ${text}`

  if (place.at === 'Room') {
    return menu(
      title('どの部屋に泊まりますか？'),
      tables.townServices.rooms.map(({ id, name, cost, hp }, index) => ({
        id,
        key: String(index + 1),
        label: `${name}  ${cost === 0 ? '無料' : `1週 ${cost} G`}  ${hp === 0 ? 'HP は回復しない' : `1週に HP ${hp}`}`,
      })),
      (room) => {
        go({ at: 'Weeks', guest, room, weeks: suggestedWeeks(person, room, tables) })
      },
      () => {
        go({ at: 'Who' })
      },
    )
  }

  const { room, weeks } = place
  const full = weeksToHeal(person, room, tables)
  const after = stayResult(person, room, weeks, tables)
  const adjust = (delta: 1 | -1) => {
    if (full > 0) go({ ...place, weeks: Math.min(full, Math.max(1, weeks + delta)) })
  }
  const command = stay(guest, room, weeks)
  const fixed = full === 0 ? '週数は変えられません' : undefined
  return menu(
    title(
      `${rowOf(tables.townServices.rooms, room).name}に泊まりますか？${full > 0 ? '（左右キーか h l で増減）' : ''}`,
    ),
    [
      // 部屋を選ぶ Enter の2度押しで泊まらないように、「泊まる」を先頭に置かない
      { id: 'less', key: '-', label: '減らす', disabled: fixed },
      { id: 'more', key: '+', label: '増やす', disabled: fixed },
      {
        id: 'stay',
        key: 's',
        label: [
          ...['泊まる', `${weeks} 週`, `${after.cost} G`],
          ...[`HP ${after.hp}/${person.maxHp}`, agingOf(person.age, after.age, tables)],
        ].join('  '),
        disabled: disabledBy(session.check(command)),
      },
    ],
    (id) => {
      if (id === 'more') adjust(1)
      else if (id === 'less') adjust(-1)
      else {
        const result = session.dispatch(command)
        if (result.type === 'Rejected') {
          onMessage(messageOf(result))
          return
        }
        const { events, game: after } = session.getState()
        const rested = after?.roster.find((c) => c.id === guest) ?? person
        const lines = levelUpLines(events, person, rested, tables)
        setPlace(lines.length > 0 ? { at: 'LevelUp', name: person.name, lines } : { at: 'Who' })
        onMessage(`${person.name}は泊まりました`)
      }
    },
    () => {
      go({ at: 'Room', guest })
    },
    (_id, delta) => {
      adjust(delta)
    },
  )
}

/** 泊まる間の加齢。例: 「3 週間分、年を取る（20 歳になる）」 */
function agingOf(before: number, after: number, { races }: Tables): string {
  const years = Math.floor(after / races.aging.weeksPerYear)
  return after === before ? '年は取らない' : `${after - before} 週間分、年を取る（${years} 歳になる）`
}
