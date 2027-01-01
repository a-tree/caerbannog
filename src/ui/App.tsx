import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ComponentProps } from 'react'
import type { Session, SessionResult } from '../application/session.ts'
import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import { Camp } from './Camp.tsx'
import { Combat } from './Combat.tsx'
import type { Notice } from './combatNews.ts'
import { nextSeconds, secondsLabel, shiftSeconds, type MessageSeconds } from './messageTime.ts'
import { addLines } from './news.ts'
import { Exploration } from './Exploration.tsx'
import { Help } from './Help.tsx'
import { COMMAND_PAGE } from './helpPages.ts'
import { CONFIRM_ITEMS, Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { CommissionStatus } from './CommissionStatus.tsx'
import { messageOf, saveMessageOf } from './messages.ts'
import { NoticeDialog } from './NoticeDialog.tsx'
import { Town } from './Town.tsx'
import { createTrail, TrailContext } from './trail.ts'

/** 上に重ねて開いている画面 */
type Overlay = 'None' | 'Commission' | 'System' | 'ConfirmNew' | 'ConfirmLoad' | 'SystemHelp' | 'FieldHelp'

/** アプリ全体。どの画面を出すかだけを決め、操作の可否は session に聞く */
export function App({ session, tables }: { readonly session: Session; readonly tables: Tables }) {
  const { game, settings } = useSyncExternalStore(session.subscribe, session.getState)
  const [overlay, setOverlay] = useState<Overlay>('None')
  const [message, setMessage] = useState('')
  /** 移動画面のメッセージ */
  const [log, setLog] = useState<readonly string[]>([])
  /** 読み込みの間は、画面を出さない。終わるまでに別の画面へ進ませないため */
  const [loading, setLoading] = useState(false)
  const [trail] = useState(createTrail)
  const fileInput = useRef<HTMLInputElement>(null)
  const started = game !== null

  // セーブデータはダウンロードしたファイルだけなので、閉じる前に確かめる
  useEffect(() => {
    if (!started) return
    const confirmLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', confirmLeaving)
    return () => {
      window.removeEventListener('beforeunload', confirmLeaving)
    }
  }, [started])

  /** 新しいゲームか読み込みの結果を示す。拒否なら、開いていた画面に留まる */
  const finish = (result: SessionResult) => {
    setMessage(messageOf(result))
    if (result.type === 'Accepted') {
      setLog([])
      trail.clear()
    }
    setOverlay((current) => (result.type === 'Accepted' ? 'None' : current === 'None' ? 'None' : 'System'))
  }
  // ゲームがあるときは、必ず確認の画面で「はい」を選んだ後に来る
  const startNew = () => {
    finish(session.newGame({ confirmed: started }))
  }
  const pickFile = () => fileInput.current?.click()
  const load = async (input: HTMLInputElement) => {
    const file = input.files?.[0]
    if (!file) return
    setMessage('読み込んでいます')
    setLoading(true)
    const result = await session.load(file, { confirmed: started }).finally(() => {
      setLoading(false)
    })
    // 同じファイルをもう一度選べるようにする
    input.value = ''
    finish(result)
  }
  const save = () => {
    setMessage(saveMessageOf(session.save()))
  }

  const setMessageSeconds = (messageSeconds: MessageSeconds) => {
    setMessage(messageOf(session.configure({ messageSeconds })))
  }

  const onBack = () => {
    setMessage('')
    setOverlay(overlay === 'System' ? 'None' : 'System')
  }
  const open = (next: Overlay) => {
    setMessage('')
    setOverlay(next)
  }

  const screen = () => {
    if (!game) {
      return (
        <Menu
          key="title"
          name="title"
          title="始め方を選んでください"
          items={START_ITEMS}
          onChoose={(id) => {
            if (id === 'new') startNew()
            else pickFile()
          }}
          onMessage={setMessage}
        />
      )
    }
    switch (overlay) {
      case 'System':
        return (
          <Menu
            key="system"
            name="system"
            title="システム"
            items={systemItems(game, settings.messageSeconds)}
            onBack={onBack}
            onChoose={(id) => {
              if (id === 'save') save()
              else if (id === 'seconds') setMessageSeconds(nextSeconds(settings.messageSeconds))
              else if (id === 'help') open('SystemHelp')
              else open(id === 'new' ? 'ConfirmNew' : 'ConfirmLoad')
            }}
            onAdjust={(id, delta) => {
              if (id === 'seconds') setMessageSeconds(shiftSeconds(settings.messageSeconds, delta))
            }}
            onMessage={setMessage}
          />
        )
      case 'ConfirmNew':
      case 'ConfirmLoad':
        return (
          <Menu
            key={overlay}
            title="今のゲームは失われます。よろしいですか？"
            items={CONFIRM_ITEMS}
            onBack={onBack}
            onChoose={(id) => {
              if (id === 'no') onBack()
              else if (overlay === 'ConfirmNew') startNew()
              else pickFile()
            }}
            onMessage={setMessage}
          />
        )
      case 'Commission':
        return (
          <CommissionStatus
            {...{ game, tables }}
            onMessage={setMessage}
            onClose={() => {
              open('None')
            }}
          />
        )
      case 'SystemHelp':
        return <Help key={overlay} tables={tables} onMessage={setMessage} onClose={onBack} />
      case 'FieldHelp':
        return (
          <Help
            key={overlay}
            tables={tables}
            start={COMMAND_PAGE}
            onMessage={setMessage}
            onClose={() => {
              open('None')
            }}
          />
        )
      case 'None':
        return (
          <GameScreen
            game={game}
            session={session}
            tables={tables}
            log={log}
            messageSeconds={settings.messageSeconds}
            onLog={setLog}
            onMessage={setMessage}
            onCommission={() => {
              open('Commission')
            }}
            onSystem={() => {
              open('System')
            }}
            onHelp={() => {
              open('FieldHelp')
            }}
          />
        )
    }
  }

  return (
    <main>
      <h1>The Cave of Caerbannog</h1>
      <p role="status">{message}</p>
      <TrailContext value={trail}>{loading ? null : screen()}</TrailContext>
      <input
        ref={fileInput}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(event) => void load(event.currentTarget)}
      />
    </main>
  )
}

