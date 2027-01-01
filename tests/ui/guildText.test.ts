import { expect, test } from 'vitest'
import { createDice } from '../../src/domain/dice.ts'
import { definitionOf } from '../../src/domain/equipment.ts'
import { commissionLines, commissionTitle, paidLines, thanksLines } from '../../src/ui/guildText.ts'
import { commissionOf, withCommission } from '../domain/commissions.ts'
import { addMember, tables } from '../domain/games.ts'
import { accepted } from '../domain/operate.ts'

const nameOf = (id: string) => definitionOf(id, tables).name
const relic = commissionOf('stolen-relic', {
  floorCount: 7,
  reward: { gold: 900, items: ['staff', 'dagger'] },
})

test('REQ-281: 題名は目的の名前で、受けているものに「依頼受領中」と添える', () => {
  expect(commissionTitle(relic, false, tables)).toBe('秘宝を取り戻す')
  expect(commissionTitle(relic, true, tables)).toBe('秘宝を取り戻す（依頼受領中）')
})
test('REQ-282, 283: 依頼文は、依頼者、背景、目的と階数、報酬を示す', () => {
  expect(commissionLines(relic, tables)).toEqual([
    '依頼者: stolen-relic-guardの名前',
    '背景: stolen-relicのrumor',
    '目的: 秘宝の依頼（地下7階まで）',
    '目安のレベル: 13',
    `報酬: 900 G と、${nameOf('staff')}、${nameOf('dagger')}`,
  ])
  const goldOnly = commissionOf('stolen-relic', { reward: { gold: 5, items: [] } })
  expect(commissionLines(goldOnly, tables)).toContain('報酬: 5 G')
})
test('1階だけの依頼は、そのことを示す', () => {
  const only = commissionOf('lost-ring', { floorCount: 1, recommendedLevel: 1 })
  expect(commissionLines(only, tables)).toEqual(
    expect.arrayContaining(['目的: 指輪の依頼（地下1階だけ）', '目安のレベル: 1']),
  )
})
test('REQ-283: 集める数と標的の名前を、依頼の中身から埋める', () => {
  const herbs = commissionOf('herbs', { collection: { definitionId: 'herb', count: 4 } })
  expect(commissionLines(herbs, tables)).toContain('目的: 薬草を4本（地下5階まで）')
  const formation = [
    { monsterId: 'orc', min: 1, max: 2 },
    { monsterId: 'kobold', min: 1, max: 2 },
  ]
  const pests = commissionOf('pests', { target: { formation, isLarge: false } })
  expect(commissionTitle(pests, false, tables)).toBe('オークの退治')
  expect(commissionLines(pests, tables)).toContain('目的: オークを全て（地下5階まで）')
  expect(thanksLines(pests, tables)[0]).toBe('pests-guardの名前「オークのお礼」')
})
test('REQ-287: 報告すると、依頼者の感謝の文と報酬を示す', () => {
  expect(thanksLines(relic, tables)).toEqual([
    'stolen-relic-guardの名前「stolen-relicのお礼」',
    `報酬: 900 G と、${nameOf('staff')}、${nameOf('dagger')}`,
  ])
})
test('受け取った結果は、1人ごとの額と、品を受け取った者を示す', () => {
  const before = withCommission(
    'Completed',
    (g) => {
      addMember(g, { name: '二人目', gold: 3 })
    },
    { gold: 101, items: ['staff'] },
  )
  const after = accepted(before, { type: 'ReportCommission', receiver: 2 }, createDice([1, 2, 3, 4]))
  const first = before.roster[0]?.name ?? ''
  const { commission } = before.scenario ?? {}
  if (!commission) throw new Error('見本に依頼がない')
  expect(paidLines(before, after, commission, '二人目', tables)).toEqual([
    `お金を分けました: ${first} +50 G、二人目 +51 G`,
    `二人目は、${nameOf('staff')}を受け取りました`,
  ])
})
