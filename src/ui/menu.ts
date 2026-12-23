export interface MenuItem {
  readonly id: string
  readonly key: string
  readonly label: string
  /** 今は選べない理由。選べるなら undefined */
  readonly disabled?: string | undefined
}

export type MenuAction =
  | { readonly type: 'Move'; readonly cursor: number }
  | { readonly type: 'Choose'; readonly item: MenuItem }
  | { readonly type: 'Back' }
  /** 左右キー。数を増減する項目に使う */
  | { readonly type: 'Adjust'; readonly item: MenuItem; readonly delta: 1 | -1 }
  | { readonly type: 'None' }

/** 縦に並んだメニューのキー操作。押し続けて次の画面まで決定しないよう、自動反復は上下だけに効く */
export function menuAction(
  items: readonly MenuItem[],
  cursor: number,
  key: string,
  repeat = false,
): MenuAction {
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
