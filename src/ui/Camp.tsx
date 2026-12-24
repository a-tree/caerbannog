import { useState } from 'react'
import { Members } from './Members.tsx'
import { Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { messageOf } from './messages.ts'
import { PartyStatus } from './PartyStatus.tsx'
import { Reorder, reorderItem } from './Reorder.tsx'
import type { TownProps } from './Town.tsx'

interface Props extends TownProps {
  readonly onScenario: () => void
  readonly onSystem: () => void
}

/** キャンプ（REQ-49）。呪文、アイテムの使用、効果の解除は Issue #11 で作る */
export function Camp(props: Props) {
  const { game, session, tables, onMessage, onScenario, onSystem } = props
  const [place, setPlace] = useState<'Camp' | 'Members' | 'Reorder'>('Camp')
  const go = (next: typeof place) => {
    onMessage('')
    setPlace(next)
  }
  const leave = () => {
    onMessage(messageOf(session.dispatch({ type: 'LeaveCamp' })))
  }
  const screen = () => {
    if (place !== 'Camp') {
      const Screen = place === 'Members' ? Members : Reorder
      return (
        <Screen
          {...{ game, session, tables, onMessage }}
          onClose={() => {
            go('Camp')
          }}
        />
      )
    }
    return (
      <Menu
        key="camp"
        name="camp"
        title="キャンプ"
        items={[MEMBERS, reorderItem(game.party.members), SCENARIO, SYSTEM, LEAVE]}
        onBack={leave}
        onChoose={(id) => {
          if (id === 'leave') leave()
          else if (id === 'scenario') onScenario()
          else if (id === 'system') onSystem()
          else go(id)
        }}
        onMessage={onMessage}
      />
    )
  }
  return (
    <div className="with-party">
      <PartyStatus game={game} tables={tables} />
      {screen()}
    </div>
  )
}

const MEMBERS: MenuItem<'Members'> = {
  id: 'Members',
  key: 'm',
  label: '仲間を見る（装備・受け渡し・捨てる）',
}
const SCENARIO: MenuItem<'scenario'> = { id: 'scenario', key: 'n', label: 'シナリオ' }
const SYSTEM: MenuItem<'system'> = { id: 'system', key: 's', label: 'システム' }
const LEAVE: MenuItem<'leave'> = { id: 'leave', key: 'q', label: 'キャンプをたたむ', goesBack: true }
