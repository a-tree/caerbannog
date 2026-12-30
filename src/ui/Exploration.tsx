import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Session, SessionResult } from '../application/session.ts'
import { elevatorsAt, placeOf, type Direction } from '../domain/cells.ts'
import { chestHere, isTrapKnown } from '../domain/chest.ts'
import { trapToward, type TrapTarget } from '../domain/disarm.ts'
import { itemName } from '../domain/equipment.ts'
import { missileLabel } from './labels.ts'
import type { Game } from '../domain/game.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import type { Command } from '../domain/turn.ts'
import { FieldItems } from './FieldItems.tsx'
import { friendlyItems } from './fight.ts'
import { describeCommand, describeSymbol, symbolText } from './help.ts'
import type { ItemChoice, ItemStep } from './itemMenu.ts'
import { fieldAction, type Pending } from './keys.ts'
import { Log } from './Log.tsx'
import { thingsAt } from './map.ts'
import { MapView } from './MapView.tsx'
import { IME_MESSAGE, Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { disabledBy, messageOf } from './messages.ts'
import { ambushNotices } from './combatActions.ts'
import { combatNewsOf, type Notice } from './combatNews.ts'
import { addLines, addOnce, tellHomecoming } from './news.ts'
import {
  CHEST_ACTIONS,
  chestTitle,
  chestWorkerItems,
  DECLINE_WARP,
  destoItems,
  NO_DESTO,
  NO_UNLOCKER,
  disarmerItems,
  hasArrived,
  NO_CALFO,
  isAtLockedDoor,
  isAtTrap,
  type ChestAction,
  type DoorAttempt,
  type TrapAttempt,
  shooterItems,
  unlockerItems,
  warpItems,
} from './onSpot.ts'
import { PartyStatus } from './PartyStatus.tsx'
import { pageOf, type SpellStep } from './spellMenu.ts'
import { SpellPicker, type SpellChoice } from './SpellPicker.tsx'
import { TrailContext } from './trail.ts'
import { useKeys } from './useKeys.ts'
import { WeaponMenu } from './WeaponMenu.tsx'

interface Props {
  readonly game: Game
  readonly session: Session
  readonly tables: Tables
  /** 直近のメッセージ。キャンプやシステムメニューから戻っても残す */
  readonly log: readonly string[]
  readonly onLog: (log: readonly string[]) => void
  /** メッセージ表示ダイアログを出す（REQ-252, 264, 265） */
  readonly onNotice: (notices: readonly Notice[]) => void
  /** 不意を突かれたラウンドを1つずつ見せて（REQ-253, 276）、終わったら finish を呼ぶ。見せることがなければ、すぐに呼ぶ */
  readonly onPlay: (before: Game, actions: readonly Notice[], finish: () => void) => void
  /** 不意を突かれたラウンドを見せている間か。その場のメニューを出さない */
  readonly isPlaying: boolean
  /** 街から入ったか、戦闘を抜けたか、キャンプの呪文か品で着いたところか。今いるマスのメニュー（REQ-176）を出す */
  readonly landed: boolean
  readonly onResume: () => void
  /** ダンジョンを出るときのメッセージ */
  readonly onMessage: (text: string) => void
  readonly onSystem: () => void
  readonly onHelp: () => void
}

const PROMPTS: Record<NonNullable<Pending>, string> = {
  m: '拾わずに動く方向は？（Enter で動かない、Esc でやめる）',
  t: 'どの方向を狙いますか？（Enter で何もせずに時間だけ進める、Esc で使う者を選び直す）',
  z: 'どの方向に唱えますか？（Enter で唱えずに時間だけ進める、Esc で呪文を選び直す）',
  a: 'どの方向に使いますか？（Enter で使わずに時間だけ進める、Esc で品を選び直す）',
  '^': 'どの方向の罠を解除しますか？（. で足元、Esc でやめる）',
  '?': 'どのコマンドを説明しますか？（* で全て、Esc でやめる）',
  '/': 'どの記号の意味を聞きますか？（Esc でやめる）',
}

/** 移動画面（REQ-34、docs/design/ui.md） */
export function Exploration(props: Props) {
  const { game, session, tables, log, onLog, onNotice, onPlay } = props
  const { landed, onResume, onMessage, onSystem, onHelp } = props
  const [pending, setPending] = useState<Pending>(null)
  /** マスに着いてから、その場のメニュー（REQ-176）を閉じるまで。ほかの画面から着いたところなら Landed */
  const [arrival, setArrival] = useState<'Walked' | 'Landed' | null>(landed ? 'Landed' : null)
  const arrived = arrival !== null
  // 街のメニューや戦闘、呪文の続きの Enter で、エレベーターに乗らないようにする。宝箱は、先頭の「調べる」のままでよい
  const initial = arrival === 'Landed' ? ('leave' as const) : undefined
  /** 施錠ドアを通ろうとした場所と方向。その場のメニュー（REQ-177）を閉じるまで */
  const [doorAttempt, setDoorAttempt] = useState<DoorAttempt | null>(null)
  /** 解除しようとした場所と罠。担当者を選ぶメニューを閉じるまで */
  const [trapAttempt, setTrapAttempt] = useState<TrapAttempt | null>(null)
  /** 撃つか投げる者を選ぶメニューを開いているか */
  const [isChoosingShooter, setChoosingShooter] = useState(false)
  /** 最後に選んだ、撃つか投げる者。続けて使えるように、次もこの者から選び始める */
  const [shooter, setShooter] = useState<number | null>(null)
  /** 呪文を選ぶメニューの、今の段階。開いていなければ null */
  const [spellStep, setSpellStep] = useState<SpellStep | null>(null)
  /** 最後に選んだ呪文。続けて唱えられるように、次もこれに合わせておく */
  const [spellChoice, setSpellChoice] = useState<SpellChoice | null>(null)
  /** 使う品を選ぶメニューの、今の段階。開いていなければ null */
  const [itemStep, setItemStep] = useState<ItemStep | null>(null)
  /** 最後に選んだ品。続けて使えるように、次もこれに合わせておく */
  const [itemChoice, setItemChoice] = useState<ItemChoice | null>(null)
  /** 武器を持ち替える者か、武器を選ぶメニューを開いているか */
  const [isWielding, setWielding] = useState(false)
  /** m や ^ などの続きに使ったキー。押し続けたまま、次の操作（歩くなど）になるのを防ぐ（REQ-07, 38） */
  const spentKey = useRef<string | null>(null)
  /** この画面で押し直されたか。前の画面やダイアログから続いた反復で、歩いたり休憩したりしない（REQ-07, 252） */
  const pressed = useRef(false)
  const { dungeon, position, floor } = placeOf(game)
  const trail = useContext(TrailContext)
  // 街やキャンプを出たら、メニューで合わせていた位置を忘れる。
  // useEffect で消すと、最初から出ているメニュー（宝箱など）が先に登録した位置まで忘れる
  useLayoutEffect(() => {
    trail.clear()
  }, [trail])
  useEffect(() => {
    onResume()
  }, [onResume])

  const say = (...lines: readonly string[]) => {
    onLog(addLines(log, lines))
  }
  const sayOnce = (line: string) => {
    onLog(addOnce(log, line))
  }
  const report = (result: SessionResult) => {
    if (result.type === 'Rejected') {
      // 壁に向かって押し続けても、前のメッセージを流さない
      sayOnce(messageOf(result))
      return
    }
    const { game: after, events } = session.getState()
    if (!after) return
    const news = combatNewsOf(events, game, after, tables)
    // 大文字の移動が、条件の揃わない扉などで止まった
    const stopped = result.stoppedBy ? [disabledBy(result.stoppedBy) ?? ''] : []
    const lines = [...news.lines, ...stopped]
    if (hasArrived(game, after)) setArrival('Walked')
    // 押し間違いで続けて作動させないように、作動したらメニューを閉じる
    if (events.some(({ type }) => type === 'TrapSprung')) setTrapAttempt(null)
    onPlay(game, ambushNotices(events, game, tables), () => {
      if (after.mode === 'Town') {
        tellHomecoming(events, after, tables, { onLog, onMessage })
        return
      }
      if (lines.length > 0) say(...lines)
      // 時間がたってダイアログが消えても、押し続けているキーで歩き出さない
      if (news.notices.length > 0) pressed.current = false
      onNotice(news.notices)
    })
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

  const isMeetingFriend = game.phase.kind === 'FriendlyChoice'
  const isChoosingWarp = game.phase.kind === 'WarpChoice'
  const elevators = arrived ? elevatorsAt(dungeon, position) : []
  const lockedDoor = isAtLockedDoor(game, doorAttempt) ? doorAttempt : null
  const trap = isAtTrap(game, trapAttempt) ? trapAttempt : null
  const isAtChest = arrived && chestHere(game) !== undefined
  const isMenuOpen =
    isMeetingFriend ||
    isChoosingWarp ||
    elevators.length > 0 ||
    lockedDoor !== null ||
    trap !== null ||
    isChoosingShooter ||
    spellStep !== null ||
    itemStep !== null ||
    isWielding ||
    isAtChest
  const chooseTrap = (target: TrapTarget) => {
    if (trapToward(game, target)) setTrapAttempt({ position, target })
    else sayOnce(disabledBy('NoTrap') ?? '')
  }
  useKeys(
    (key, held) => {
      if (!held.repeat) pressed.current = true
      if (!pressed.current || (held.repeat && spentKey.current === key)) return true
      if (!held.repeat) spentKey.current = pending ? key : null
      const action = fieldAction(pending, key, held)
      if (action.type === 'Ignored') return true
      setPending(action.type === 'Pending' ? action.pending : null)
      // Esc で、撃つか投げる者の選択に戻る
      if (pending === 't' && action.type === 'Pending') setChoosingShooter(true)
      // 同じく、呪文の選択に戻る
      if (pending === 'z' && action.type === 'Pending' && spellChoice) {
        const { caster, spell } = spellChoice
        setSpellStep({ at: 'Spell', caster, page: pageOf(spell, tables) })
      }
      if (pending === 'a' && action.type === 'Pending' && itemChoice)
        setItemStep({ at: 'Item', user: itemChoice.user })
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
        case 'ChooseShooter':
          setChoosingShooter(true)
          break
        case 'Shoot':
          if (shooter !== null) perform({ type: 'Shoot', character: shooter, direction: action.direction })
          break
        case 'ChooseSpell':
          setSpellStep({ at: 'Who' })
          break
        case 'Cast':
          if (spellChoice) {
            const { caster, spell } = spellChoice
            perform({ type: 'CastInField', character: caster, spell, direction: action.direction })
          }
          break
        case 'ChooseItem':
          setItemStep({ at: 'Who' })
          break
        case 'UseItem':
          if (itemChoice) {
            const { user, item } = itemChoice
            perform({ type: 'UseItemInField', character: user, item, direction: action.direction })
          }
          break
        case 'ChooseWielder':
          setWielding(true)
          break
        case 'ChooseTrap':
          chooseTrap(action.target)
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
        case 'Pending':
        case 'Unknown':
      }
      return action.type !== 'Unknown'
    },
    () => {
      sayOnce(IME_MESSAGE)
    },
    !isMenuOpen,
  )

  const caster = game.roster.find(({ id }) => id === spellChoice?.caster)
  const user = game.roster.find(({ id }) => id === itemChoice?.user)
  const archer = game.roster.find(({ id }) => id === shooter)
  const missile = archer && session.missileOf(archer)
  const held = user?.inventory.find(({ item }) => item.id === itemChoice?.item)?.item
  const underfoot = thingsAt(game, tables, position).flatMap((symbol) => symbolText(symbol) ?? [])
  return (
    <section className="exploration">
      <p>
        地下{position.depth}階 ターン {game.turn}
        {underfoot.length > 0 && `  足元: ${underfoot.join('、')}`}
      </p>
      <div className="field">
        <MapView game={game} tables={tables} size={floor} />
        {isMenuOpen && !props.isPlaying && (
          <div className="dialog">
            {isMeetingFriend ? (
              <FriendlyMenu {...{ session, say: sayOnce }} onCommand={perform} />
            ) : isChoosingWarp ? (
              <WarpMenu {...{ game, say: sayOnce, tables }} onCommand={perform} />
            ) : lockedDoor !== null ? (
              <LockedDoorMenu
                place={`${position.depth}:${position.x},${position.y}`}
                {...{ game, session, say: sayOnce }}
                direction={lockedDoor.direction}
                onCommand={perform}
                onLeave={() => {
                  setDoorAttempt(null)
                }}
              />
            ) : trap !== null ? (
              <DisarmMenu
                {...{ game, session, say: sayOnce }}
                target={trap.target}
                onCommand={perform}
                onLeave={() => {
                  setTrapAttempt(null)
                }}
              />
            ) : isChoosingShooter ? (
              <ShooterMenu
                {...{ game, session, tables, say: sayOnce }}
                last={shooter}
                onChoose={(character) => {
                  setChoosingShooter(false)
                  setShooter(character)
                  setPending('t')
                }}
                onLeave={() => {
                  setChoosingShooter(false)
                }}
              />
            ) : spellStep !== null ? (
              <FieldSpells
                {...{ game, tables, say: sayOnce }}
                step={spellStep}
                last={spellChoice}
                onStep={setSpellStep}
                onPick={(choice) => {
                  setSpellStep(null)
                  setSpellChoice(choice)
                  setPending('z')
                }}
                onLeave={() => {
                  setSpellStep(null)
                }}
              />
            ) : itemStep !== null ? (
              <FieldItems
                {...{ game, tables }}
                step={itemStep}
                last={itemChoice}
                onStep={setItemStep}
                onPick={(choice) => {
                  setItemStep(null)
                  setItemChoice(choice)
                  setPending('a')
                }}
                onLeave={() => {
                  setItemStep(null)
                }}
                onMessage={sayOnce}
              />
            ) : isWielding ? (
              <WeaponMenu
                {...{ game, session, tables }}
                onCommand={(command) => {
                  setWielding(false)
                  perform(command)
                }}
                onLeave={() => {
                  setWielding(false)
                }}
                onMessage={sayOnce}
              />
            ) : isAtChest ? (
              <ChestMenu
                key={`${position.depth}:${position.x},${position.y}`}
                place={`${position.depth}:${position.x},${position.y}`}
                {...{ game, session, say: sayOnce, tables }}
                onCommand={perform}
                onLeave={() => {
                  setArrival(null)
                }}
              />
            ) : (
              <ElevatorMenu
                key={`${position.depth}:${position.x},${position.y}`}
                {...{ game, session, say: sayOnce, initial }}
                depths={elevators.flatMap(({ stops }) => stops.map((stop) => stop.position.depth))}
                onCommand={perform}
                onLeave={() => {
                  setArrival(null)
                }}
              />
            )}
          </div>
        )}
      </div>
      <PartyStatus {...{ game, session, tables }} />
      <Log lines={log} />
      <p className="prompt" aria-live="polite">
        {pending === 't' && archer
          ? `${archer.name}（${missile ? missileLabel(missile, tables) : ''}）: `
          : ''}
        {pending === 'z' && caster && spellChoice
          ? `${caster.name}の ${rowOf(tables.spellLearning.spells, spellChoice.spell).name}（射程 ${session.spellRange(caster)} マス）: `
          : ''}
        {pending === 'a' && user && held
          ? `${user.name}の${itemName(held, tables)}（射程 ${session.itemRange(user, held.id)} マス）: `
          : ''}
        {pending ? PROMPTS[pending] : ''}
      </p>
      <p className="hint">?: コマンドの説明、/: 記号の説明、?*: 全てのヘルプ、Esc: システムメニュー</p>
    </section>
  )
}

interface MenuProps extends Pick<Props, 'game' | 'session'> {
  readonly say: (line: string) => void
  readonly onCommand: (command: Command) => void
}

interface Initial {
  readonly initial: 'leave' | undefined
}

/** 友好的なモンスターへの答え（REQ-131） */
function FriendlyMenu({ session, say, onCommand }: Omit<MenuProps, 'game'>) {
  const items = friendlyItems(session.check)
  const choose = (chosen: string) => {
    const item = items.find(({ id }) => id === chosen)
    if (item) onCommand(item.command)
  }
  return (
    <Menu
      title="友好的なモンスターだ。どうしますか？"
      items={items}
      onChoose={choose}
      onBack={() => {
        choose('leave')
      }}
      onMessage={say}
    />
  )
}

/** エレベーターの行き先（REQ-45, 176） */
function ElevatorMenu({
  game,
  session,
  say,
  depths,
  initial,
  onCommand,
  onLeave,
}: MenuProps & Initial & { readonly depths: readonly number[]; readonly onLeave: () => void }) {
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
      initial={initial}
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

const isAnyoneAble = (items: readonly MenuItem[]) => items.some(({ disabled }) => disabled === undefined)

/** 施錠ドアを開ける手段と、開ける者（REQ-177）。失敗したら、続けて試せるように開いたままにする */
function LockedDoorMenu({
  game,
  session,
  place,
  say,
  direction,
  onCommand,
  onLeave,
}: MenuProps & {
  readonly place: string
  readonly direction: Direction
  readonly onLeave: () => void
}) {
  const [means, setMeans] = useState<'Skill' | 'Desto' | null>(null)
  const trail = useContext(TrailContext)
  // 開き直したときは、先頭から始める
  useEffect(
    () => () => {
      trail.clear()
    },
    [trail],
  )
  const unlockers = unlockerItems(game, direction, session.check)
  const casters = destoItems(game, direction, session.check)
  if (means) {
    const members = means === 'Skill' ? unlockers : casters
    return (
      <Menu
        key="member"
        title={means === 'Skill' ? '誰が鍵を開けますか？' : '誰が DESTO を唱えますか？'}
        items={members}
        onChoose={(id) => {
          const chosen = members.find((item) => item.id === id)
          if (chosen) onCommand(chosen.command)
        }}
        onBack={() => {
          setMeans(null)
        }}
        onMessage={say}
      />
    )
  }
  return (
    <Menu
      key="means"
      name={`door/${place}/${direction}`}
      title="鍵のかかったドア: どうしますか？"
      items={[
        {
          ...{ id: 'skill', key: 't', label: '技能で開ける' },
          disabled: isAnyoneAble(unlockers) ? undefined : NO_UNLOCKER,
        },
        {
          ...{ id: 'desto', key: 'd', label: 'DESTO を唱える' },
          disabled: isAnyoneAble(casters) ? undefined : NO_DESTO,
        },
        { id: 'leave', key: 'q', label: '立ち去る', goesBack: true },
      ]}
      onChoose={(id) => {
        if (id === 'skill') setMeans('Skill')
        if (id === 'desto') setMeans('Desto')
        if (id === 'leave') onLeave()
      }}
      onBack={onLeave}
      onMessage={say}
    />
  )
}

/** 罠を解除する者（REQ-57）。失敗しても作動しなければ、続けて試せるように開いたままにする */
function DisarmMenu({
  game,
  session,
  say,
  target,
  onCommand,
  onLeave,
}: MenuProps & { readonly target: TrapTarget; readonly onLeave: () => void }) {
  const members = disarmerItems(game, target, session.check)
  return (
    <Menu
      title="誰が罠を解除しますか？"
      items={members}
      onChoose={(id) => {
        const chosen = members.find((item) => item.id === id)
        if (chosen) onCommand(chosen.command)
      }}
      onBack={onLeave}
      onMessage={say}
    />
  )
}

/** 撃つか投げる者（REQ-63）。選んだら、続けて方向を待つ */
function ShooterMenu({
  game,
  tables,
  session,
  say,
  last,
  onChoose,
  onLeave,
}: Omit<MenuProps, 'onCommand'> & {
  readonly tables: Tables
  /** 初めに合わせておく者 */
  readonly last: number | null
  readonly onChoose: (character: number) => void
  readonly onLeave: () => void
}) {
  return (
    <Menu
      initial={last === null ? undefined : String(last)}
      title="誰が撃つか、投げますか？"
      items={shooterItems(game, session.check, session.missileOf, tables)}
      onChoose={(id) => {
        onChoose(Number(id))
      }}
      onBack={onLeave}
      onMessage={say}
    />
  )
}

/** 移動画面で唱える者と呪文（REQ-64）。選んだら、続けて方向を待つ */
function FieldSpells({
  game,
  tables,
  say,
  step,
  last,
  onStep,
  onPick,
  onLeave,
}: Pick<Props, 'game' | 'tables'> & {
  readonly say: (line: string) => void
  readonly step: SpellStep
  readonly last: SpellChoice | null
  readonly onStep: (step: SpellStep) => void
  readonly onPick: (choice: SpellChoice) => void
  readonly onLeave: () => void
}) {
  const trail = useContext(TrailContext)
  // 開き直したときは、最後に選んだ呪文から始める
  useEffect(
    () => () => {
      trail.clear()
    },
    [trail],
  )
  return <SpellPicker onMessage={say} onClose={onLeave} {...{ game, tables, step, last, onStep, onPick }} />
}

/** 宝箱にすることと、担当者（REQ-61, 176, 192）。開くまで、続けて試せるように開いたままにする */
function ChestMenu({
  game,
  session,
  tables,
  place,
  say,
  onCommand,
  onLeave,
}: MenuProps & Pick<Props, 'tables'> & { readonly place: string; readonly onLeave: () => void }) {
  const [action, setAction] = useState<ChestAction | null>(null)
  const trail = useContext(TrailContext)
  // 入り直したときは、先頭から始める
  useEffect(
    () => () => {
      trail.clear()
    },
    [trail],
  )
  const chosen = CHEST_ACTIONS.find(({ id }) => id === action)
  if (chosen) {
    const members = chestWorkerItems(game, chosen.id, session.check)
    return (
      <Menu
        key={chosen.id}
        title={chosen.prompt}
        items={members}
        onChoose={(id) => {
          const worker = members.find((item) => item.id === id)
          if (!worker) return
          // 調べた結果を見て、次にすることを選ぶ
          if (chosen.id === 'InspectChest' || chosen.id === 'Calfo') setAction(null)
          onCommand(worker.command)
        }}
        onBack={() => {
          setAction(null)
        }}
        onMessage={say}
      />
    )
  }
  const chest = chestHere(game)
  const isKnown = chest !== undefined && isTrapKnown(chest)
  const problemOf = (id: ChestAction) => {
    if ((id === 'InspectChest' || id === 'Calfo') && isKnown) return disabledBy('TrapKnown')
    const lacksCaster = id === 'Calfo' && !isAnyoneAble(chestWorkerItems(game, id, session.check))
    return lacksCaster ? NO_CALFO : undefined
  }
  return (
    <Menu
      key="action"
      name={`chest/${place}`}
      title={chestTitle(game, tables)}
      items={[
        ...CHEST_ACTIONS.map(({ id, key, label }) => ({
          ...{ id, key, label },
          disabled: problemOf(id),
        })),
        { id: 'leave', key: 'q', label: '立ち去る', goesBack: true },
      ]}
      onChoose={(id) => {
        if (id === 'leave') onLeave()
        else setAction(id)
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
