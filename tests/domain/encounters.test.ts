import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { createDice } from '../../src/domain/dice.ts'
import { createLetterMap } from '../../src/domain/encounters.ts'
import { strengthAt } from '../../src/domain/strength.ts'
import { rowOf } from '../../src/domain/tables.ts'
import type { LetterAssignment } from '../../src/generated/save-data.ts'
import type { ScenarioParts } from '../../src/generated/t14-scenario-parts.ts'
import realParts from '../../src/data/t14-scenario-parts.json' with { type: 'json' }
import { queuedDice, rules, tables } from './games.ts'
import { seeds, spread } from './seeds.ts'

const { floors, monsters } = tables.monsters
const make = (floorCount: number, seed: readonly number[], changes: Partial<typeof rules> = {}) =>
  createLetterMap(
    { floorCount, commission: null },
    { rules: { ...rules, ...changes }, tables: withBosses, dice: createDice(seed) },
  )
/** 強い徘徊者の編成を作らない */
const noStrong = { strongWanderer: { ...rules.strongWanderer, formations: 0 } }
/** 本番の T-14 の、ボスの文字。規則のテストの部品にはボスがいないので、足して調べる */
const goals = (realParts as ScenarioParts).goals
const BOSS_LETTERS = [...new Set(goals.flatMap(({ boss }) => boss?.letter ?? []))]
const MIMIC_LETTER = tables.treasures.mimic.letter
const withBosses = { ...tables, scenarioParts: { ...tables.scenarioParts, goals } }
const isSmall = ({ letter }: LetterAssignment) => letter === letter.toLowerCase()
const average = ({ formation }: LetterAssignment) =>
  formation.reduce((sum, { min, max }) => sum + (min + max) / 2, 0)
const idsOf = ({ formation }: LetterAssignment) => formation.map(({ monsterId }) => monsterId).join()
const depthsOf = (floorCount: number) => Array.from({ length: floorCount }, (_, i) => i + 1)
const floorCounts = fc.integer({ min: 1, max: 10 })
/** 1階だけで、強さの範囲が全体の依頼 */
const SHALLOW = { floorCount: 1, commission: null }
const tierAt = (depth: number, floorCount: number, deeper = 0) =>
  floors[strengthAt({ floorCount, commission: null }, depth, deeper) - 1]