const START_ITEMS: readonly MenuItem[] = [
  { id: 'new', key: 'n', label: '新しいゲーム' },
  { id: 'load', key: 'o', label: '読み込み' },
]

function systemItems({ mode }: Game, messageSeconds: MessageSeconds): MenuItem[] {
  const saving: MenuItem = { id: 'save', key: 's', label: 'セーブ' }
  const canSave = mode === 'Town' || mode === 'Camp'
  return [
    canSave ? saving : { ...saving, disabled: 'セーブは街かキャンプでできます' },
    { id: 'load', key: 'o', label: '読み込み' },
    { id: 'new', key: 'n', label: '新しいゲーム' },
    { id: 'seconds', key: 't', label: `メッセージ表示時間: ${secondsLabel(messageSeconds)}（← → で増減）` },
    { id: 'help', key: '?', label: 'ヘルプ' },
  ]
}

interface GameScreenProps {
  readonly game: Game
  readonly session: Session
  readonly tables: Tables
  readonly log: readonly string[]
  readonly messageSeconds: MessageSeconds
  readonly onLog: (log: readonly string[]) => void
  readonly onCommission: () => void
  readonly onSystem: () => void
  readonly onHelp: () => void
  readonly onMessage: (text: string) => void
}

/** 戦闘の行動を、1つずつ見せている途中（REQ-253） */
interface Playback {
  /** ラウンドの前の状態。先に結果が見えないように、見せ終えるまで、この状態の画面を出す */
  readonly before: Game
  readonly actions: readonly Notice[]
  /** 今見せている行動の番号 */
  readonly current: number
  /** 見せ終えたら呼ぶ */
  readonly finish: () => void
}

/** 今の GameMode の画面と、それに重ねるメッセージ表示ダイアログ */
function GameScreen(props: GameScreenProps) {
  const { messageSeconds: seconds } = props
  const [playback, setPlayback] = useState<Playback | null>(null)
  /** まだ示していないこと。先頭から1つずつ出す */
  const [notices, setNotices] = useState<readonly Notice[]>([])
  const callbacks = {
    onNotice: (added: readonly Notice[]) => {
      if (seconds !== 0) setNotices((rest) => [...rest, ...added])
    },
    onPlay: (before: Game, actions: readonly Notice[], finish: () => void) => {
      if (seconds === 0 || actions.length === 0) finish()
      else setPlayback({ before, actions, current: 0, finish })
    },
  }
  const action = playback?.actions[playback.current]
  if (playback && action) {
    const { before, actions, current, finish } = playback
    const end = () => {
      setPlayback(null)
      finish()
    }
    const shown = actions.slice(0, current + 1).flatMap(({ lines }) => lines)
    return (
      <>
        <ModeScreen {...props} {...callbacks} game={before} log={addLines(props.log, shown)} isPlaying />
        <NoticeDialog
          key={`action/${current}`}
          notice={action}
          seconds={seconds}
          onClose={() => {
            if (current + 1 < actions.length) setPlayback({ ...playback, current: current + 1 })
            else end()
          }}
          onSkip={end}
        />
      </>
    )
  }
  const [notice] = notices
  return (
    <>
      <ModeScreen {...props} {...callbacks} isPlaying={false} />
      {notice && (
        <NoticeDialog
          key={`notice/${notices.length}`}
          notice={notice}
          seconds={seconds}
          ignoresDoublePress={notice.ignoresDoublePress === true}
          onClose={() => {
            setNotices(notices.slice(1))
          }}
        />
      )}
    </>
  )
}

type ModeScreenProps = GameScreenProps &
  Pick<ComponentProps<typeof Combat>, 'onNotice' | 'onPlay' | 'isPlaying'>

function ModeScreen(props: ModeScreenProps) {
  const { game } = props
  /** 街、戦闘、キャンプの呪文か品から、移動画面に出たところか */
  const [landed, setLanded] = useState(false)
  const resume = useCallback(() => {
    setLanded(false)
  }, [])
  switch (game.mode) {
    case 'Town':
      return (
        <Town
          {...props}
          onLand={() => {
            setLanded(true)
          }}
        />
      )
    case 'Camp':
      return (
        <Camp
          {...props}
          onLand={() => {
            setLanded(true)
          }}
        />
      )
    case 'Exploration':
      return <Exploration {...props} landed={landed} onResume={resume} />
    case 'Combat':
      return (
        <Combat
          {...props}
          onLeave={() => {
            setLanded(true)
          }}
        />
      )
  }
}
