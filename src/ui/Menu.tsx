import { useContext, useEffect, useRef, useState } from 'react'
import { BACK, menuAction, withBack, type MenuItem } from './menu.ts'
import { TrailContext } from './trail.ts'
import { useKeys } from './useKeys.ts'
import { ActiveContext } from './Windows.tsx'

interface Props<Id extends string> {
  /** 戻ったときに前の位置から始めるための、画面ごとに違う名前。省くと、いつも先頭から始める */
  readonly name?: string
  /** 初めて開いたときに合わせておく項目。省くと先頭 */
  readonly initial?: Id | typeof BACK | undefined
  /** 省くと、見出しを出さない */
  readonly title?: string | undefined
  readonly items: readonly MenuItem<Id>[]
  readonly onChoose: (id: Id) => void
  /** 左右キーで増減したとき。使わないメニューでは省く */
  readonly onAdjust?: ((id: Id, delta: 1 | -1) => void) | undefined
  /** 左右キーと矢印のボタンで、同じ画面の前後のページに移る */
  readonly pages?: Pages | undefined
  /** Esc と「戻る」で呼ぶ。省くと、戻れないメニューになる */
  readonly onBack?: (() => void) | undefined
  /** 選べない理由などを示す */
  readonly onMessage: (text: string) => void
}

export interface Page {
  readonly label: string
  readonly onTurn: () => void
}
/** 前後のページ。端なら undefined */
export interface Pages {
  readonly previous: Page | undefined
  readonly next: Page | undefined
}

/** 縦に並んだメニュー。キー、上下キーと Enter、クリックで選ぶ（docs/design/ui.md） */
export function Menu<Id extends string>(props: Props<Id>) {
  const { name, initial, title, onChoose, onAdjust, pages, onBack, onMessage } = props
  const items = withBack(props.items, onBack !== undefined)
  const trail = useContext(TrailContext)
  const isActive = useContext(ActiveContext)
  const [start] = useState(() => {
    const first = Math.max(
      0,
      items.findIndex(({ id }) => id === initial),
    )
    return name === undefined ? first : (trail.cursorOf(name) ?? first)
  })
  const [selected, setCursor] = useState(start)
  useEffect(() => {
    // 奥のウィンドウは、位置を示すだけ
    if (isActive && name !== undefined) trail.enter(name, start)
  }, [trail, name, start, isActive])
  const remember = (index: number) => {
    if (name !== undefined) trail.point(name, index)
  }
  // 項目が減っても、範囲の外を指さないようにする
  const cursor = Math.max(0, Math.min(selected, items.length - 1))
  const list = useRef<HTMLUListElement>(null)
  /** この画面で押し直されたか。前の画面から続いた反復やダブルクリックで、動いたり選んだりしない（REQ-07） */
  const pressed = useRef(false)
  const clicked = useRef(false)
  // 上下キーで選んだ項目が画面の外なら、見えるところまで動かす
  useEffect(() => {
    if (isActive) list.current?.children[cursor]?.scrollIntoView({ block: 'nearest' })
  }, [cursor, isActive])
  const choose = (item: (typeof items)[number]) => {
    // 項目のキーで選んでも、今のカーソルは動かさない。+ で増やした後の Enter が「増やす」になるのを防ぐ
    remember(items.indexOf(item))
    if (item.disabled !== undefined) onMessage(item.disabled)
    else if (item.id === BACK) onBack?.()
    // BACK のほかは、渡された項目の ID
    else onChoose(item.id)
  }
  useKeys(
    (key, { repeat }) => {
      if (!repeat) pressed.current = true
      if (!pressed.current) return true
      const action = menuAction(items, cursor, key, repeat)
      if (action.type === 'Move') {
        setCursor(action.cursor)
        remember(action.cursor)
      }
      if (action.type === 'Choose') choose(action.item)
      if (action.type === 'Back') onBack?.()
      if (action.type === 'Adjust' && pages) {
        // 「戻る」に合わせていても、めくれる
        ;(action.delta === 1 ? pages.next : pages.previous)?.onTurn()
      } else if (action.type === 'Adjust') {
        remember(cursor)
        if (action.item.id !== BACK) onAdjust?.(action.item.id, action.delta)
      }
      // 反復の Enter や Space を見逃すと、ブラウザがボタンを押したことにしてしまう
      return action.type !== 'None' || key === 'Enter' || key === ' '
    },
    () => {
      onMessage(IME_MESSAGE)
    },
    isActive,
  )
  return (
    <section className="menu">
      {title !== undefined && <h2>{title}</h2>}
      {pages && <PageTurner {...pages} />}
      <ul ref={list}>
        {items.map((item, index) => (
          <li key={item.id}>
            {item.heading !== undefined && <h3>{item.heading}</h3>}
            <button
              type="button"
              tabIndex={-1}
              aria-disabled={item.disabled !== undefined}
              aria-current={index === cursor}
              onMouseDown={(event) => {
                // クリックでフォーカスを移さない。カーソルと違う項目が選ばれるのを防ぐ
                event.preventDefault()
              }}
              onClick={(event) => {
                if (event.detail <= 1) clicked.current = true
                if (!clicked.current) return
                setCursor(index)
                choose(item)
              }}
            >
              {index === cursor ? '>' : ' '} {item.key}) {item.label}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** 前後のページに移るボタン */
export function PageTurner({ previous, next }: Pages) {
  return (
    <p className="pages">
      <PageButton page={previous} before="← " />
      <PageButton page={next} after=" →" />
    </p>
  )
}

interface PageButtonProps {
  readonly page: Page | undefined
  readonly before?: string
  readonly after?: string
}
/** 失うものはないので、速く続けてクリックしても、その回数だけめくる */
function PageButton({ page, before = '', after = '' }: PageButtonProps) {
  return (
    <button
      type="button"
      tabIndex={-1}
      disabled={!page}
      onMouseDown={(event) => {
        event.preventDefault()
      }}
      onClick={page?.onTurn}
    >
      {page && `${before}${page.label}${after}`}
    </button>
  )
}

export const IME_MESSAGE = '日本語入力がオンです。オフにしてください'

/** 確認の答え。押し間違いで失わないように、「いいえ」を最初に選んでおく */
export const CONFIRM_ITEMS: readonly MenuItem<'no' | 'yes'>[] = [
  { id: 'no', key: 'n', label: 'いいえ', goesBack: true },
  { id: 'yes', key: 'y', label: 'はい' },
]
