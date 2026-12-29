import { describe, expect, test } from 'vitest'
import type { Direction } from '../../src/domain/cells.ts'
import type { Command } from '../../src/domain/turn.ts'
import { closesTextField, fieldAction, readKey, type KeyInput } from '../../src/ui/keys.ts'

const input = (key: string, extra: Partial<KeyInput> = {}): KeyInput => ({
  key,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  isComposing: false,
  shiftKey: false,
  repeat: false,
  keyCode: 0,
  inTextField: false,
  ...extra,
})
const read = (key: string, extra: Partial<KeyInput> = {}) => readKey(input(key, extra))

describe('キーの読み取り（docs/design/ui.md の「操作」）', () => {
  test.each(['?', '^', 'H', 'Enter'])('入力された文字 %s をそのまま使う', (key) => {
    expect(read(key)).toEqual({ type: 'Key', key, repeat: false, shift: false })
    expect(read(key, { repeat: true })).toEqual({ type: 'Key', key, repeat: true, shift: false })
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

test.each<[string, Partial<KeyInput>, boolean]>([
  ['Escape', {}, true],
  // 変換の取り消し。Safari は isComposing が false で、keyCode だけで分かる
  ['Escape', { isComposing: true }, false],
  ['Escape', { keyCode: 229 }, false],
  // 前の画面から押し続けた Esc
  ['Escape', { repeat: true }, false],
  ['Enter', {}, false],
  ['a', {}, false],
])('REQ-18: 入力欄を閉じるキーか: %s %o → %s', (key, extra, closes) => {
  expect(closesTextField(input(key, { inTextField: true, ...extra }))).toBe(closes)
})

describe('移動画面のキー', () => {
  const move = (direction: Direction, pickUp = true) => ({
    type: 'Command',
    command: { type: 'Move', direction, pickUp },
  })
  const KEYS: [string, Direction][] = [
    ['h', 'Left'],
    ['j', 'Down'],
    ['k', 'Up'],
    ['l', 'Right'],
    ['y', 'UpLeft'],
    ['u', 'UpRight'],
    ['b', 'DownLeft'],
    ['n', 'DownRight'],
  ]
  test.each(KEYS)('REQ-35, 36, 38: %s は %s へ1マス、大文字は止まるまで、m の後なら拾わない', (key, to) => {
    expect(fieldAction(null, key)).toEqual(move(to))
    expect(fieldAction(null, key.toUpperCase())).toEqual({ type: 'Run', direction: to })
    expect(fieldAction('m', key)).toEqual(move(to, false))
    expect(fieldAction('m', key.toUpperCase())).toEqual({ type: 'Unknown' })
  })
  test.each<[string, Direction]>([
    ['ArrowLeft', 'Left'],
    ['ArrowDown', 'Down'],
    ['ArrowUp', 'Up'],
    ['ArrowRight', 'Right'],
  ])('%s は hjkl と、Shift と一緒なら HJKL と同じ', (key, to) => {
    expect(fieldAction(null, key)).toEqual(move(to))
    expect(fieldAction(null, key, { shift: true })).toEqual({ type: 'Run', direction: to })
    expect(fieldAction('m', key)).toEqual(move(to, false))
    expect(fieldAction('m', key, { shift: true })).toEqual({ type: 'Unknown' })
  })
  test.each<[string, Command]>([
    [',', { type: 'PickUp' }],
    ['>', { type: 'UseStairs', direction: 'Down' }],
    ['<', { type: 'UseStairs', direction: 'Up' }],
    ['.', { type: 'Rest' }],
    ['c', { type: 'EnterCamp' }],
    ['s', { type: 'Search' }],
  ])('REQ-39, 42, 46, 48, 53: %s', (key, command) => {
    // 記号は Shift と一緒に押すことがある
    expect(fieldAction(null, key, { shift: true })).toEqual({ type: 'Command', command })
  })
  test('REQ-38: m に続けて Enter なら、turn だけ進める', () => {
    expect(fieldAction(null, 'm')).toEqual({ type: 'Pending', pending: 'm' })
    expect(fieldAction('m', 'Enter')).toEqual({ type: 'Command', command: { type: 'Wait' } })
  })
  test('REQ-57: ^ に続けて、方向か、足元を表す . を押すと、罠を選ぶ', () => {
    expect(fieldAction(null, '^')).toEqual({ type: 'Pending', pending: '^' })
    expect(fieldAction('^', 'l')).toEqual({ type: 'ChooseTrap', target: 'Right' })
    expect(fieldAction('^', 'b')).toEqual({ type: 'ChooseTrap', target: 'DownLeft' })
    expect(fieldAction('^', 'ArrowUp')).toEqual({ type: 'ChooseTrap', target: 'Up' })
    expect(fieldAction('^', '.')).toEqual({ type: 'ChooseTrap', target: 'Here' })
    for (const key of ['L', 'Enter', '^', 's']) expect(fieldAction('^', key)).toEqual({ type: 'Unknown' })
    expect(fieldAction('^', 'l', { repeat: true })).toEqual({ type: 'Ignored' })
  })
  test('REQ-50: ? と / は、続く文字の説明を求める。?* は全てのヘルプ', () => {
    expect(fieldAction(null, '?')).toEqual({ type: 'Pending', pending: '?' })
    expect(fieldAction(null, '/')).toEqual({ type: 'Pending', pending: '/' })
    expect(fieldAction('?', 'm')).toEqual({ type: 'Describe', what: 'Command', key: 'm' })
    expect(fieldAction('?', '?')).toEqual({ type: 'Describe', what: 'Command', key: '?' })
    expect(fieldAction('?', '*')).toEqual({ type: 'Help' })
    expect(fieldAction('/', '/')).toEqual({ type: 'Describe', what: 'Symbol', key: '/' })
    expect(fieldAction('/', '*')).toEqual({ type: 'Describe', what: 'Symbol', key: '*' })
    expect(fieldAction('/', ' ')).toEqual({ type: 'Describe', what: 'Symbol', key: ' ' })
    // 文字の出ないキー
    expect(fieldAction('/', 'Tab')).toEqual({ type: 'Unknown' })
    expect(fieldAction('?', 'Enter')).toEqual({ type: 'Unknown' })
  })
  test('REQ-63, 65: t は撃つ者を選び、続けて方向を待つ。Enter なら turn だけ進む', () => {
    expect(fieldAction(null, 't')).toEqual({ type: 'ChooseShooter' })
    expect(fieldAction('t', 'l')).toEqual({ type: 'Shoot', direction: 'Right' })
    expect(fieldAction('t', 'ArrowUp')).toEqual({ type: 'Shoot', direction: 'Up' })
    expect(fieldAction('t', 'Enter')).toEqual({ type: 'Command', command: { type: 'Wait' } })
    for (const key of ['L', '.', 't', 's']) expect(fieldAction('t', key)).toEqual({ type: 'Unknown' })
    // 撃つ者を選んだ Enter を押し続けても、撃たずに turn を進めない
    expect(fieldAction('t', 'Enter', { repeat: true })).toEqual({ type: 'Ignored' })
    expect(fieldAction(null, 't', { repeat: true })).toEqual({ type: 'Ignored' })
  })
  test.each(['m', '^', 't', 'z', 'a', '?', '/'] as const)(
    'REQ-178: Esc は、%s の途中なら待つのをやめ、待っていなければシステムメニューを出す',
    (pending) => {
      expect(fieldAction(pending, 'Escape')).toEqual({ type: 'Pending', pending: null })
      expect(fieldAction(null, 'Escape')).toEqual({ type: 'SystemMenu' })
    },
  )
  test('REQ-64, 65: z で唱える者と呪文を選び、続けて方向か Enter を押す', () => {
    expect(fieldAction(null, 'z')).toEqual({ type: 'ChooseSpell' })
    expect(fieldAction('z', 'l')).toEqual({ type: 'Cast', direction: 'Right' })
    expect(fieldAction('z', 'ArrowUp')).toEqual({ type: 'Cast', direction: 'Up' })
    expect(fieldAction('z', 'Enter')).toEqual({ type: 'Command', command: { type: 'Wait' } })
    expect(fieldAction('z', 'z')).toEqual({ type: 'Unknown' })
    expect(fieldAction(null, 'z', { repeat: true })).toEqual({ type: 'Ignored' })
  })
  test('REQ-65, 213: a で使う者と品を選び、続けて方向か Enter を押す', () => {
    expect(fieldAction(null, 'a')).toEqual({ type: 'ChooseItem' })
    expect(fieldAction('a', 'l')).toEqual({ type: 'UseItem', direction: 'Right' })
    expect(fieldAction('a', 'ArrowUp')).toEqual({ type: 'UseItem', direction: 'Up' })
    expect(fieldAction('a', 'Enter')).toEqual({ type: 'Command', command: { type: 'Wait' } })
    expect(fieldAction('a', 'a')).toEqual({ type: 'Unknown' })
    expect(fieldAction('a', 'Enter', { repeat: true })).toEqual({ type: 'Ignored' })
    expect(fieldAction(null, 'a', { repeat: true })).toEqual({ type: 'Ignored' })
  })
  test('REQ-266: w で、武器を持ち替える者を選ぶ。押し続けても繰り返さない', () => {
    expect(fieldAction(null, 'w')).toEqual({ type: 'ChooseWielder' })
    expect(fieldAction(null, 'w', { repeat: true })).toEqual({ type: 'Ignored' })
    expect(fieldAction('t', 'w')).toEqual({ type: 'Unknown' })
  })
  test('REQ-06: 使わないキーは操作にしない。Enter だけでも turn は進まない', () => {
    expect(fieldAction(null, 'Enter')).toEqual({ type: 'Unknown' })
    expect(fieldAction(null, '€')).toEqual({ type: 'Unknown' })
    expect(fieldAction('m', '€')).toEqual({ type: 'Unknown' })
  })
  test('REQ-07: 押し続けて効くのは、移動と休憩だけ。前の画面から押し続けたキーでは始まらない', () => {
    const held = { repeat: true }
    expect(fieldAction(null, 'l', held)).toEqual(move('Right'))
    expect(fieldAction(null, '.', held)).toEqual({ type: 'Command', command: { type: 'Rest' } })
    for (const key of ['L', 'Escape', 'm', '^', '?', 'c', 's', '>', '<', ',']) {
      expect(fieldAction(null, key, held)).toEqual({ type: 'Ignored' })
    }
    // 続きを待っている間は、待ったままにする
    expect(fieldAction('m', 'm', held)).toEqual({ type: 'Ignored' })
    expect(fieldAction('m', 'Enter', held)).toEqual({ type: 'Ignored' })
    expect(fieldAction('?', '?', held)).toEqual({ type: 'Ignored' })
    expect(fieldAction('m', 'l', held)).toEqual({ type: 'Ignored' })
    // 使わないキーは、ブラウザに任せる
    expect(fieldAction(null, 'F5', held)).toEqual({ type: 'Unknown' })
  })
})
