import { useEffect, useEffectEvent, useRef } from 'react'
import type { Notice } from './combatNews.ts'
import { isModified } from './keys.ts'
import type { MessageSeconds } from './messageTime.ts'

/** 再読み込みなど、ブラウザが使うキー */
const FUNCTION_KEY = /^F\d+$/

/** ダイアログの1行。isLoss は、下がった能力値など、悪いこと */
export type NoticeLine = string | { readonly text: string; readonly isLoss: boolean }

/** 開いてからこの間のキーとクリックは、2度押しとみなす（REQ-255） */
const DOUBLE_PRESS_MS = 300

interface Props {
  readonly notice: Omit<Notice, 'lines'> & { readonly lines: readonly NoticeLine[] }
  /** 何も押されなくても消えるまでの時間。null なら、押されるまで消えない（REQ-254） */
  readonly seconds: MessageSeconds
  readonly onClose: () => void
  /** Esc が押された。省くと、ほかのキーと同じ */
  readonly onSkip?: () => void
  /** 開く前から続いた2度押しやダブルクリックでは閉じない。読む前に消えると困るときに使う */
  readonly ignoresDoublePress?: boolean
}

/** メッセージ表示ダイアログ（REQ-252, 253, 255）。時間がたつか、何か押されたら閉じる。出すたびに key を変える */
export function NoticeDialog(props: Props) {
  const { notice, seconds, onClose, onSkip = onClose, ignoresDoublePress = false } = props
  /** 開いた時刻。まだなら null */
  const openedAt = useRef<number | null>(null)
  useEffect(() => {
    openedAt.current = performance.now()
  }, [])
  const isTooSoon = () =>
    ignoresDoublePress &&
    (openedAt.current === null || performance.now() - openedAt.current < DOUBLE_PRESS_MS)
  /** 時間切れとキーやクリックが重なっても、1回しか閉じない（REQ-07） */
  const isClosed = useRef(false)
  const closeOnce = (then: () => void) => {
    if (isClosed.current) return
    isClosed.current = true
    then()
  }
  const close = useEffectEvent(() => {
    closeOnce(onClose)
  })
  const press = useEffectEvent((key: string) => {
    if (!isTooSoon()) closeOnce(key === 'Escape' ? onSkip : onClose)
  })
  useEffect(() => {
    if (seconds === null) return
    const timer = setTimeout(() => {
      close()
    }, seconds * 1000)
    return () => {
      clearTimeout(timer)
    }
  }, [seconds])
  useEffect(() => {
    // 閉じるためのキーを、下の画面に渡さない（REQ-07）
    const onKeyDown = (event: KeyboardEvent) => {
      if (isModified(event) || FUNCTION_KEY.test(event.key)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      // 歩くキーを押し続けて戦闘に入っても、読む前に閉じない
      if (event.repeat) return
      press(event.key)
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true })
    }
  }, [])
  return (
    <div
      className="notice"
      aria-live="assertive"
      onMouseDown={(event) => {
        event.preventDefault()
      }}
      onClick={({ detail }) => {
        if (isTooSoon() || (ignoresDoublePress && detail > 1)) return
        closeOnce(onClose)
      }}
    >
      <div>
        {notice.title !== undefined && <h2>{notice.title}</h2>}
        {notice.lines.map((line, i) => (
          <p key={i} className={typeof line === 'string' ? undefined : line.isLoss ? 'loss' : undefined}>
            {typeof line === 'string' ? line : line.text}
          </p>
        ))}
      </div>
    </div>
  )
}
