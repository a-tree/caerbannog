import { useEffect, useEffectEvent } from 'react'
import type { Notice } from './combatNews.ts'

/** 何も押されなくても消えるまでの時間 */
const NOTICE_MS = 1000
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'])

/** メッセージ表示ダイアログ（REQ-252）。時間がたつか、何か押されたら閉じる。出すたびに key を変える */
export function NoticeDialog({ notice, onClose }: { readonly notice: Notice; readonly onClose: () => void }) {
  const close = useEffectEvent(onClose)
  useEffect(() => {
    const timer = setTimeout(() => {
      close()
    }, NOTICE_MS)
    // 閉じるためのキーを、下の画面に渡さない（REQ-07）
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey || MODIFIERS.has(event.key)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      // 歩くキーを押し続けて戦闘に入っても、読む前に閉じない
      if (!event.repeat) close()
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => {
      clearTimeout(timer)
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
      onClick={onClose}
    >
      <div>
        <h2>{notice.title}</h2>
        {notice.lines.map((line, i) => (
          <p key={i}>{line}</p>
        ))}
      </div>
    </div>
  )
}
