import { describe, expect, test } from 'vitest'
import { fieldAction, readKey } from '../../src/ui/keys.ts'

const read = (key: string, extra = {}) =>
  readKey({
    ...{
      key,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      isComposing: false,
      repeat: false,
      keyCode: 0,
      inTextField: false,
    },
    ...extra,
  })

describe('キーの読み取り（docs/design/ui.md の「操作」）', () => {
  test.each(['?', '^', 'H', 'Enter'])('入力された文字 %s をそのまま使う', (key) => {
    expect(read(key)).toEqual({ type: 'Key', key, repeat: false })
    expect(read(key, { repeat: true })).toEqual({ type: 'Key', key, repeat: true })
  })
  test.each(['ctrlKey', 'altKey', 'metaKey'])('%s と一緒に押されたキーは、ブラウザに任せる', (modifier) => {
    expect(read('s', { [modifier]: true })).toEqual({ type: 'Browser' })
  })
  test.each(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'])('%s だけなら何もしない', (key) => {
    expect(read(key)).toEqual({ type: 'Browser' })
  })
  test.each([
    ['Process', {}],
    ['h', { isComposing: true }],
    ['h', { keyCode: 229 }],
  ])('日本語入力がオンなのを見分ける: %s %o', (key, extra) => {
    expect(read(key, extra)).toEqual({ type: 'Ime' })
  })
})

test('REQ-18: 名前などの入力欄で押されたキーは、日本語の変換中でもブラウザに任せる', () => {
  expect(read('n', { inTextField: true })).toEqual({ type: 'Browser' })
  expect(read('Process', { inTextField: true, isComposing: true })).toEqual({ type: 'Browser' })
})

describe('移動画面のキー', () => {
  test('REQ-38: m に続けて Enter なら、turn だけ進める', () => {
    expect(fieldAction(null, 'm')).toEqual({ type: 'Pending', pending: 'm' })
    expect(fieldAction('m', 'Enter')).toEqual({ type: 'Command', command: { type: 'Wait' } })
  })
  test('REQ-178: Esc は、選んでいる途中なら最初に戻り、最初ならシステムメニューを出す', () => {
    expect(fieldAction('m', 'Escape')).toEqual({ type: 'Pending', pending: null })
    expect(fieldAction(null, 'Escape')).toEqual({ type: 'SystemMenu' })
  })
  test('REQ-06: 使わないキーは操作にしない。Enter だけでも turn は進まない', () => {
    expect(fieldAction(null, 'Enter')).toEqual({ type: 'Unknown' })
    expect(fieldAction(null, '€')).toEqual({ type: 'Unknown' })
    expect(fieldAction('m', '€')).toEqual({ type: 'Unknown' })
  })
})
