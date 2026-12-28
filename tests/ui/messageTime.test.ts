import { expect, test } from 'vitest'
import { nextSeconds, secondsLabel, shiftSeconds } from '../../src/ui/messageTime.ts'

test('REQ-254: 左右キーで、0秒から無限まで1つずつ変わり、両端では変わらない', () => {
  expect([shiftSeconds(1, 1), shiftSeconds(1, -1), shiftSeconds(10, 1), shiftSeconds(null, -1)]).toEqual([
    2,
    0,
    null,
    10,
  ])
  expect(shiftSeconds(0, -1)).toBe(0)
  expect(shiftSeconds(null, 1)).toBeNull()
})
test('REQ-254: 選ぶと次の値になり、無限の次は0秒に戻る', () => {
  expect([nextSeconds(1), nextSeconds(10), nextSeconds(null)]).toEqual([2, null, 0])
})
test('REQ-254: 0秒と無限は、意味も示す', () => {
  expect(secondsLabel(3)).toBe('3秒')
  expect(secondsLabel(0)).toContain('出さない')
  expect(secondsLabel(null)).toContain('無限')
})
