import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Session, SessionResult } from '../application/session.ts'
import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import { fieldAction, type Pending } from './keys.ts'
import { IME_MESSAGE, Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { messageOf, saveMessageOf } from './messages.ts'
import { Town } from './Town.tsx'
import { useKeys } from './useKeys.ts'

/** 上に重ねて開いている画面 */
type Overlay = 'None' | 'System' | 'ConfirmNew' | 'ConfirmLoad'

/** アプリ全体。どの画面を出すかだけを決め、操作の可否は session に聞く */
export function App({ session, tables }: { readonly session: Session; readonly tables: Tables }) {
  const { game } = useSyncExternalStore(session.subscribe, session.getState)
  const [overlay, setOverlay] = useState<Overlay>('None')
  const [message, setMessage] = useState('')
  /** 読み込みの間は、画面を出さない。終わるまでに別の画面へ進ませないため */
  const [loading, setLoading] = useState(false)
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
            title="システム"
            items={systemItems(game)}
            onBack={onBack}
            onChoose={(id) => {
              if (id === 'save') save()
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
      case 'None':
        return (
          <GameScreen
            game={game}
            session={session}
            tables={tables}
            onMessage={setMessage}
            onSystem={() => {
              open('System')
            }}
          />
        )
    }
  }

  return (
    <main>
      <h1>The Cave of Caerbannog</h1>
      <p role="status">{message}</p>
      {loading ? null : screen()}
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
  { id: 'load', key: 'l', label: '読み込み' },
]
// 押し間違いで失わないように、「いいえ」を最初に選んでおく
const CONFIRM_ITEMS: readonly MenuItem[] = [
  { id: 'no', key: 'n', label: 'いいえ' },
  { id: 'yes', key: 'y', label: 'はい' },
]

function systemItems({ mode }: Game): MenuItem[] {
  const saving: MenuItem = { id: 'save', key: 's', label: 'セーブ' }
  const canSave = mode === 'Town' || mode === 'Camp'
  return [
    canSave ? saving : { ...saving, disabled: 'セーブは街かキャンプでできます' },
    { id: 'load', key: 'l', label: '読み込み' },
    { id: 'new', key: 'n', label: '新しいゲーム' },
  ]
}

interface GameScreenProps {
  readonly game: Game
  readonly session: Session
  readonly tables: Tables
  readonly onSystem: () => void
  readonly onMessage: (text: string) => void
}

/** 今の GameMode の画面。街のほかの中身は Issue #8 以降で作る */
function GameScreen({ game, session, tables, onSystem, onMessage }: GameScreenProps) {
  switch (game.mode) {
    case 'Town':
      return <Town game={game} session={session} tables={tables} onSystem={onSystem} onMessage={onMessage} />
    case 'Camp': {
      const leave = () => {
        onMessage(messageOf(session.dispatch({ type: 'LeaveCamp' })))
      }
      return (
        <Menu
          key="camp"
          title="キャンプ"
          items={[{ id: 'leave', key: 'c', label: 'キャンプを出る' }, SYSTEM]}
          onBack={leave}
          onChoose={(id) => {
            if (id === 'leave') leave()
            else onSystem()
          }}
          onMessage={onMessage}
        />
      )
    }
    case 'Exploration':
    case 'Combat':
      return <Field game={game} session={session} onSystem={onSystem} onMessage={onMessage} />
  }
}
const SYSTEM: MenuItem = { id: 'system', key: 's', label: 'システム' }

function Field({ game, session, onSystem, onMessage }: Omit<GameScreenProps, 'tables'>) {
  const [pending, setPending] = useState<Pending>(null)
  useKeys(
    (key) => {
      const action = fieldAction(pending, key)
      setPending(action.type === 'Pending' ? action.pending : null)
      if (action.type === 'SystemMenu') onSystem()
      if (action.type === 'Command') onMessage(messageOf(session.dispatch(action.command)))
      return action.type !== 'Unknown'
    },
    () => {
      onMessage(IME_MESSAGE)
    },
  )
  return (
    <section>
      <p>
        地下{game.party.position?.depth}階 ターン {game.turn}
      </p>
      <p>{pending ? `${pending}: 方向か Enter` : 'Esc: システムメニュー'}</p>
    </section>
  )
}
