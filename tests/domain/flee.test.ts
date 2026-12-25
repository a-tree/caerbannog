import { expect, test } from 'vitest'
import { fleePercent, type Odds } from '../../src/domain/flee.ts'
import { rules, tables } from './games.ts'

// REQ-87: 逃走の確率。値は rules.json の combat（2026-12-25 に人間が決めた「原典より高く」）
const odds: Odds = { depth: 1, floorCount: 10, members: 6, ownLevels: 1, foeLevels: 1 }
const percent = (change: Partial<Odds>) => fleePercent({ ...odds, ...change }, { rules, tables })

test('最上階は60%で、原典の10階に伸縮した深さが1階増えるごとに3%下がる', () => {
  expect(percent({})).toBe(60)
  expect(percent({ depth: 2 })).toBe(57)
  expect(percent({ depth: 10 })).toBe(33)
  expect([1, 3, 5].map((depth) => percent({ depth, floorCount: 5 }))).toEqual([60, 45, 33])
})
test('3人以下なら、少ないほど上がる', () => {
  expect([4, 3, 2, 1].map((members) => percent({ members }))).toEqual([60, 65, 70, 75])
})
test('レベルの合計が敵を上回れば20%上がる。同じなら上がらない', () => {
  expect(percent({ ownLevels: 2 })).toBe(80)
})
test('5% より低くも、95% より高くもならない', () => {
  const withBase = (base: number) =>
    fleePercent(odds, { tables, rules: { ...rules, combat: { ...rules.combat, fleePercent: base } } })
  expect(withBase(0)).toBe(5)
  expect(withBase(100)).toBe(95)
})
