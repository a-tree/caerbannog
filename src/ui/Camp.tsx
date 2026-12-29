import { useContext, useState } from 'react'
import type { Game } from '../domain/game.ts'
import type { GameEvent } from '../domain/turn.ts'
import { Members } from './Members.tsx'
import { Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { messageOf } from './messages.ts'
import { combatNewsOf, type Notice } from './combatNews.ts'
import { addLines, tellHomecoming } from './news.ts'
import { PartyStatus } from './PartyStatus.tsx'
import { Reorder, reorderItem } from './Reorder.tsx'
import { CampSpells, CancelEffects } from './CampSpells.tsx'
import type { TownProps } from './Town.tsx'
import { TrailContext } from './trail.ts'
import { warpTargets } from '../domain/warp.ts'
import { RemoveWarps } from './WarpMenus.tsx'

interface Props extends TownProps {
  readonly onScenario: () => void
  readonly onSystem: () => void
  /** 移動画面のメッセージ */
  readonly log: readonly string[]
  readonly onLog: (log: readonly string[]) => void
  /** メッセージ表示ダイアログを出す。着いた先の罠など（REQ-264） */
  readonly onNotice: (notices: readonly Notice[]) => void
  /** 呪文か品で、別のマスに着いた */
  readonly onLand: () => void
}

/** キャンプ（REQ-49） */
export function Camp(props: Props) {
  const { game, session, tables, onMessage, onScenario, onSystem, log, onLog, onNotice, onLand } = props
  const trail = useContext(TrailContext)
  const [place, setPlace] = useState<'Camp' | keyof typeof SCREENS>('Camp')
  const go = (next: typeof place) => {
    onMessage('')
    setPlace(next)
  }
  const leave = () => {
    onMessage(messageOf(session.dispatch({ type: 'LeaveCamp' })))
  }
  /** 呪文か品で、キャンプを出た（REQ-97, 98） */
  const depart = (events: readonly GameEvent[], after: Game) => {
    trail.clear()
    if (after.mode === 'Town') {
      tellHomecoming(events, after, tables, { onLog, onMessage })
      return
    }
    onMessage('')
    const { lines, notices } = combatNewsOf(events, game, after, tables)
    onLog(addLines(log, lines))
    onNotice(notices)
    onLand()
  }
  const screen = () => {
    if (place !== 'Camp') {
      const Screen = SCREENS[place]
      return (
        <Screen
          {...{ game, session, tables, onMessage }}
          onDepart={depart}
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
        items={[
          MEMBERS,
          SPELLS,
          {
            ...EFFECTS,
            disabled: game.party.activeEffects.length === 0 ? '有効な効果はありません' : undefined,
          },
          {
            ...WARPS,
            disabled: warpTargets(game).length === 0 ? 'MALOR の行き先はありません' : undefined,
          },
          reorderItem(game.party.members),
          SCENARIO,
          SYSTEM,
          LEAVE,
        ]}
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
      <PartyStatus {...{ game, session, tables }} />
      {screen()}
    </div>
  )
}

/** キャンプから開く画面 */
const SCREENS = { Members, Reorder, Spells: CampSpells, Effects: CancelEffects, Warps: RemoveWarps }

const MEMBERS: MenuItem<'Members'> = {
  id: 'Members',
  key: 'm',
  label: '仲間を見る（装備・使う・受け渡し・捨てる）',
}
const SPELLS: MenuItem<'Spells'> = { id: 'Spells', key: 'z', label: '呪文を唱える' }
const EFFECTS: MenuItem<'Effects'> = { id: 'Effects', key: 'e', label: '呪文の効果を消す' }
const WARPS: MenuItem<'Warps'> = { id: 'Warps', key: 'w', label: 'MALOR の行き先を消す' }
const SCENARIO: MenuItem<'scenario'> = { id: 'scenario', key: 'n', label: 'シナリオ' }
const SYSTEM: MenuItem<'system'> = { id: 'system', key: 's', label: 'システム' }
const LEAVE: MenuItem<'leave'> = { id: 'leave', key: 'q', label: 'キャンプをたたむ', goesBack: true }
