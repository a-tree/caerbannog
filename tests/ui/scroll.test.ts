import { expect, test } from 'vitest'
import { hiddenParts } from '../../src/ui/scroll.ts'

test.each([
  ['全て見えている', 0, 192, { above: false, below: false }],
  ['欄が縮み、下が隠れた', 0, 120, { above: false, below: true }],
  ['途中', 24, 120, { above: true, below: true }],
  ['最新の行。拡大表示の端数は無視する', 71.5, 120, { above: true, below: false }],
])('%s', (_, scrollTop, clientHeight, expected) => {
  expect(hiddenParts({ scrollTop, scrollHeight: 192, clientHeight })).toEqual(expected)
})
