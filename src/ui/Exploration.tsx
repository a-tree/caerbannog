import { useState } from 'react'
import type { Session, SessionResult } from '../application/session.ts'
import { elevatorsAt, isSameCell, placeOf } from '../domain/cells.ts'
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
import { addLines, newsOf, warpName } from './news.ts'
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
  const { dungeon, position, floor } = placeOf(game)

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
    const to = after.party.position
    if (to && (to.depth !== position.depth || !isSameCell(to, position))) setArrived(true)
    if (after.mode === 'Town') {
      onLog([])
      onMessage(['街に戻りました', ...lines].join('。'))
    } else if (lines.length > 0) say(...lines)
  }
  const perform = (command: Command) => {
    report(session.dispatch(command))
  }

  const isChoosingWarp = game.phase.kind === 'WarpChoice'
  const elevators = arrived ? elevatorsAt(dungeon, position) : []
  const isMenuOpen = isChoosingWarp || elevators.length > 0
  useKeys(
    (key, held) => {
      const action = fieldAction(pending, key, held)
      if (action.type === 'Ignored') return true
      setPending(action.type === 'Pending' ? action.pending : null)
      switch (action.type) {
        case 'Command':
          perform(action.command)
          break
        case 'Run':
          report(session.run(action.direction))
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
              <WarpMenu {...{ game, session, say }} onCommand={perform} />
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
      items={[...items, { id: 'leave', key: 'q', label: '立ち去る' }]}
      onChoose={(id) => {
        if (id === 'leave') onLeave()
        else onCommand(ride(Number(id)))
      }}
      onBack={onLeave}
      onMessage={say}
    />
  )
}

/** ワープ先の枠が一杯のとき、代わりに消すものを選ぶ（REQ-161） */
function WarpMenu({ game, say, onCommand }: MenuProps) {
  const { dungeon, scenario } = placeOf(game)
  const decline: Command = { type: 'DeclineWarp' }
  const choices: { label: string; command: Command }[] = [
    ...dungeon.markers.map((position) => ({
      label: `目印（地下${position.depth}階の ${position.x}, ${position.y}）を消す`,
      command: { type: 'RegisterWarp' as const, replace: { kind: 'Marker' as const, position } },
    })),
    ...scenario.warpDestinations
      .filter(({ registered }) => registered)
      .map(({ id }) => ({
        label: `${warpName(id, game)}を消す`,
        command: { type: 'RegisterWarp' as const, replace: { kind: 'Warp' as const, id } },
      })),
    { label: '登録を見送る', command: decline },
  ]
  return (
    <Menu
      title="MALOR の行き先が一杯です。何を消して登録しますか？"
      items={choices.map(({ label }, index) => ({ id: String(index), key: String(index + 1), label }))}
      onChoose={(id) => {
        onCommand(choices[Number(id)]?.command ?? decline)
      }}
      onBack={() => {
        onCommand(decline)
      }}
      onMessage={say}
    />
  )
}
