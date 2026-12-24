import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Session, SessionResult } from '../application/session.ts'
import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import { Exploration } from './Exploration.tsx'
import { Help } from './Help.tsx'
import { CONFIRM_ITEMS, Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { messageOf, saveMessageOf } from './messages.ts'
import { Scenario } from './Scenario.tsx'
import { Town } from './Town.tsx'
import { createTrail, TrailContext } from './trail.ts'

/** 上に重ねて開いている画面 */
type Overlay = 'None' | 'Scenario' | 'System' | 'ConfirmNew' | 'ConfirmLoad' | 'SystemHelp' | 'FieldHelp'

/** アプリ全体。どの画面を出すかだけを決め、操作の可否は session に聞く */
export function App({ session, tables }: { readonly session: Session; readonly tables: Tables }) {
  const { game } = useSyncExternalStore(session.subscribe, session.getState)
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
            items={systemItems(game)}
            onBack={onBack}
            onChoose={(id) => {
              if (id === 'save') save()
              else if (id === 'help') open('SystemHelp')
              else open(id === 'new' ? 'ConfirmNew' : 'ConfirmLoad')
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
      case 'Scenario':
        return (
          <Scenario
            {...{ game, session, tables }}
            onMessage={setMessage}
            onClose={() => {
              open('None')
            }}
          />
        )
      case 'SystemHelp':
        return <Help onClose={onBack} />
      case 'FieldHelp':
        return (
          <Help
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
            onLog={setLog}
            onMessage={setMessage}
            onScenario={() => {
              open('Scenario')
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

function systemItems({ mode }: Game): MenuItem[] {
  const saving: MenuItem = { id: 'save', key: 's', label: 'セーブ' }
  const canSave = mode === 'Town' || mode === 'Camp'
  return [
    canSave ? saving : { ...saving, disabled: 'セーブは街かキャンプでできます' },
    { id: 'load', key: 'o', label: '読み込み' },
    { id: 'new', key: 'n', label: '新しいゲーム' },
    { id: 'help', key: '?', label: 'ヘルプ' },
  ]
}

interface GameScreenProps {
  readonly game: Game
  readonly session: Session
  readonly tables: Tables
  readonly log: readonly string[]
  readonly onLog: (log: readonly string[]) => void
  readonly onScenario: () => void
  readonly onSystem: () => void
  readonly onHelp: () => void
  readonly onMessage: (text: string) => void
}

/** 今の GameMode の画面。キャンプの残りは Issue #8、戦闘は Issue #10 で作る */
function GameScreen(props: GameScreenProps) {
  const { game, session, tables, onScenario, onSystem, onMessage } = props
  switch (game.mode) {
    case 'Town':
      return <Town {...{ game, session, tables, onScenario, onSystem, onMessage }} />
    case 'Camp': {
      const leave = () => {
        onMessage(messageOf(session.dispatch({ type: 'LeaveCamp' })))
      }
      return (
        <Menu
          key="camp"
          name="camp"
          title="キャンプ"
          items={[{ id: 'leave', key: 'c', label: 'キャンプを出る', goesBack: true }, SCENARIO, SYSTEM]}
          onBack={leave}
          onChoose={(id) => {
            if (id === 'leave') leave()
            else if (id === 'scenario') onScenario()
            else onSystem()
          }}
          onMessage={onMessage}
        />
      )
    }
    case 'Exploration':
    case 'Combat':
      return <Exploration {...props} />
  }
}
const SCENARIO: MenuItem = { id: 'scenario', key: 'n', label: 'シナリオ' }
const SYSTEM: MenuItem = { id: 'system', key: 's', label: 'システム' }
