import { expect, test } from 'vitest'
import { pickNext } from '../../src/ui/order.ts'

// docs/design/ui.md の「並べ替え」
test('先頭から1人ずつ選び、残りが1人になったら自動で決まる', () => {
  expect(pickNext([1, 2, 3], [], 3)).toEqual({ picked: [3], order: null })
  expect(pickNext([1, 2, 3], [3], 1)).toEqual({ picked: [3, 1], order: [3, 1, 2] })
})
test('2人なら、1人選べば決まる', () => {
  expect(pickNext([1, 2], [], 2)).toEqual({ picked: [2], order: [2, 1] })
})
