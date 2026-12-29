import { useState } from 'react'
import { treatmentOf } from '../domain/temple.ts'
import type { Command } from '../domain/turn.ts'
import { peopleOf, peopleWithGold } from './labels.ts'
import { STATUSES } from './tone.ts'
import { CONFIRM_ITEMS, Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { disabledBy, messageOf } from './messages.ts'
import type { TownProps } from './Town.tsx'

type Place =
  | { readonly at: 'Who' }
  | { readonly at: 'Payer'; readonly target: number }
  | { readonly at: 'Confirm'; readonly target: number; readonly payer: number }

/** 寺院（REQ-13, 14）。治す相手 → 払う者 → 確認 */
export function Temple(props: TownProps & { readonly onClose: () => void }) {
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
  ) => (
    <Menu
      key={place.at}
      name={`temple/${place.at}`}
      {...{ title, items, onChoose, onMessage }}
      onBack={back}
    />
  )
  const heal = (target: number, payer: number): Command => ({ type: 'HealAtTemple', target, payer })
  const { members } = game.party

  if (place.at === 'Who') {
    const everyone = game.roster.map((c) => c.id)
    // 治療できる状態かは、払う者より先に調べられる
    const cannotHeal = (id: number) =>
      session.check(heal(id, 0)) === 'NotTreatable'
        ? disabledBy('NotTreatable')
        : members.length === 0
          ? 'パーティに、料金を払う者がいません'
          : undefined
    return menu(
      everyone.length === 0 ? '名簿に誰もいません' : '誰を治しますか？',
      peopleOf(game, tables, everyone, cannotHeal),
      (id) => {
        go({ at: 'Payer', target: Number(id) })
      },
      onClose,
    )
  }

  const { target } = place
  const patient = game.roster.find((c) => c.id === target)
  const treatment = patient && treatmentOf(patient, tables)
  if (!treatment) throw new Error(`${target} は治療できない`)
  const { cost, failure } = treatment

  if (place.at === 'Payer') {
    return menu(
      `${patient.name}（${STATUSES[patient.status]}）の治療には ${cost} G 掛かります。誰が払いますか？`,
      peopleWithGold(game, tables, members, (id) => disabledBy(session.check(heal(target, id)))),
      (id) => {
        go({ at: 'Confirm', target, payer: Number(id) })
      },
      () => {
        go({ at: 'Who' })
      },
    )
  }

  const { payer } = place
  const back = () => {
    go({ at: 'Payer', target })
  }
  const payerName = game.roster.find((c) => c.id === payer)?.name ?? ''
  const risk = failure ? `失敗すると${STATUSES[failure]}になります。` : ''
  return menu(
    `${payerName}が ${cost} G を払います。${risk}よろしいですか？`,
    CONFIRM_ITEMS,
    (answer) => {
      if (answer === 'no') {
        back()
        return
      }
      const result = session.dispatch(heal(target, payer))
      if (result.type === 'Rejected') {
        onMessage(messageOf(result))
        return
      }
      const after = session.getState().game?.roster.find((c) => c.id === target)?.status
      setPlace({ at: 'Who' })
      onMessage(
        after === failure
          ? `蘇生に失敗し、${patient.name}は${STATUSES[failure]}になりました`
          : `${patient.name}は元気になりました`,
      )
    },
    back,
  )
}
