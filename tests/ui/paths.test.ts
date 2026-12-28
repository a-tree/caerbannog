import { expect, test } from 'vitest'
import { campSpellPath, membersPath } from '../../src/ui/paths.ts'

// docs/design/ui.md の「仲間を見る」と「呪文を唱える」のウィンドウ

test('仲間を見る: 通ってきた画面を、選んだ者と品を保って並べる', () => {
  const [target, item] = [2, 30]
  const who = { at: 'Who' }
  const sheet = { at: 'Sheet', target }
  expect(membersPath({ at: 'Who' })).toEqual([who])
  expect(membersPath({ at: 'Sheet', target })).toEqual([who, sheet])
  expect(membersPath({ at: 'Rename', target })).toEqual([who, sheet, { at: 'Rename', target }])
  for (const at of ['GiveTo', 'ConfirmDiscard', 'UseOn', 'UseTo', 'ConfirmUse'] as const) {
    expect(membersPath({ at, target, item })).toEqual([
      who,
      sheet,
      { at: 'Item', target, item },
      { at, target, item },
    ])
  }
  // 呪いを解く巻物は、相手の後に、外す装備を選ぶ（REQ-263）
  const unbind = { at: 'Unbind', target, item, ally: 1 } as const
  expect(membersPath(unbind).map(({ at }) => at)).toEqual(['Who', 'Sheet', 'Item', 'UseOn', 'Unbind'])
})

test('呪文を唱える: 通ってきた画面を、選んだ者と呪文を保って並べる', () => {
  const casting = { caster: 1, page: 'Priest/1', spell: 'dios' }
  const toSpell = [{ at: 'Who' }, { at: 'Level', caster: 1 }, { at: 'Spell', caster: 1, page: 'Priest/1' }]
  expect(campSpellPath({ at: 'Spell', caster: 1, page: 'Priest/1' })).toEqual(toSpell)
  for (const at of ['Ally', 'Destination'] as const)
    expect(campSpellPath({ at, ...casting })).toEqual([...toSpell, { at, ...casting }])
  for (const at of ['Boon', 'Confirm'] as const)
    expect(campSpellPath({ at, ally: 3, ...casting })).toEqual([
      ...toSpell,
      { at: 'Ally', ...casting },
      { at, ally: 3, ...casting },
    ])
})
