export interface MenuItem<Id extends string = string> {
  readonly id: Id
  readonly key: string
  readonly label: string
  /** この項目の上に出す見出し */
  readonly heading?: string | undefined
  /** 今は選べない理由。選べるなら undefined */
  readonly disabled?: string | undefined
  /** Esc と同じように、前に戻る項目か。あれば「戻る」を足さない */
  readonly goesBack?: boolean
}

export const BACK = 'menu/back'
/** Esc で戻れるメニューの最後に「戻る」を足す */
export function withBack<Id extends string>(
  items: readonly MenuItem<Id>[],
  canGoBack: boolean,
): readonly MenuItem<Id | typeof BACK>[] {
  if (!canGoBack || items.some(({ goesBack }) => goesBack)) return items
  return [...items, { id: BACK, key: 'q', label: '戻る' }]
}

/** 初めに合わせる項目。選べる先頭の項目 */
export const firstEnabled = <Id extends string>(items: readonly MenuItem<Id>[]): Id | undefined =>
  items.find(({ disabled }) => disabled === undefined)?.id

export type MenuAction<Id extends string = string> =
  | { readonly type: 'Move'; readonly cursor: number }
  | { readonly type: 'Choose'; readonly item: MenuItem<Id> }
  | { readonly type: 'Back' }
  /** 左右キー。数を増減する項目に使う */
  | { readonly type: 'Adjust'; readonly item: MenuItem<Id>; readonly delta: 1 | -1 }
  | { readonly type: 'None' }

/** カーソルを動かす、vi と同じキー。項目を選ぶキーには使えない */
export const CURSOR_KEYS: ReadonlyMap<string, string> = new Map([
  ['h', 'ArrowLeft'],
  ['j', 'ArrowDown'],
  ['k', 'ArrowUp'],
  ['l', 'ArrowRight'],
])

/** 縦に並んだメニューのキー操作。押し続けて次の画面まで決定しないよう、自動反復はカーソルのキーだけに効く */
export function menuAction<Id extends string>(
  items: readonly MenuItem<Id>[],
  cursor: number,
  typed: string,
  repeat = false,
): MenuAction<Id> {
  const key = CURSOR_KEYS.get(typed) ?? typed
  const count = items.length
  if (count > 0 && key === 'ArrowDown') return { type: 'Move', cursor: (cursor + 1) % count }
  if (count > 0 && key === 'ArrowUp') return { type: 'Move', cursor: (cursor + count - 1) % count }
  const current = items[cursor]
  if (current && (key === 'ArrowRight' || key === 'ArrowLeft')) {
    return { type: 'Adjust', item: current, delta: key === 'ArrowRight' ? 1 : -1 }
  }
  if (repeat) return { type: 'None' }
  if (key === 'Escape') return { type: 'Back' }
  const item = key === 'Enter' ? current : items.find((candidate) => candidate.key === key)
  return item ? { type: 'Choose', item } : { type: 'None' }
}
