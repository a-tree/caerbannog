import type { Direction } from '../domain/cells.ts'
import type { TrapTarget } from '../domain/disarm.ts'
import type { Command } from '../domain/turn.ts'

/** KeyboardEvent のうち、判定に使う項目 */
export interface KeyInput {
  readonly key: string
  readonly ctrlKey: boolean
  readonly altKey: boolean
  readonly metaKey: boolean
  readonly isComposing: boolean
  readonly shiftKey: boolean
  /** 押し続けたときの自動反復か */
  readonly repeat: boolean
  /** 非推奨だが、日本語入力の始まりと確定（229）を見分ける方法がほかにない */
  readonly keyCode: number
  /** 名前などの入力欄で押されたか */
  readonly inTextField: boolean
}

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock'])

/** キーの押され方 */
export interface Held {
  /** 押し続けたときの自動反復か */
  readonly repeat: boolean
  readonly shift: boolean
}
export type KeyReading =
  | { readonly type: 'Browser' }
  | { readonly type: 'Ime' }
  | ({ readonly type: 'Key'; readonly key: string } & Held)

/** 修飾キーだけか、一緒に押されたキー。ブラウザに任せる */
export const isModified = ({
  key,
  ctrlKey,
  altKey,
  metaKey,
}: Pick<KeyInput, 'key' | 'ctrlKey' | 'altKey' | 'metaKey'>): boolean =>
  ctrlKey || altKey || metaKey || MODIFIERS.has(key)

const isIme = ({ isComposing, key, keyCode }: KeyInput) => isComposing || key === 'Process' || keyCode === 229

/** 入力欄を閉じる Esc か。変換の取り消しと、前の画面から押し続けた Esc を除く */
export const closesTextField = (event: KeyInput): boolean =>
  event.key === 'Escape' && !isIme(event) && !event.repeat

/** ブラウザに任せるキーか、日本語入力がオンか、入力された文字かを見分ける */
export function readKey(event: KeyInput): KeyReading {
  if (event.inTextField) return { type: 'Browser' }
  if (isIme(event)) return { type: 'Ime' }
  if (isModified(event)) return { type: 'Browser' }
  return { type: 'Key', key: event.key, repeat: event.repeat, shift: event.shiftKey }
}

/** 移動画面で、続きの入力を待っているキー。なければ null */
export type Pending = 'm' | '^' | 't' | 'z' | 'a' | '?' | '/' | null

/** Pending と Ignored のほかは、どれも待ちを終える */
export type FieldAction =
  | { readonly type: 'Command'; readonly command: Command }
  /** 止まる所まで動き続ける（REQ-36） */
  | { readonly type: 'Run'; readonly direction: Direction }
  /** 解除する罠を選んだ。続けて、担当者を選ぶ（REQ-57） */
  | { readonly type: 'ChooseTrap'; readonly target: TrapTarget }
  /** 撃つか投げる者を選ぶ。続けて、方向を待つ（REQ-63） */
  | { readonly type: 'ChooseShooter' }
  | { readonly type: 'Shoot'; readonly direction: Direction }
  /** 唱える者と呪文を選ぶ。続けて、方向を待つ（REQ-64） */
  | { readonly type: 'ChooseSpell' }
  | { readonly type: 'Cast'; readonly direction: Direction }
  /** 使う者と品を選ぶ。続けて、方向を待つ（REQ-213） */
  | { readonly type: 'ChooseItem' }
  | { readonly type: 'UseItem'; readonly direction: Direction }
  /** 武器を持ち替える者を選ぶ。続けて、武器を選ぶ（REQ-266） */
  | { readonly type: 'ChooseWielder' }
  | { readonly type: 'Pending'; readonly pending: Pending }
  /** key の意味を答える（REQ-50, 51） */
  | { readonly type: 'Describe'; readonly what: 'Command' | 'Symbol'; readonly key: string }
  | { readonly type: 'Help' }
  | { readonly type: 'SystemMenu' }
  /** 押し続けても繰り返さないキー。待ちも続ける */
  | { readonly type: 'Ignored' }
  | { readonly type: 'Unknown' }