describe('REQ-30: 文字の割り当て', () => {
  test('INV-13: どの階でも、違う編成を、決めた数だけ、違う文字に割り当てる。ボスと、宝箱に化けたモンスターの文字は使わない', async () => {
    await fc.assert(
      fc.property(floorCounts, seeds, (floorCount, seed) => {
        const map = make(floorCount, seed)
        for (const depth of depthsOf(floorCount)) {
          const here = map.filter((row) => row.depth === depth)
          const own = here.filter(({ strongWanderer }) => !strongWanderer)
          expect(own).toHaveLength(rules.monster.formations)
          expect(here).toHaveLength(rules.monster.formations + rules.strongWanderer.formations)
          expect(new Set(own.map(idsOf)).size).toBe(own.length)
          const wanderers = here.filter(({ strongWanderer }) => strongWanderer)
          expect(new Set(wanderers.map(idsOf)).size).toBe(wanderers.length)
          // ほかの組と同じ相手なら、強くないのに報酬だけ良くなる
          expect(own.map(idsOf).filter((ids) => wanderers.map(idsOf).includes(ids))).toEqual([])
          expect(new Set(here.map(({ letter }) => letter)).size).toBe(here.length)
          expect(BOSS_LETTERS.length).toBeGreaterThan(1)
          expect(here.filter(({ letter }) => [...BOSS_LETTERS, MIMIC_LETTER].includes(letter))).toEqual([])
        }
        expect(map.every(({ depth }) => depth <= floorCount)).toBe(true)
      }),
    )
  })
  test('半分は小文字、半分は大文字で、小文字の編成の数は、大文字の編成より多くならない', async () => {
    await fc.assert(
      fc.property(floorCounts, seeds, (floorCount, seed) => {
        for (const depth of depthsOf(floorCount)) {
          const own = make(floorCount, seed).filter((row) => row.depth === depth && !row.strongWanderer)
          const small = own.filter(isSmall)
          const large = own.filter((row) => !isSmall(row))
          expect(small).toHaveLength(rules.monster.formations / 2)
          expect(Math.max(...small.map(average))).toBeLessThanOrEqual(Math.min(...large.map(average)))
        }
      }),
      { numRuns: 30 },
    )
  })
  test('T-09: グループの数と、1グループの数は、その階の上限までに収まり、後続の並びは表のとおり', async () => {
    await fc.assert(
      fc.property(floorCounts, seeds, (floorCount, seed) => {
        for (const { depth, formation, strongWanderer } of make(floorCount, seed)) {
          if (strongWanderer) continue
          const tier = tierAt(depth, floorCount)
          if (!tier) throw new Error('出現階がない')
          const leads = tier.encounters.flatMap((e) => e.monsters)
          expect(leads).toContain(formation[0]?.monsterId)
          expect(formation.length).toBeLessThanOrEqual(tier.maxGroups)
          formation.forEach(({ monsterId, min, max }, i) => {
            const { count, companion } = rowOf(monsters, monsterId)
            expect(min).toBeLessThanOrEqual(max)
            expect(min).toBeGreaterThanOrEqual(Math.min(tier.maxCount, count.count + count.bonus))
            expect(max).toBeLessThanOrEqual(Math.min(tier.maxCount, count.count * count.sides + count.bonus))
            const next = formation[i + 1]
            if (next) expect(next.monsterId).toBe(companion?.monster)
          })
        }
      }),
    )
  })
  /** 強い徘徊者の編成を作った出現階として、ありうるもの */
  const tiersOf = ({ formation }: LetterAssignment, candidates: readonly (typeof floors)[number][]) =>
    candidates.filter(
      ({ encounters, maxGroups, maxCount }) =>
        encounters.some((e) => e.monsters.includes(formation[0]?.monsterId ?? '')) &&
        formation.length <= maxGroups &&
        formation.every(({ max }) => max <= maxCount),
    )
  test('REQ-31: 強い徘徊者の編成は、2〜3段深い出現階（なければ最も深い出現階）のもの', async () => {
    await fc.assert(
      fc.property(floorCounts, seeds, (floorCount, seed) => {
        for (const row of make(floorCount, seed).filter(({ strongWanderer }) => strongWanderer)) {
          const candidates = [2, 3].flatMap((deeper) => tierAt(row.depth, floorCount, deeper) ?? [])
          expect(tiersOf(row, candidates)).not.toEqual([])
        }
      }),
    )
  })
  test('REQ-31: 5階のシナリオの地下2階でも、強い徘徊者は原典の地下5〜6階のもの', () => {
    expect([2, 3].map((deeper) => tierAt(2, 5, deeper)?.id)).toEqual(['b5', 'b6'])
    const middle = floors.filter(({ id }) => ['b5', 'b6'].includes(id))
    const rows = spread.flatMap((seed) =>
      make(5, seed).filter(({ depth, strongWanderer }) => depth === 2 && strongWanderer),
    )
    expect(rows.filter((row) => tiersOf(row, middle).length === 0)).toEqual([])
  })
  test('REQ-293: 編成は、階数ではなく、依頼の強さの範囲の出現階のもの。止める依頼なら、強い徘徊者も上限まで', async () => {
    const ranges = fc.tuple(fc.integer({ min: 1, max: 10 }), fc.integer({ min: 1, max: 10 }))
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 4 }),
        ranges,
        fc.boolean(),
        seeds,
        (floorCount, ends, caps, seed) => {
          const strengthRange = { shallowest: Math.min(...ends), deepest: Math.max(...ends) }
          const commission = { strengthRange, capsStrength: caps }
          const map = createLetterMap(
            { floorCount, commission },
            { rules, tables: withBosses, dice: createDice(seed) },
          )
          for (const row of map) {
            const candidates = (row.strongWanderer ? [2, 3] : [0]).flatMap(
              (deeper) => floors[strengthAt({ floorCount, commission }, row.depth, deeper) - 1] ?? [],
            )
            expect(tiersOf(row, candidates)).not.toEqual([])
          }
        },
      ),
    )
  })
  test('INV-13: 標的の文字は、どの階の編成にも使わない', () => {
    for (const seed of spread.slice(0, 50)) {
      const dice = createDice(seed)
      const letters = createLetterMap(
        { floorCount: 4, commission: null },
        { rules, tables, dice },
        {
          taken: ['a', 'B'],
        },
      )
      expect(letters.map(({ letter }) => letter)).not.toContain('a')
      expect(letters.map(({ letter }) => letter)).not.toContain('B')
    }
  })
  test('REQ-31: 強い徘徊者の編成は、2段深いことも3段深いこともある', () => {
    const rows = spread.flatMap((seed) =>
      make(10, seed).filter(({ depth, strongWanderer }) => depth === 1 && strongWanderer),
    )
    const only = (id: string) =>
      rows.some((row) => {
        const found = tiersOf(
          row,
          floors.filter((tier) => ['b3', 'b4'].includes(tier.id)),
        )
        return found.length === 1 && found[0]?.id === id
      })
    expect(only('b3')).toBe(true)
    expect(only('b4')).toBe(true)
  })
  test('文字も、強い徘徊者の編成も、無作為に選ぶ', () => {
    const maps = spread.slice(0, 100).map((seed) => make(5, seed).filter(({ depth }) => depth === 1))
    const letters = new Set(maps.flatMap((map) => map.map(({ letter }) => letter)))
    // ボスと、宝箱に化けたモンスターの文字のほかの全て
    expect(letters.size).toBe(52 - BOSS_LETTERS.length - 1)
    // 選び方を尋ねる候補は、深い出現階の編成の全て。出現階が2つだけの表なので、深い方から作る
    const { dice, asked } = queuedDice({
      EncounterTier: Array<boolean>(8).fill(true),
      EncounterLead: [0, 1, 2, 3, 0, 1, 2, 3],
      Companion: Array<boolean>(8).fill(false),
      LetterOrder: Array<number>(200).fill(0),
      StrongOrder: [3, ...Array<number>(20).fill(0)],
    })
    const small = { ...rules, monster: { ...rules.monster, formations: 4 } }
    const narrow = { strengthRange: { shallowest: 1, deepest: 2 }, capsStrength: true }
    const map = createLetterMap({ floorCount: 1, commission: narrow }, { rules: small, tables, dice })
    expect(asked.find(([kind]) => kind === 'StrongOrder')).toEqual(['StrongOrder', 0, 3])
    const [chosen] = map.filter(({ strongWanderer }) => strongWanderer)
    // 平均の数が最も多い編成（2d4）
    expect(chosen?.formation).toMatchObject([{ monsterId: 'gas-cloud' }])
  })
  test('先頭の選び方は、残りの確率の合計を分母にして、上から順に判定する', () => {
    const [tier] = floors
    if (!tier) throw new Error('出現階がない')
    // 合計が 100 にならない表
    const encounters = [
      { percent: 40, monsters: ['orc'] },
      { percent: 30, monsters: ['kobold'] },
      { percent: 10, monsters: ['rogue'] },
    ]
    const { dice, asked } = queuedDice({
      EncounterTier: [false, true, false, false],
      EncounterLead: [0, 0],
      Companion: [false, false],
      LetterOrder: Array<number>(60).fill(0),
    })
    const using = { ...tables, monsters: { ...tables.monsters, floors: [{ ...tier, encounters }] } }
    const small = { ...rules, ...noStrong, monster: { ...rules.monster, formations: 2 } }
    const map = createLetterMap(SHALLOW, { rules: small, tables: using, dice })
    expect(new Set(map.map(idsOf))).toEqual(new Set(['kobold', 'rogue']))
    expect(asked.filter(([kind]) => kind === 'EncounterTier')).toEqual([
      ['EncounterTier', 40 / 80],
      ['EncounterTier', 30 / 40],
      ['EncounterTier', 40 / 80],
      ['EncounterTier', 30 / 40],
    ])
  })
  test('先頭は、選ばれた行から選ぶ。後続は表の確率で続き、階の上限で止まる', () => {
    const { dice, asked } = queuedDice({
      EncounterTier: [true, true, true, true],
      EncounterLead: [1, 1, 2, 0],
      Companion: [true, false, false, false],
      LetterOrder: Array<number>(200).fill(0),
    })
    const changes = { ...noStrong, monster: { ...rules.monster, formations: 4 } }
    const map = createLetterMap(SHALLOW, { rules: { ...rules, ...changes }, tables, dice })
    // 地下1階（b1 だけ）: 2番目の先頭はオーク。後ろにコボルドが続き、2グループで止まる
    expect(new Set(map.filter(({ strongWanderer }) => !strongWanderer).map(idsOf))).toEqual(
      new Set(['orc,kobold', 'orc', 'kobold', 'bubbly-slime']),
    )
    expect(asked[0]).toEqual(['EncounterTier', 0.75])
    expect(asked.filter(([kind]) => kind === 'Companion')[0]).toEqual(['Companion', 0.2])
  })
  test('どの階の、どの先頭のモンスターの区分からも選ばれうる', () => {
    const leads = new Set(
      spread.flatMap((seed) => make(10, seed).flatMap(({ formation }) => formation[0]?.monsterId ?? [])),
    )
    for (const id of ['orc', 'zombie', 'bushwacker', 'vampire', 'greater-demon', 'maelific']) {
      expect(leads, id).toContain(id)
    }
  })
})
