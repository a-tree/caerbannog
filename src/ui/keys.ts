import type { Command } from '../domain/turn.ts'

/** KeyboardEvent のうち、判定に使う項目 */
export interface KeyInput {
  readonly key: string
  readonly ctrlKey: boolean
  readonly altKey: boolean
  readonly metaKey: boolean
  readonly isComposing: boolean
  /** 押し続けたときの自動反復か */
  readonly repeat: boolean
  /** 非推奨だが、日本語入力の始まりと確定（229）を見分ける方法がほかにない */
  readonly keyCode: number
  /** 名前などの入力欄で押されたか */
  readonly inTextField: boolean
}

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock'])

export type KeyReading =
  | { readonly type: 'Browser' }
  | { readonly type: 'Ime' }
  | { readonly type: 'Key'; readonly key: string; readonly repeat: boolean }

/** ブラウザに任せるキーか、日本語入力がオンか、入力された文字かを見分ける */
export function readKey(event: KeyInput): KeyReading {
  if (event.inTextField) return { type: 'Browser' }
  if (event.isComposing || event.key === 'Process' || event.keyCode === 229) return { type: 'Ime' }
  if (event.ctrlKey || event.altKey || event.metaKey || MODIFIERS.has(event.key)) return { type: 'Browser' }
  return { type: 'Key', key: event.key, repeat: event.repeat }
}

/** 移動画面で、続きの入力を待っているキー。なければ null */
export type Pending = 'm' | null

/** Pending のほかは、どれも待ちを終える */
export type FieldAction =
  | { readonly type: 'Command'; readonly command: Command }
  | { readonly type: 'Pending'; readonly pending: Pending }
  | { readonly type: 'SystemMenu' }
  | { readonly type: 'Unknown' }

/** 移動画面のキーと操作の対応 */
export function fieldAction(pending: Pending, key: string): FieldAction {
  if (key === 'Escape') return pending ? { type: 'Pending', pending: null } : { type: 'SystemMenu' }
  if (pending === 'm') {
    return key === 'Enter' ? { type: 'Command', command: { type: 'Wait' } } : { type: 'Unknown' }
  }
  return key === 'm' ? { type: 'Pending', pending: 'm' } : { type: 'Unknown' }
}
