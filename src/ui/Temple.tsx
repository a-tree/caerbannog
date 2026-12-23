import { useState } from 'react'
import { treatmentOf } from '../domain/temple.ts'
import type { Command } from '../domain/turn.ts'
import { peopleOf, STATUSES } from './labels.ts'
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
  ) => <Menu key={place.at} {...{ title, items, onChoose, onMessage }} onBack={back} />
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
      everyone.length === 0 ? '名簿に誰もいません（Esc で戻る）' : '誰を治しますか？',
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
  const { cost, success } = treatment
  const purse = (id: number) => game.roster.find((c) => c.id === id)

  if (place.at === 'Payer') {
    return menu(
      `${patient.name}（${STATUSES[patient.status]}）の治療には ${cost} G 掛かります。誰が払いますか？`,
      peopleOf(game, tables, members, (id) => disabledBy(session.check(heal(target, id)))).map((item) => ({
        ...item,
        label: `${item.label}  ${purse(Number(item.id))?.gold ?? 0} G`,
      })),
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
  const risk = patient.status === 'Dead' ? '失敗すると灰になります。' : '失敗すると消失します。'
  return menu(
    `${purse(payer)?.name ?? ''}が ${cost} G を払います。${success ? risk : ''}よろしいですか？`,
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
      if (after === 'Ok') onMessage(`${patient.name}は元気になりました`)
      else if (after === 'Ashes') onMessage(`蘇生に失敗し、${patient.name}は灰になりました`)
      else onMessage(`蘇生に失敗し、${patient.name}は消失しました`)
    },
    back,
  )
}
