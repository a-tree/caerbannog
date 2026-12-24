import { useState } from 'react'
import type { Session } from '../application/session.ts'
import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import type { Command } from '../domain/turn.ts'
import { CONFIRM_ITEMS, Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { disabledBy, messageOf } from './messages.ts'
import { scenarioLines } from './scenarioText.ts'

interface Props {
  readonly game: Game
  readonly session: Session
  readonly tables: Tables
  readonly onMessage: (text: string) => void
  readonly onClose: () => void
}

const START: Command = { type: 'StartScenario' }
const abandon = (confirmed: boolean): Command => ({ type: 'AbandonScenario', confirmed })

/** シナリオの目的と進み具合。街では、始めることと中断することもできる（REQ-103, 144） */
export function Scenario({ game, session, tables, onMessage, onClose }: Props) {
  const [isConfirming, setConfirming] = useState(false)
  const perform = (command: Command, done: string) => {
    const result = session.dispatch(command)
    setConfirming(false)
    onMessage(result.type === 'Accepted' ? done : messageOf(result))
  }
  const back: MenuItem = { id: 'back', key: 'q', label: '戻る' }
  const items: MenuItem[] =
    game.mode === 'Town'
      ? [
          {
            ...{ id: 'start', key: 'n', label: '新しいシナリオを始める' },
            disabled: disabledBy(session.check(START)),
          },
          {
            ...{ id: 'abandon', key: 'a', label: '中断する' },
            disabled: disabledBy(session.check(abandon(true))),
          },
          back,
        ]
      : [back]

  if (isConfirming) {
    return (
      <Menu
        key="confirm"
        title="今のシナリオを中断します。キーアイテムとワープ先は、次のシナリオを始めると失われます。よろしいですか？"
        items={CONFIRM_ITEMS}
        onChoose={(id) => {
          if (id === 'yes') perform(abandon(true), 'シナリオを中断しました')
          else setConfirming(false)
        }}
        onBack={() => {
          setConfirming(false)
        }}
        onMessage={onMessage}
      />
    )
  }
  return (
    <>
      <Menu
        key="scenario"
        name="scenario"
        title="シナリオ"
        items={items}
        onChoose={(id) => {
          if (id === 'start') perform(START, '新しいシナリオが始まりました')
          else if (id === 'abandon') {
            onMessage('')
            setConfirming(true)
          } else onClose()
        }}
        onBack={onClose}
        onMessage={onMessage}
      />
      <section>
        {scenarioLines(game, tables).map((line) => (
          <p key={line}>{line}</p>
        ))}
      </section>
    </>
  )
}
