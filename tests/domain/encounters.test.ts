import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { createDice } from '../../src/domain/dice.ts'
import { createLetterMap } from '../../src/domain/encounters.ts'
import { rowForDepth, rowOf } from '../../src/domain/tables.ts'
import type { LetterAssignment } from '../../src/generated/save-data.ts'
import { queuedDice, rules, tables } from './games.ts'
import { seeds, spread } from './seeds.ts'

const { floors, monsters } = tables.monsters
const make = (floorCount: number, seed: readonly number[], changes: Partial<typeof rules> = {}) =>
  createLetterMap(floorCount, { rules: { ...rules, ...changes }, tables, dice: createDice(seed) })
const isSmall = ({ letter }: LetterAssignment) => letter === letter.toLowerCase()
const average = ({ formation }: LetterAssignment) =>
  formation.reduce((sum, { min, max }) => sum + (min + max) / 2, 0)
const idsOf = ({ formation }: LetterAssignment) => formation.map(({ monsterId }) => monsterId).join()
const depthsOf = (floorCount: number) => Array.from({ length: floorCount }, (_, i) => i + 1)
const floorCounts = fc.integer({ min: rules.floor.minCount, max: rules.floor.maxCount })

describe('REQ-30: 文字の割り当て', () => {
  test('INV-13: どの階でも、違う編成を、決めた数だけ、違う文字に割り当てる。ボスの文字は使わない', async () => {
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
          expect(new Set(here.map(({ letter }) => letter)).size).toBe(here.length)
          expect(here.map(({ letter }) => letter)).not.toContain(rules.boss.letter)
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
          const tier = rowForDepth(floors, depth, floorCount)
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
  test('REQ-31: 強い徘徊者の編成は、2〜3階深い階（なければ最深部）の編成と同じ', async () => {
    await fc.assert(
      fc.property(floorCounts, seeds, (floorCount, seed) => {
        const map = make(floorCount, seed)
        for (const row of map.filter(({ strongWanderer }) => strongWanderer)) {
          const from = [2, 3].map((deeper) => Math.min(row.depth + deeper, floorCount))
          const sources = map.filter(({ depth, strongWanderer }) => !strongWanderer && from.includes(depth))
          // 同じ編成が、ある階では小文字、別の階では大文字のことがある
          const same = sources.filter(
            (source) => JSON.stringify(source.formation) === JSON.stringify(row.formation),
          )
          expect(same.map(isSmall)).toContain(isSmall(row))
        }
      }),
      { examples: [[9, [2160103965, 1928250317, 4294967277, 947156004]]] },
    )
  })
  test('REQ-31: 強い徘徊者の編成は、2階深い階のことも3階深い階のこともある', () => {
    const only = (deeper: number) =>
      spread.some((seed) => {
        const map = make(10, seed)
        const idsAt = (depth: number) =>
          map.filter((row) => row.depth === depth && !row.strongWanderer).map(idsOf)
        return map
          .filter((row) => row.depth === 1 && row.strongWanderer)
          .some((row) => idsAt(1 + deeper).includes(idsOf(row)) && !idsAt(6 - deeper).includes(idsOf(row)))
      })
    expect(only(2)).toBe(true)
    expect(only(3)).toBe(true)
  })
  test('文字も、強い徘徊者の編成も、無作為に選ぶ', () => {
    const maps = spread.slice(0, 100).map((seed) => make(5, seed).filter(({ depth }) => depth === 1))
    const letters = new Set(maps.flatMap((map) => map.map(({ letter }) => letter)))
    // ボスの文字のほかの全て
    expect(letters.size).toBe(51)
    // 選び方を尋ねる候補は、深い2つの階の編成の全て
    const { dice, asked } = queuedDice({
      EncounterTier: Array<boolean>(8).fill(true),
      EncounterLead: [0, 1, 2, 3, 0, 1, 2, 3],
      Companion: Array<boolean>(8).fill(false),
      LetterOrder: Array<number>(200).fill(0),
      StrongOrder: [3, ...Array<number>(20).fill(0)],
    })
    const small = { ...rules, monster: { ...rules.monster, formations: 4 } }
    const map = createLetterMap(2, { rules: small, tables, dice })
    expect(asked.find(([kind]) => kind === 'StrongOrder')).toEqual(['StrongOrder', 0, 3])
    const last = map.filter(({ depth, strongWanderer }) => depth === 2 && !strongWanderer)
    const [chosen] = map.filter(({ depth, strongWanderer }) => depth === 1 && strongWanderer)
    expect(chosen?.formation).toEqual(last[3]?.formation)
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
      StrongOrder: [0, 0],
    })
    const using = { ...tables, monsters: { ...tables.monsters, floors: [{ ...tier, encounters }] } }
    const small = { ...rules, monster: { ...rules.monster, formations: 2 } }
    const map = createLetterMap(1, { rules: small, tables: using, dice })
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
      StrongOrder: Array<number>(200).fill(0),
    })
    const changes = { monster: { ...rules.monster, formations: 4 } }
    const map = createLetterMap(1, { rules: { ...rules, ...changes }, tables, dice })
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
