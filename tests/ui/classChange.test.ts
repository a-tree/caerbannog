import { expect, test } from 'vitest'
import type { Character } from '../../src/generated/save-data.ts'
import { classChangeLines } from '../../src/ui/classChange.ts'
import { tables } from '../domain/games.ts'
import { character } from '../schema/sample.ts'

const WEEKS = tables.races.aging.weeksPerYear
const veteran: Character = {
  ...character(1, '勇者'),
  race: 'Human',
  attributes: { strength: 18, iq: 15, piety: 5, vitality: 16, agility: 14, luck: 12 },
  age: 28 * WEEKS,
  level: 9,
  xp: 90000,
  inventory: [],
}
const linesOf = (change: Partial<Character>) => classChangeLines({ ...veteran, ...change }, tables)
const aging = (age: number) => linesOf({ age }).filter((line) => line.includes('歳'))

test('REQ-23: 転職の前に、レベル・経験値・能力値・年齢・MP の変化と、残るものを示す', () => {
  expect(linesOf({})).toEqual([
    'レベルは 9 → 1、経験値は 90000 → 0 に戻る',
    '能力値は種族の初期値に戻る: 力 18 → 8、知恵 15 → 8、信仰心 5 → 5、生命力 16 → 8、素早さ 14 → 8、運 12 → 9',
    '年を取る: 28 歳 → 32〜34 歳',
    '30 歳からは、レベルが上がるときに能力値がさらに下がりやすくなる',
    'MP は 0 になる（宿屋に泊まると、新しい上限まで回復する）',
    'HP の上限と、覚えた呪文は残る',
  ])
})

test('REQ-117: 年齢は、誕生日までの週も数えて、なりうる範囲で示す', () => {
  // 252 週は、4 年と 44 週
  expect(aging(14 * WEEKS)).toEqual(['年を取る: 14 歳 → 18〜20 歳', expect.stringMatching(/^20 歳からは/)])
  expect(aging(14 * WEEKS + 8)[0]).toBe('年を取る: 14 歳 → 19〜21 歳')
  expect(aging(14 * WEEKS + 7)[0]).toBe('年を取る: 14 歳 → 18〜20 歳')
})

test('REQ-15: 能力値の下がりやすさは、年代が変わりうるときだけ示す', () => {
  expect(aging(19 * WEEKS)[1]).toBe('20 歳からは、レベルが上がるときに能力値が下がることがある')
  // 24〜26 歳になり、20代のまま
  expect(aging(20 * WEEKS)).toHaveLength(1)
  expect(aging(38 * WEEKS)[1]).toBe(
    '40 歳からは、レベルが上がるときに能力値がさらに下がりやすく、上がりにくくなる',
  )
  // 60 歳からは、もう変わらない
  expect(aging(60 * WEEKS)).toHaveLength(1)
})

test('REQ-119: 装備は、外れる品と、呪いで外せない品を分けて示す', () => {
  const entry = (equipped: boolean, curseKnown: boolean) => ({
    item: { id: 11, definitionId: 'staff', quantity: 1, curseKnown },
    equipped,
  })
  const gear = (...inventory: Character['inventory']) =>
    linesOf({ inventory }).filter((line) => line.includes('装備'))
  const removed = '装備は外れて、持ち物に残る'
  const stuck = '呪われた品は外せず、装備したまま'
  expect(gear(entry(true, false))).toEqual([removed])
  expect(gear(entry(true, true))).toEqual([stuck])
  expect(gear(entry(true, true), entry(true, false))).toEqual([removed, stuck])
  expect(gear(entry(false, false), entry(false, true))).toEqual([])
})
