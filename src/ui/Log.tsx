import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { hiddenParts } from './scroll.ts'

/** 移動画面と戦闘画面のメッセージ。lines に新しい配列が来たら、中身が同じでも最新の行に戻る（docs/design/ui.md） */
export function Log({ lines }: { readonly lines: readonly string[] }) {
  const list = useRef<HTMLDivElement>(null)
  // 値が変わらないスクロールでは描き直さないように、2つに分ける
  const [hasAbove, setHasAbove] = useState(false)
  const [hasBelow, setHasBelow] = useState(false)

  /** 最新の行を見ているか */
  const isLatest = useRef(true)

  const update = (element: HTMLElement) => {
    const { above, below } = hiddenParts(element)
    setHasAbove(above)
    setHasBelow(below)
    isLatest.current = !below
  }

  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight
    isLatest.current = true
  }, [lines])
  // 戦闘画面では、上の表示が増えると欄が縮む。最新の行を見ていたなら、見えるままにする。
  // 伸び縮みだけでは scroll が起きないことがあるので、ここでも位置を調べ直す
  useEffect(() => {
    const element = list.current
    if (!element) return
    const observer = new ResizeObserver(() => {
      if (isLatest.current) element.scrollTop = element.scrollHeight
      update(element)
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [])

  const scroll = (direction: -1 | 1) => {
    const element = list.current
    if (!element) return
    // 読んだ所が分かるように、1行は重ねる
    const page = element.clientHeight - parseFloat(getComputedStyle(element).lineHeight)
    element.scrollBy(0, direction * page)
  }
  return (
    <div className="log">
      <div
        ref={list}
        className="lines"
        role="log"
        onScroll={({ currentTarget }) => {
          update(currentTarget)
        }}
      >
        {lines.map((line, i) => (
          <p key={i}>{line}</p>
        ))}
      </div>
      <div className="arrows">
        <Arrow
          symbol="↑"
          label="前のメッセージ"
          enabled={hasAbove}
          onClick={() => {
            scroll(-1)
          }}
        />
        <Arrow
          symbol="↓"
          label="次のメッセージ"
          enabled={hasBelow}
          onClick={() => {
            scroll(1)
          }}
        />
      </div>
    </div>
  )
}

interface ArrowProps {
  readonly symbol: string
  readonly label: string
  readonly enabled: boolean
  readonly onClick: () => void
}

function Arrow({ symbol, label, enabled, onClick }: ArrowProps) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      aria-disabled={!enabled}
      onMouseDown={(event) => {
        // フォーカスを移さない。その後の Enter や Space で押されるのを防ぐ
        event.preventDefault()
      }}
      onClick={onClick}
    >
      {symbol}
    </button>
  )
}
