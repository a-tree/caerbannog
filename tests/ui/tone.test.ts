import { expect, test } from 'vitest'
import rules from '../../src/data/rules.json'
import type { Character } from '../../src/generated/save-data.ts'
import { actionTone, conditionWords, hpTone, toneVariables } from '../../src/ui/tone.ts'
import { character } from '../schema/sample.ts'

const member = (change: Partial<Character>): Character => ({ ...character(1, '勇者'), ...change })

// docs/design/ui.md の「キャラクターの一覧の色」
test.each([
  [11, 20, 'normal'],
  [10, 20, 'hurt'],
  [6, 20, 'hurt'],
  [5, 20, 'critical'],
  // 最大 HP が小さい者は、25% 以下にならなくても、残り 1 なら赤
  [2, 3, 'normal'],
  [1, 3, 'critical'],
  [1, 2, 'critical'],
  [1, 1, 'critical'],
  [2, 9, 'critical'],
  [3, 9, 'hurt'],
])('HP %i/%i は %s', (hp, maxHp, tone) => {
  expect(hpTone(member({ hp, maxHp }))).toBe(tone)
})
test('死亡か灰なら、HP も状態と同じ色にする', () => {
  expect(hpTone(member({ hp: 0, maxHp: 20, status: 'Dead' }))).toBe('dead')
  expect(hpTone(member({ hp: 0, maxHp: 20, status: 'Ashes' }))).toBe('dead')
  // 石化していても HP は残っているので、HP の色で示す
  expect(hpTone(member({ hp: 10, maxHp: 20, status: 'Petrified' }))).toBe('hurt')
})
test('状態は、語ごとに色を付ける', () => {
  expect(conditionWords(member({ poisoned: true, silenced: true }))).toEqual([
    { text: 'OK', tone: 'normal' },
    { text: '毒', tone: 'poisoned' },
    { text: '沈黙', tone: 'silenced' },
  ])
  // 毒で死亡した者は、「死亡」だけをグレーにする
  expect(conditionWords(member({ hp: 0, status: 'Dead', poisoned: true }))).toEqual([
    { text: '死亡', tone: 'dead' },
    { text: '毒', tone: 'poisoned' },
  ])
  const toneOf = (status: Character['status']) => conditionWords(member({ status }))[0]?.tone
  expect(toneOf('Asleep')).toBe('incapacitated')
  expect(toneOf('Paralyzed')).toBe('incapacitated')
  expect(toneOf('Petrified')).toBe('incapacitated')
  expect(toneOf('Dead')).toBe('dead')
  expect(toneOf('Ashes')).toBe('dead')
})
test('選んだ行動は、その者の状態の色にする。毒と沈黙が重なれば、毒の色', () => {
  expect(actionTone(member({}))).toBe('normal')
  expect(actionTone(member({ poisoned: true }))).toBe('poisoned')
  expect(actionTone(member({ silenced: true }))).toBe('silenced')
  expect(actionTone(member({ poisoned: true, silenced: true }))).toBe('poisoned')
})
test('rules.json の色を、CSS の変数にする', () => {
  expect(toneVariables(rules.colors)).toContainEqual(['--tone-poisoned', rules.colors.poisoned])
  expect(toneVariables(rules.colors)).toHaveLength(Object.keys(rules.colors).length)
})
