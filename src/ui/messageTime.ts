import type { Settings } from '../generated/save-data.ts'

/** メッセージ表示ダイアログが消えるまでの秒数。null は無限で、何か押されるまで消えない（REQ-254） */
export type MessageSeconds = Settings['messageSeconds']

/** 選べる順。0 なら、ダイアログを出さない */
const CHOICES: readonly MessageSeconds[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, null]

/** 左右キーで1つずらす。両端では変わらない */
export function shiftSeconds(current: MessageSeconds, delta: 1 | -1): MessageSeconds {
  const next = CHOICES[CHOICES.indexOf(current) + delta]
  return next === undefined ? current : next
}
/** 項目を選んだとき。最後の次は最初に戻る */
export function nextSeconds(current: MessageSeconds): MessageSeconds {
  return current === null ? 0 : shiftSeconds(current, 1)
}

export function secondsLabel(seconds: MessageSeconds): string {
  if (seconds === null) return '無限（何か押すまで消えない）'
  return seconds === 0 ? '0秒（ダイアログを出さない）' : `${seconds}秒`
}
