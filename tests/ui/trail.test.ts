import { expect, test } from 'vitest'
import { createTrail } from '../../src/ui/trail.ts'

// docs/design/ui.md の「街・キャンプ・キャラクターの画面」
test('初めて開いたメニューには、前の位置がない。始める位置を渡すと、戻ったときもそこになる', () => {
  const trail = createTrail()
  expect(trail.cursorOf('街')).toBeUndefined()
  trail.enter('街', 2)
  trail.enter('宿屋')
  expect(['街', '宿屋'].map(trail.cursorOf)).toEqual([2, 0])
})
test('何段戻っても、それぞれのメニューで合わせていた位置から始める', () => {
  const trail = createTrail()
  trail.enter('街')
  trail.point('街', 2)
  trail.enter('宿屋')
  trail.point('宿屋', 1)
  trail.enter('お金')
  trail.enter('宿屋')
  expect(trail.cursorOf('宿屋')).toBe(1)
  trail.enter('街')
  expect(trail.cursorOf('街')).toBe(2)
})
test('戻ったら、その先のメニューの位置は忘れる', () => {
  const trail = createTrail()
  for (const menu of ['街', '宿屋', '部屋']) {
    trail.enter(menu)
    trail.point(menu, 2)
  }
  trail.enter('街')
  expect(['街', '宿屋', '部屋'].map(trail.cursorOf)).toEqual([2, undefined, undefined])
})
test('同じメニューを開いた知らせが2度来ても、位置は変わらない', () => {
  const trail = createTrail()
  trail.enter('街')
  trail.point('街', 2)
  trail.enter('街')
  expect(trail.cursorOf('街')).toBe(2)
})
test('消した後は、前の位置を全て忘れる。開き直すまでは覚えない', () => {
  const trail = createTrail()
  trail.enter('街')
  trail.point('街', 2)
  trail.clear()
  trail.point('街', 1)
  expect(trail.cursorOf('街')).toBeUndefined()
})