const DIRECTIONS = new Map<string, Direction>([
  ['h', 'Left'],
  ['j', 'Down'],
  ['k', 'Up'],
  ['l', 'Right'],
  ['y', 'UpLeft'],
  ['u', 'UpRight'],
  ['b', 'DownLeft'],
  ['n', 'DownRight'],
])
const ARROWS = new Map([
  ['ArrowLeft', 'h'],
  ['ArrowDown', 'j'],
  ['ArrowUp', 'k'],
  ['ArrowRight', 'l'],
])
const COMMAND_KEYS = new Map<string, Command>([
  [',', { type: 'PickUp' }],
  ['>', { type: 'UseStairs', direction: 'Down' }],
  ['<', { type: 'UseStairs', direction: 'Up' }],
  ['.', { type: 'Rest' }],
  ['c', { type: 'EnterCamp' }],
  ['s', { type: 'Search' }],
])

const UNKNOWN = { type: 'Unknown' } as const

/** 移動画面のキーと操作の対応 */
export function fieldAction(
  pending: Pending,
  key: string,
  { repeat, shift }: Partial<Held> = {},
): FieldAction {
  if (repeat && pending) return { type: 'Ignored' }
  const arrow = ARROWS.get(key)
  const typed = arrow && shift ? arrow.toUpperCase() : (arrow ?? key)
  // 説明は矢印キーでなく、文字を聞くもの
  const action = pending === '?' || pending === '/' ? describe(pending, key) : operate(pending, typed)
  if (!repeat || action.type === 'Unknown') return action
  return repeats(action) ? action : { type: 'Ignored' }
}

/** 押し続けたときに繰り返すか。大文字の移動は、止まるべき所（REQ-36）を通り過ぎないように繰り返さない */
const repeats = (action: FieldAction): boolean =>
  action.type === 'Command' && (action.command.type === 'Move' || action.command.type === 'Rest')

function operate(pending: Exclude<Pending, '?' | '/'>, key: string): FieldAction {
  if (key === 'Escape') return pending ? { type: 'Pending', pending: null } : { type: 'SystemMenu' }
  const direction = DIRECTIONS.get(key)
  if (pending === '^') {
    const target = key === '.' ? 'Here' : direction
    return target ? { type: 'ChooseTrap', target } : UNKNOWN
  }
  if (pending === 't' && direction) return { type: 'Shoot', direction }
  if (pending === 'z' && direction) return { type: 'Cast', direction }
  if (pending === 'a' && direction) return { type: 'UseItem', direction }
  if (direction) {
    return { type: 'Command', command: { type: 'Move', direction, pickUp: pending !== 'm' } }
  }
  if (pending) return key === 'Enter' ? { type: 'Command', command: { type: 'Wait' } } : UNKNOWN

  if (key === 't') return { type: 'ChooseShooter' }
  if (key === 'z') return { type: 'ChooseSpell' }
  if (key === 'a') return { type: 'ChooseItem' }
  if (key === 'w') return { type: 'ChooseWielder' }
  if (key === 'm' || key === '^' || key === '?' || key === '/') return { type: 'Pending', pending: key }
  const command = COMMAND_KEYS.get(key)
  if (command) return { type: 'Command', command }
  const running = DIRECTIONS.get(key.toLowerCase())
  return running ? { type: 'Run', direction: running } : UNKNOWN
}

function describe(pending: '?' | '/', key: string): FieldAction {
  if (key === 'Escape') return { type: 'Pending', pending: null }
  // Tab や Enter など、文字の出ないキー
  if (key.length !== 1) return UNKNOWN
  if (pending === '?' && key === '*') return { type: 'Help' }
  return { type: 'Describe', what: pending === '?' ? 'Command' : 'Symbol', key }
}
