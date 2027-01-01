import { useContext, useEffect, useRef, type ReactNode } from 'react'
import { CURSOR_KEYS } from './menu.ts'
import { IME_MESSAGE, PageTurner, type Pages } from './Menu.tsx'
import { useKeys } from './useKeys.ts'
import { ActiveContext } from './Windows.tsx'

interface Props {
  readonly title: string
  readonly children: ReactNode
  /** 左右キーと矢印のボタンで移る、前後のページ。ページを移ったら、key を変えて開き直す */
  readonly pages?: Pages | undefined
  /** 前後のページから移って来たか。速く続けてクリックした回数だけめくれるようにする */
  readonly turned?: boolean | undefined
  readonly onBack: () => void
  readonly onMessage: (text: string) => void
}

/** 長い文を、スクロールして読む画面 */
export function Reader({ title, children, pages, turned = false, onBack, onMessage }: Props) {
  const isActive = useContext(ActiveContext)
  const book = useRef<HTMLElement>(null)
  const text = useRef<HTMLDivElement>(null)
  // 上に効果が並んで下がはみ出すときも、本文の終わりと「戻る」が見えるようにする
  useEffect(() => {
    book.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  /** この画面で押し直されたか。前の画面から続いた反復で閉じない（REQ-07） */
  const pressed = useRef(false)
  /** この画面でクリックし直されたか。目次のダブルクリックの2回目で、めくらない */
  const clicked = useRef(turned)
  useKeys(
    (typed, { repeat }) => {
      if (!repeat) pressed.current = true
      const element = text.current
      const key = CURSOR_KEYS.get(typed) ?? typed
      const lines = SCROLLS.get(key)
      if (lines !== undefined && element) {
        const lineHeight = parseFloat(getComputedStyle(element).lineHeight)
        if (pressed.current) element.scrollBy(0, lines * lineHeight)
        return true
      }
      if (pages && (key === 'ArrowLeft' || key === 'ArrowRight')) {
        if (!repeat) (key === 'ArrowRight' ? pages.next : pages.previous)?.onTurn()
        return true
      }
      if (['Enter', ' ', 'q', 'Escape'].includes(key)) {
        if (!repeat) onBack()
        return true
      }
      return false
    },
    () => {
      onMessage(IME_MESSAGE)
    },
    isActive,
  )
  return (
    <section
      ref={book}
      className="menu book"
      onClickCapture={(event) => {
        if (event.detail <= 1) clicked.current = true
        if (!clicked.current) event.stopPropagation()
      }}
    >
      <h2>{title}</h2>
      {pages && <PageTurner {...pages} />}
      <div ref={text} className="text">
        {children}
      </div>
      <p className="hint">↑↓（j k）かホイールで続きを読む{pages && '。←→（h l）で前後のページ'}</p>
      <button
        type="button"
        tabIndex={-1}
        onMouseDown={(event) => {
          event.preventDefault()
        }}
        onClick={(event) => {
          // 前の画面から続いたダブルクリックで閉じない
          if (event.detail <= 1) onBack()
        }}
      >
        &gt; q) 戻る
      </button>
    </section>
  )
}
/** スクロールするキーと、動かす行の数 */
const SCROLLS = new Map([
  ['ArrowDown', 1],
  ['ArrowUp', -1],
  ['PageDown', 8],
  ['PageUp', -8],
])
