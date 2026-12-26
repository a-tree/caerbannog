import { useContext, useEffect, useState } from 'react'
import type { Session } from '../application/session.ts'
import type { CombatAction } from '../domain/combat.ts'
import { placeOf } from '../domain/cells.ts'
import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import type { Command } from '../domain/turn.ts'
import {
  actionItems,
  aimItems,
  allyItems,
  commanders,
  foeGroups,
  groupItems,
  orderLines,
  type ActionId,
  type Orders,
} from './fight.ts'
import { Log } from './Log.tsx'
import { MapView } from './MapView.tsx'
import { Menu } from './Menu.tsx'
import { messageOf } from './messages.ts'
import { addLines, addOnce, homecomingNews, newsOf } from './news.ts'
import { PartyStatus } from './PartyStatus.tsx'
import { TrailContext } from './trail.ts'

interface Props {
  readonly game: Game
  readonly session: Session
  readonly tables: Tables
  readonly log: readonly string[]
  readonly onLog: (log: readonly string[]) => void
  /** ダンジョンを出るときのメッセージ */
  readonly onMessage: (text: string) => void
  readonly onSystem: () => void
  /** 戦闘を抜けて、移動画面に戻った */
  readonly onLeave: () => void
}

/** 周辺の地図の広さ（REQ-86） */
const AROUND = { width: 21, height: 11 }

/** グループを狙う行動と、選ぶときの問い */
const AIMED = {
  Fight: 'どの敵と戦いますか？',
  Backstab: 'どの敵を襲いますか？',
  Dispel: 'どの敵を解呪しますか？',
} as const
type Aim = keyof typeof AIMED | 'Cover'
const AIMS: Partial<Record<ActionId, Aim>> = {
  fight: 'Fight',
  backstab: 'Backstab',
  dispel: 'Dispel',
  cover: 'Cover',
}

/** 戦闘画面（docs/design/ui.md）。並び順に1人ずつ行動を選び、最後に確認する */
export function Combat(props: Props) {
  const { game, session, tables, log, onLog, onMessage, onSystem, onLeave } = props
  const [orders, setOrders] = useState<Orders>([])
  /** 行動を選び、その相手を選んでいる途中か */
  const [aim, setAim] = useState<Aim>()
  const trail = useContext(TrailContext)
  // 開くときに消すと、先に登録した最初のメニューまで忘れる
  useEffect(
    () => () => {
      trail.clear()
    },
    [trail],
  )

  const say = (...lines: readonly string[]) => {
    onLog(addLines(log, lines))
  }
  const sayOnce = (line: string) => {
    onLog(addOnce(log, line))
  }
  const perform = (command: Command) => {
    const result = session.dispatch(command)
    if (result.type === 'Rejected') {
      sayOnce(messageOf(result))
      return
    }
    setOrders([])
    setAim(undefined)
    const { game: after, events } = session.getState()
    if (!after) return
    if (after.mode === 'Town') {
      onLog([])
      onMessage(homecomingNews(events, after, tables).join('。'))
      return
    }
    say(...newsOf(events, after, tables))
    if (after.mode === 'Exploration') onLeave()
  }

  const groups = foeGroups(game, tables)
  const members = commanders(game)
  const member = members[orders.length]
  const order = (action: CombatAction) => {
    if (!member) return
    setOrders([...orders, { character: member.id, action }])
    setAim(undefined)
  }
  const goBack = () => {
    if (aim) setAim(undefined)
    else if (orders.length > 0) setOrders(orders.slice(0, -1))
    else onSystem()
  }
  const round = `${game.turn}/${orders.length}`

  const menu = () => {
    if (members.length === 0) {
      return (
        <Menu
          key={`helpless/${round}`}
          title="行動できる者がいません"
          items={[
            { id: 'wait', key: 'f', label: '成り行きを見守る' },
            { id: 'system', key: 'q', label: 'システムメニュー', goesBack: true },
          ]}
          onChoose={(id) => {
            if (id === 'system') onSystem()
            else perform({ type: 'ResolveRound', actions: [] })
          }}
          onBack={onSystem}
          onMessage={sayOnce}
        />
      )
    }
    if (!member) {
      return (
        <Menu
          key={`confirm/${round}`}
          title="この行動でよいですか？"
          items={[
            { id: 'yes', key: 'f', label: '始める' },
            { id: 'no', key: 'q', label: '選び直す', goesBack: true },
          ]}
          onChoose={(id) => {
            if (id === 'no') goBack()
            else perform({ type: 'ResolveRound', actions: orders })
          }}
          onBack={goBack}
          onMessage={sayOnce}
        />
      )
    }
    if (aim === 'Cover') {
      return (
        <Menu
          key={`cover/${round}`}
          name={`cover/${round}`}
          title={`${member.name}: 誰をかばいますか？`}
          items={allyItems(game, member, tables)}
          onChoose={(id) => {
            order({ type: 'Cover', ally: Number(id) })
          }}
          onBack={goBack}
          onMessage={sayOnce}
        />
      )
    }
    if (aim) {
      return (
        <Menu
          key={`aim/${aim}/${round}`}
          name={`aim/${aim}/${round}`}
          title={`${member.name}: ${AIMED[aim]}`}
          items={aim === 'Fight' ? aimItems(game, member, tables) : groupItems(game, tables)}
          onChoose={(id) => {
            const chosen = groups[Number(id)]
            if (chosen) order({ type: aim, target: chosen.target })
          }}
          onBack={goBack}
          onMessage={sayOnce}
        />
      )
    }
    const [only, ...others] = groups
    const actions = actionItems(game, member, tables)
    return (
      <Menu
        key={`action/${round}`}
        name={`action/${round}`}
        initial={actions.find(({ disabled }) => disabled === undefined)?.id}
        title={`${member.name}: どうしますか？`}
        items={[
          ...actions,
          orders.length > 0
            ? { id: 'back' as const, key: 'q', label: '前の者に戻る', goesBack: true }
            : { id: 'back' as const, key: 'q', label: 'システムメニュー', goesBack: true },
        ]}
        onChoose={(id) => {
          if (id === 'back') goBack()
          else if (id === 'flee') perform({ type: 'Flee' })
          else if (id === 'defend') order({ type: 'Defend' })
          else if (id === 'hide') order({ type: 'Hide' })
          else {
            const next = AIMS[id]
            // 相手が1組なら、選ばせない
            if (next && next !== 'Cover' && only && others.length === 0)
              order({ type: next, target: only.target })
            else setAim(next)
          }
        }}
        onBack={goBack}
        onMessage={sayOnce}
      />
    )
  }

  return (
    <section className="combat">
      <p>
        地下{placeOf(game).position.depth}階 ターン {game.turn} 戦闘
      </p>
      <MapView game={game} tables={tables} size={AROUND} />
      <div className="foes">
        <h2>敵</h2>
        <ol>
          {groups.map(({ label }, i) => (
            <li key={i}>{label}</li>
          ))}
        </ol>
      </div>
      <PartyStatus game={game} tables={tables} />
      <div className="orders">
        {menu()}
        <ul>
          {orderLines(game, orders, tables).map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      </div>
      <Log lines={log} />
    </section>
  )
}
