import { readdirSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { listKey } from '../../src/ui/labels.ts'
import { CONFIRM_ITEMS } from '../../src/ui/Menu.tsx'
import { BACK, menuAction, withBack, type MenuItem } from '../../src/ui/menu.ts'

const save: MenuItem = { id: 'save', key: 's', label: 'セーブ', disabled: '街かキャンプでだけ使えます' }
const load: MenuItem = { id: 'load', key: 'o', label: '読み込み' }
const items = [save, load]

// docs/design/ui.md の「街・キャンプ・キャラクターの画面」
test('上下キーで動き、端では反対側に回る', () => {
  expect(menuAction(items, 0, 'ArrowDown')).toEqual({ type: 'Move', cursor: 1 })
  expect(menuAction(items, 1, 'ArrowDown')).toEqual({ type: 'Move', cursor: 0 })
  expect(menuAction(items, 0, 'ArrowUp')).toEqual({ type: 'Move', cursor: 1 })
})
test('Enter と項目のキーで選ぶ', () => {
  expect(menuAction(items, 1, 'Enter')).toEqual({ type: 'Choose', item: load })
  expect(menuAction(items, 0, 'o')).toEqual({ type: 'Choose', item: load })
})
test('REQ-06: 今は選べない項目も選べ、理由を示せるように項目を返す', () => {
  expect(menuAction(items, 0, 'Enter')).toEqual({ type: 'Choose', item: save })
})
test('Esc で1つ戻る。ほかのキーと空のメニューでは何もしない', () => {
  expect(menuAction(items, 0, 'Escape')).toEqual({ type: 'Back' })
  expect(menuAction(items, 0, 'x')).toEqual({ type: 'None' })
  expect(menuAction([], 0, 'Enter')).toEqual({ type: 'None' })
  expect(menuAction([], 0, 'ArrowDown')).toEqual({ type: 'None' })
})
test('REQ-116: 押し続けた Enter や Esc では決定しない。上下キーは続けて動く', () => {
  expect(menuAction(items, 1, 'Enter', true)).toEqual({ type: 'None' })
  expect(menuAction(items, 0, 'o', true)).toEqual({ type: 'None' })
  expect(menuAction(items, 0, 'Escape', true)).toEqual({ type: 'None' })
  expect(menuAction(items, 0, 'ArrowDown', true)).toEqual({ type: 'Move', cursor: 1 })
})

test('左右キーは、今の項目の増減になる。押し続けても効く', () => {
  const items = [
    { id: 'a', key: 'a', label: 'A' },
    { id: 'b', key: 'b', label: 'B' },
  ]
  expect(menuAction(items, 1, 'ArrowRight')).toEqual({ type: 'Adjust', item: items[1], delta: 1 })
  expect(menuAction(items, 1, 'ArrowLeft', true)).toEqual({ type: 'Adjust', item: items[1], delta: -1 })
  expect(menuAction([], 0, 'ArrowLeft')).toEqual({ type: 'None' })
})

test.each([
  ['h', 'ArrowLeft'],
  ['j', 'ArrowDown'],
  ['k', 'ArrowUp'],
  ['l', 'ArrowRight'],
])('%s は %s と同じ。押し続けても効く', (key, arrow) => {
  for (const repeat of [false, true]) {
    const action = menuAction(items, 1, key, repeat)
    expect(action).toEqual(menuAction(items, 1, arrow, repeat))
    expect(action.type).not.toBe('None')
  }
})
test('Esc で戻れるメニューには、最後に「戻る」を置く。戻る先がなければ置かない', () => {
  const [first, second, last, ...rest] = withBack(items, true)
  expect([first, second]).toEqual(items)
  expect(last).toEqual({ id: BACK, key: 'q', label: '戻る' })
  expect(rest).toEqual([])
  expect(withBack([], true).map(({ id }) => id)).toEqual([BACK])
  expect(withBack(items, false)).toEqual(items)
})
test('「いいえ」「立ち去る」など、戻る項目がすでにあれば足さない', () => {
  const leaving = [load, { id: 'leave', key: 'c', label: '出る', goesBack: true }]
  expect(withBack(leaving, true)).toEqual(leaving)
  expect(withBack(CONFIRM_ITEMS, true)).toEqual(CONFIRM_ITEMS)
})
test('一覧のキーは「戻る」の q と重ならない', () => {
  expect(Array.from({ length: 44 }, (_, i) => listKey(i))).not.toContain('q')
})
test('項目を選ぶキーに、カーソルの h j k l を使わない', () => {
  const keys = Array.from({ length: 44 }, (_, i) => listKey(i))
  expect(new Set(keys).size).toBe(44)
  expect(keys.filter((key) => key === '' || 'hjklHJKL'.includes(key))).toEqual([])
  const used = readdirSync('src/ui').filter((file) =>
    /\bkey: '[hjkl]'/.test(readFileSync(`src/ui/${file}`, 'utf8')),
  )
  expect(used).toEqual([])
})
