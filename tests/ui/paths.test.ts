import { expect, test } from 'vitest'
import { campSpellPath, membersPath, viewerPath } from '../../src/ui/paths.ts'

// docs/design/ui.md の「仲間を見る」と「呪文を唱える」のウィンドウ

const target = 2
const who = { at: 'Who' }
const sheet = { at: 'Sheet', target }

test('仲間を見る: 行動を先に、品を後に選ぶ。通ってきた画面を、選んだ者と品を保って並べる', () => {
  const item = 30
  const items = [who, sheet, { at: 'Items', target }]
  expect(membersPath({ at: 'Who' })).toEqual([who])
  expect(membersPath({ at: 'Sheet', target })).toEqual([who, sheet])
  expect(membersPath({ at: 'Rename', target })).toEqual([who, sheet, { at: 'Rename', target }])
  expect(membersPath({ at: 'Pick', target, action: 'equip' })).toEqual([
    ...items,
    { at: 'Pick', target, action: 'equip' },
  ])
  for (const [at, action] of [
    ['GiveTo', 'give'],
    ['ConfirmDiscard', 'discard'],
    ['UseOn', 'use'],
    ['UseTo', 'use'],
    ['ConfirmUse', 'use'],
  ] as const) {
    expect(membersPath({ at, target, item })).toEqual([
      ...items,
      { at: 'Pick', target, action },
      { at, target, item },
    ])
  }
  // 呪いを解く巻物は、相手の後に、外す装備を選ぶ（REQ-263）
  const unbind = { at: 'Unbind', target, item, ally: 1 } as const
  expect(membersPath(unbind).map(({ at }) => at)).toEqual([
    ...['Who', 'Sheet', 'Items', 'Pick'],
    ...['UseOn', 'Unbind'],
  ])
})

test('仲間を見る: 呪文は、読むか唱えるかを選んでから、系統を選ぶ', () => {
  const spells = [who, sheet, { at: 'Spells', target }]
  const book = { at: 'Book', target, school: 'Mage' } as const
  expect(membersPath(book)).toEqual([...spells, { at: 'ReadSchool', target }, book])
  const page = { at: 'Page', caster: target, page: 'Priest/1' } as const
  expect(membersPath(page)).toEqual([...spells, { at: 'School', caster: target }, page])
})

test('キャラクターを見る: 読むだけなので、読むか唱えるかは選ばない', () => {
  const book = { at: 'Book', target, school: 'Mage' } as const
  expect(viewerPath(book)).toEqual([who, sheet, { at: 'ReadSchool', target }, book])
})

test('呪文を唱える: 通ってきた画面を、選んだ者と呪文を保って並べる', () => {
  const casting = { caster: 1, page: 'Priest/1', spell: 'dios' }
  const toPage = [who, { at: 'School', caster: 1 }, { at: 'Page', caster: 1, page: 'Priest/1' }]
  expect(campSpellPath({ at: 'Page', caster: 1, page: 'Priest/1' })).toEqual(toPage)
  for (const at of ['Ally', 'Destination'] as const)
    expect(campSpellPath({ at, ...casting })).toEqual([...toPage, { at, ...casting }])
  for (const at of ['Boon', 'Confirm'] as const)
    expect(campSpellPath({ at, ally: 3, ...casting })).toEqual([
      ...toPage,
      { at: 'Ally', ...casting },
      { at, ally: 3, ...casting },
    ])
})
