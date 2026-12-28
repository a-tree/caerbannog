import { useEffect, useEffectEvent, useRef } from 'react'
import type { Notice } from './combatNews.ts'
import { isModified } from './keys.ts'
import type { MessageSeconds } from './messageTime.ts'

/** 再読み込みなど、ブラウザが使うキー */
const FUNCTION_KEY = /^F\d+$/

interface Props {
  readonly notice: Notice
  /** 何も押されなくても消えるまでの時間。null なら、押されるまで消えない（REQ-254） */
  readonly seconds: MessageSeconds
  readonly onClose: () => void
  /** Esc が押された。省くと、ほかのキーと同じ */
  readonly onSkip?: () => void
}

/** メッセージ表示ダイアログ（REQ-252, 253）。時間がたつか、何か押されたら閉じる。出すたびに key を変える */
export function NoticeDialog({ notice, seconds, onClose, onSkip = onClose }: Props) {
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
  const skip = useEffectEvent(() => {
    closeOnce(onSkip)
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
      if (event.key === 'Escape') skip()
      else close()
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
      onClick={() => {
        closeOnce(onClose)
      }}
    >
      <div>
        {notice.title !== undefined && <h2>{notice.title}</h2>}
        {notice.lines.map((line, i) => (
          <p key={i}>{line}</p>
        ))}
      </div>
    </div>
  )
}
