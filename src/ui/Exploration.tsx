import { useContext, useEffect, useRef, useState } from 'react'
import type { Session, SessionResult } from '../application/session.ts'
import { elevatorsAt, placeOf, type Direction } from '../domain/cells.ts'
import { armorClass } from '../domain/equipment.ts'
import type { Game } from '../domain/game.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import type { Command } from '../domain/turn.ts'
import { describeCommand, describeSymbol, NOT_YET, symbolText } from './help.ts'
import { fieldAction, type Pending } from './keys.ts'
import { STATUSES } from './labels.ts'
import { drawMap, thingsAt } from './map.ts'
import { IME_MESSAGE, Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { disabledBy, messageOf } from './messages.ts'
import { addLines, homecomingNews, newsOf } from './news.ts'
import {
  DECLINE_WARP,
  NO_UNLOCKER,
  hasArrived,
  isAtLockedDoor,
  type DoorAttempt,
  unlockerItems,
  warpItems,
} from './onSpot.ts'
import { TrailContext } from './trail.ts'
import { useKeys } from './useKeys.ts'

interface Props {
  readonly game: Game
  readonly session: Session
  readonly tables: Tables
  /** 直近のメッセージ。キャンプやシステムメニューから戻っても残す */
  readonly log: readonly string[]
  readonly onLog: (log: readonly string[]) => void
  /** ダンジョンを出るときのメッセージ */
  readonly onMessage: (text: string) => void
  readonly onSystem: () => void
  readonly onHelp: () => void
}

const PROMPTS: Record<NonNullable<Pending>, string> = {
  m: '拾わずに動く方向は？（Enter で動かない、Esc でやめる）',
  '?': 'どのコマンドを説明しますか？（* で全て、Esc でやめる）',
  '/': 'どの記号の意味を聞きますか？（Esc でやめる）',
}

/** 移動画面（REQ-34、docs/design/ui.md） */
export function Exploration(props: Props) {
  const { game, session, tables, log, onLog, onMessage, onSystem, onHelp } = props
  const [pending, setPending] = useState<Pending>(null)
  /** マスに着いてから、その場のメニュー（REQ-176）を閉じるまで */
  const [arrived, setArrived] = useState(false)
  /** 施錠ドアを通ろうとした場所と方向。その場のメニュー（REQ-177）を閉じるまで */
  const [doorAttempt, setDoorAttempt] = useState<DoorAttempt | null>(null)
  /** m の移動に使ったキー。押し続けたまま、拾う移動になるのを防ぐ（REQ-38） */
  const spentKey = useRef<string | null>(null)
  const { dungeon, position, floor } = placeOf(game)
  const trail = useContext(TrailContext)
  // 街やキャンプを出たら、メニューで合わせていた位置を忘れる
  useEffect(() => {
    trail.clear()
  }, [trail])

  const say = (...lines: readonly string[]) => {
    onLog(addLines(log, lines))
  }
  const report = (result: SessionResult) => {
    if (result.type === 'Rejected') {
      const reason = messageOf(result)
      // 壁に向かって押し続けても、前のメッセージを流さない
      if (log.at(-1) !== reason) say(reason)
      return
    }
    const { game: after, events } = session.getState()
    if (!after) return
    const lines = newsOf(events, after, tables)
    // 大文字の移動が、条件の揃わない扉などで止まった
    if (result.stoppedBy) lines.push(disabledBy(result.stoppedBy) ?? '')
    if (hasArrived(game, after)) setArrived(true)
    if (after.mode === 'Town') {
      onLog([])
      onMessage(homecomingNews(events, after, tables).join('。'))
    } else if (lines.length > 0) say(...lines)
  }
  const perform = (command: Command) => {
    const result = session.dispatch(command)
    report(result)
    if (command.type === 'Move') openIfLocked(result, command.direction)
  }
  const openIfLocked = (result: SessionResult, direction: Direction) => {
    const reason = result.type === 'Rejected' ? result.reason : result.stoppedBy
    const at = session.getState().game?.party.position
    if (reason === 'DoorLocked' && at) setDoorAttempt({ position: at, direction })
  }

  const isChoosingWarp = game.phase.kind === 'WarpChoice'
  const elevators = arrived ? elevatorsAt(dungeon, position) : []
  const lockedDoor = isAtLockedDoor(game, doorAttempt) ? doorAttempt : null
  const isMenuOpen = isChoosingWarp || elevators.length > 0 || lockedDoor !== null
  useKeys(
    (key, held) => {
      if (held.repeat && spentKey.current === key) return true
      if (!held.repeat) spentKey.current = pending === 'm' ? key : null
      const action = fieldAction(pending, key, held)
      if (action.type === 'Ignored') return true
      setPending(action.type === 'Pending' ? action.pending : null)
      switch (action.type) {
        case 'Command':
          perform(action.command)
          break
        case 'Run':
          {
            const result = session.run(action.direction)
            report(result)
            openIfLocked(result, action.direction)
          }
          break
        case 'Describe':
          say(action.what === 'Command' ? describeCommand(action.key) : describeSymbol(action.key))
          break
        case 'Help':
          onHelp()
          break
        case 'SystemMenu':
          onSystem()
          break
        case 'NotYet':
          say(NOT_YET)
          break
        case 'Pending':
        case 'Unknown':
      }
      return action.type !== 'Unknown'
    },
    () => {
      if (log.at(-1) !== IME_MESSAGE) say(IME_MESSAGE)
    },
    !isMenuOpen,
  )

  const underfoot = thingsAt(game, tables, position).flatMap((symbol) => symbolText(symbol) ?? [])
  return (
    <section className="exploration">
      <p>
        地下{position.depth}階 ターン {game.turn}
        {underfoot.length > 0 && `  足元: ${underfoot.join('、')}`}
      </p>
      <div className="field">
        <pre className="map" aria-label="地図">
          {drawMap(game, tables, { width: floor.width, height: floor.height }).map((row, y) => (
            <div key={y}>
              {row.map(({ text, visible }, i) => (
                <span key={i} className={visible ? undefined : 'remembered'}>
                  {text}
                </span>
              ))}
            </div>
          ))}
        </pre>
        {isMenuOpen && (
          <div className="dialog">
            {isChoosingWarp ? (
              <WarpMenu {...{ game, say, tables }} onCommand={perform} />
            ) : lockedDoor !== null ? (
              <LockedDoorMenu
                {...{ game, session, say }}
                direction={lockedDoor.direction}
                onCommand={perform}
                onLeave={() => {
                  setDoorAttempt(null)
                }}
              />
            ) : (
              <ElevatorMenu
                key={`${position.depth}:${position.x},${position.y}`}
                {...{ game, session, say }}
                depths={elevators.flatMap(({ stops }) => stops.map((stop) => stop.position.depth))}
                onCommand={perform}
                onLeave={() => {
                  setArrived(false)
                }}
              />
            )}
          </div>
        )}
      </div>
      <Status game={game} tables={tables} />
      <div className="log" role="log">
        {log.map((line, i) => (
          <p key={i}>{line}</p>
        ))}
        <p>{pending ? PROMPTS[pending] : ''}</p>
      </div>
      <p className="hint">?: コマンドの説明、/: 記号の説明、?*: 全てのヘルプ、Esc: システムメニュー</p>
    </section>
  )
}

/** パーティと、有効な効果 */
function Status({ game: { party, roster }, tables }: Pick<Props, 'game' | 'tables'>) {
  const members = party.members.flatMap((id) => roster.find((c) => c.id === id) ?? [])
  return (
    <div className="party">
      <table>
        <thead>
          <tr>
            <th>名前</th>
            <th>AC</th>
            <th>HP</th>
            <th>状態</th>
          </tr>
        </thead>
        <tbody>
          {members.map((c) => (
            <tr key={c.id}>
              <td className="name">{c.name}</td>
              <td>{armorClass(c, tables)}</td>
              <td>
                {c.hp}/{c.maxHp}
              </td>
              <td>
                {[STATUSES[c.status], ...(c.poisoned ? ['毒'] : []), ...(c.silenced ? ['沈黙'] : [])].join(
                  ' ',
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {party.activeEffects.map(({ spell, remainingTurns }) => (
        <p key={spell}>
          効果: {rowOf(tables.spellLearning.spells, spell).name}
          {remainingTurns !== null && ` 残り ${remainingTurns}`}
        </p>
      ))}
    </div>
  )
}

interface MenuProps extends Pick<Props, 'game' | 'session'> {
  readonly say: (line: string) => void
  readonly onCommand: (command: Command) => void
}

/** エレベーターの行き先（REQ-45, 176） */
function ElevatorMenu({
  game,
  session,
  say,
  depths,
  onCommand,
  onLeave,
}: MenuProps & { readonly depths: readonly number[]; readonly onLeave: () => void }) {
  const ride = (depth: number): Command => ({ type: 'RideElevator', depth })
  const here = game.party.position?.depth
  const items: MenuItem[] = depths
    .filter((depth) => depth !== here)
    .map((depth) => ({
      id: String(depth),
      // 地下10階は 0
      key: String(depth % 10),
      label: `地下${depth}階`,
      disabled: disabledBy(session.check(ride(depth))),
    }))
  return (
    <Menu
      title="エレベーター: どの階へ行きますか？"
      items={[...items, { id: 'leave', key: 'q', label: '立ち去る', goesBack: true }]}
      onChoose={(id) => {
        if (id === 'leave') onLeave()
        else onCommand(ride(Number(id)))
      }}
      onBack={onLeave}
      onMessage={say}
    />
  )
}

/** 施錠ドアを開ける手段と、開ける者（REQ-177）。失敗したら、続けて試せるように開いたままにする */
function LockedDoorMenu({
  game,
  session,
  say,
  direction,
  onCommand,
  onLeave,
}: MenuProps & { readonly direction: Direction; readonly onLeave: () => void }) {
  const [isChoosingMember, setChoosingMember] = useState(false)
  const members = unlockerItems(game, direction, session.check)
  if (isChoosingMember) {
    return (
      <Menu
        key="member"
        title="誰が鍵を開けますか？"
        items={members}
        onChoose={(id) => {
          const chosen = members.find((item) => item.id === id)
          if (chosen) onCommand(chosen.command)
        }}
        onBack={() => {
          setChoosingMember(false)
        }}
        onMessage={say}
      />
    )
  }
  const canUnlock = members.some(({ disabled }) => disabled === undefined)
  return (
    <Menu
      key="means"
      title="鍵のかかったドア: どうしますか？"
      items={[
        { id: 'skill', key: 't', label: '技能で開ける', disabled: canUnlock ? undefined : NO_UNLOCKER },
        // Issue #11 で作る
        { id: 'desto', key: 'd', label: 'DESTO を唱える', disabled: NOT_YET },
        { id: 'leave', key: 'q', label: '立ち去る', goesBack: true },
      ]}
      onChoose={(id) => {
        if (id === 'skill') setChoosingMember(true)
        if (id === 'leave') onLeave()
      }}
      onBack={onLeave}
      onMessage={say}
    />
  )
}

/** ワープ先の枠が一杯のとき、代わりに消すものを選ぶ（REQ-161） */
function WarpMenu({ game, tables, say, onCommand }: Omit<MenuProps, 'session'> & Pick<Props, 'tables'>) {
  const items = warpItems(game, tables)
  return (
    <Menu
      title="MALOR の行き先が一杯です。何を消して登録しますか？"
      items={items}
      onChoose={(id) => {
        onCommand(items.find((item) => item.id === id)?.command ?? DECLINE_WARP)
      }}
      onBack={() => {
        onCommand(DECLINE_WARP)
      }}
      onMessage={say}
    />
  )
}
