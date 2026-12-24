import { useContext, useEffect, useRef, useState } from 'react'
import { closesTextField } from './keys.ts'
import { messageOf } from './messages.ts'
import type { TownProps } from './Town.tsx'
import { TrailContext } from './trail.ts'
import { toKeyInput, useKeys } from './useKeys.ts'

interface RenameProps extends Omit<TownProps, 'tables'> {
  readonly name: string
  readonly target: number
  readonly onClose: () => void
}

/** キャラクターの名前を変える（REQ-188）。今の名前から書き直す */
export function Rename({ name, target, game, session, onMessage, onClose }: RenameProps) {
  const nameOf = (from: typeof game | null) => from?.roster.find((c) => c.id === target)?.name ?? ''
  const before = nameOf(game)
  return (
    <NameForm
      name={name}
      title={`${before}: 新しい名前を入れてください（16文字まで）`}
      initial={before}
      onMessage={onMessage}
      onClose={onClose}
      onSubmit={(entered) => {
        const result = session.dispatch({ type: 'RenameCharacter', character: target, name: entered })
        if (result.type === 'Rejected') {
          onMessage(messageOf(result))
          return
        }
        const after = nameOf(session.getState().game)
        onMessage(after === before ? '' : `${before}の名前を${after}に変えました`)
        onClose()
      }}
    />
  )
}

interface NameFormProps {
  /** メニューの name と同じ、画面ごとに違う名前 */
  readonly name: string
  readonly title: string
  readonly initial: string
  readonly onSubmit: (name: string) => void
  readonly onClose: () => void
  readonly onMessage: (text: string) => void
}

/** 名前の入力欄 */
export function NameForm({ name, title, initial, onSubmit, onClose, onMessage }: NameFormProps) {
  const [entered, setEntered] = useState(initial)
  const input = useRef<HTMLInputElement>(null)
  const trail = useContext(TrailContext)
  // 次の画面から戻ったら、次の画面での位置を忘れる
  useEffect(() => {
    trail.enter(name)
  }, [trail, name])
  /** この画面でキーが押し直されたか。前の画面から押し続けたキーを、文字や決定にしない */
  const pressed = useRef(false)
  const close = () => {
    onMessage('')
    onClose()
  }
  // 入力欄の外で押された Esc
  useKeys(
    (key, { repeat }) => {
      if (key !== 'Escape' || repeat) return false
      close()
      return true
    },
    () => undefined,
  )
  return (
    <form
      className="menu"
      onSubmit={(event) => {
        event.preventDefault()
        // 拒否されたら、続けて直せるようにする
        input.current?.focus()
        onSubmit(entered)
      }}
    >
      <h2>{title}</h2>
      <input
        ref={input}
        type="text"
        aria-label="名前"
        autoFocus
        autoComplete="off"
        value={entered}
        onChange={(event) => {
          setEntered(event.target.value)
        }}
        onKeyDown={({ nativeEvent }) => {
          if (!nativeEvent.repeat) pressed.current = true
          if (!pressed.current) nativeEvent.preventDefault()
          else if (closesTextField(toKeyInput(nativeEvent))) close()
        }}
      />
      <button type="submit">決定（Enter）</button>
      <button type="button" onClick={close}>
        やめる（Esc）
      </button>
    </form>
  )
}
