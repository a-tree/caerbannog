import { useState } from 'react'
import { stayResult, suggestedWeeks, weeksToHeal, type RoomId } from '../domain/inn.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import type { Command, GameEvent } from '../domain/turn.ts'
import { ATTRIBUTE_NAMES, peopleOf } from './labels.ts'
import { Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { disabledBy, messageOf } from './messages.ts'
import type { TownProps } from './Town.tsx'

type Place =
  | { readonly at: 'Who' }
  /** レベルが上がったことなどを、読み終わるまで示す */
  | { readonly at: 'Result' }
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
  const menu = <Id extends string>(
    title: string,
    items: readonly MenuItem<Id>[],
    onChoose: (id: Id) => void,
    back: () => void,
    onAdjust?: (id: Id, delta: 1 | -1) => void,
  ) => (
    <Menu
      key={place.at}
      name={`rest/${place.at}`}
      {...{ title, items, onChoose, onAdjust, onMessage }}
      onBack={back}
    />
  )
  const stay = (character: number, room: RoomId, weeks: number): Command => ({
    ...{ type: 'RestAtInn', character },
    ...{ room, weeks },
  })

  if (place.at === 'Who') {
    return menu(
      '誰が泊まりますか？',
      peopleOf(game, tables, game.party.members, (id) => disabledBy(session.check(stay(id, 'stables', 0)))),
      (id) => {
        go({ at: 'Room', guest: Number(id) })
      },
      onClose,
    )
  }

  if (place.at === 'Result') {
    const next = () => {
      go({ at: 'Who' })
    }
    return menu('おはようございます', [{ id: 'next', key: 'c', label: '続ける', goesBack: true }], next, next)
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
        const { events } = session.getState()
        if (result.type === 'Accepted') setPlace({ at: events.length > 0 ? 'Result' : 'Who' })
        onMessage(
          result.type === 'Accepted'
            ? [`${person.name}は泊まりました`, ...news(events, tables)].join('。')
            : messageOf(result),
        )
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

/** 宿屋で起きたことの知らせ。呪文と能力値は、種類ごとにまとめる */
function news(events: readonly GameEvent[], tables: Tables): string[] {
  const learned = events.flatMap((event) =>
    event.type === 'SpellLearned' ? [rowOf(tables.spellLearning.spells, event.spell).name] : [],
  )
  const changed = (change: 1 | -1) =>
    events.flatMap((event) =>
      event.type === 'AttributeChanged' && event.change === change ? [ATTRIBUTE_NAMES[event.attribute]] : [],
    )
  const level = events.flatMap((event) => (event.type === 'LeveledUp' ? [event.level] : []))
  const [gained, lost] = [changed(1), changed(-1)]
  return [
    ...level.map((to) => `レベルが ${to} に上がりました`),
    ...(learned.length > 0 ? [`呪文を覚えました: ${learned.join('、')}`] : []),
    ...(gained.length > 0 ? [`上がった能力値: ${gained.join('、')}`] : []),
    ...(lost.length > 0 ? [`下がった能力値: ${lost.join('、')}`] : []),
    ...(events.some((event) => event.type === 'DiedOfOldAge') ? ['老衰で亡くなり、消失しました'] : []),
  ]
}
