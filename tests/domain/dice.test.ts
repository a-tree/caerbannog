import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { createDice, type Question } from '../../src/domain/dice.ts'

const Q: Question = { kind: 'Wake', character: 1 }
const word = fc.integer({ min: 0, max: 0xffffffff })
const state = fc.tuple(word, word, word, word)

/** 参照実装（PractRand の sfc32）。符号なし 64 ビットの整数で素直に書いたもの */
function reference([a = 0, b = 0, c = 0, counter = 0]: readonly number[], count: number): number[] {
  const M = 0xffffffffn
  let [x, y, z, n] = [BigInt(a), BigInt(b), BigInt(c), BigInt(counter)]
  return Array.from({ length: count }, () => {
    const out = (x + y + n) & M
    n = (n + 1n) & M
    x = y ^ (y >> 9n)
    y = (z + (z << 3n)) & M
    z = (((z << 21n) | (z >> 11n)) + out) & M
    return Number(out)
  })
}

describe('INV-21: 乱数の内部状態', () => {
  test('sfc32 の参照実装と同じ列になる', async () => {
    await fc.assert(
      fc.property(state, (s) => {
        const dice = createDice(s)
        const drawn = Array.from({ length: 20 }, () => dice.roll(Q, 0, 0xffffffff))
        expect(drawn).toEqual(reference(s, 20))
      }),
    )
  })

  test('途中の state から作り直しても、続きは同じになる。state は保存できる値', async () => {
    await fc.assert(
      fc.property(state, fc.nat(20), (s, skip) => {
        const dice = createDice(s)
        for (let i = 0; i < skip; i++) dice.roll(Q, 1, 6)
        const saved = dice.state()
        expect(saved).toHaveLength(4)
        for (const n of saved) expect(Number.isInteger(n) && n >= 0 && n <= 0xffffffff).toBe(true)
        const restored = createDice(saved)
        for (let i = 0; i < 20; i++) expect(restored.roll(Q, 1, 1000)).toBe(dice.roll(Q, 1, 1000))
      }),
    )
  })

  test('渡した配列を書き換えない', () => {
    const s = Object.freeze([1, 2, 3, 4])
    createDice(s).roll(Q, 1, 6)
    expect(s).toEqual([1, 2, 3, 4])
  })
})

describe('抽選', () => {
  test('roll は両端を含む範囲の整数を、偏りなく返す', () => {
    const dice = createDice([1, 2, 3, 4])
    const counts = new Map<number, number>()
    for (let i = 0; i < 60_000; i++) {
      const n = dice.roll(Q, 1, 6)
      counts.set(n, (counts.get(n) ?? 0) + 1)
    }
    expect([...counts.keys()].sort()).toEqual([1, 2, 3, 4, 5, 6])
    for (const n of counts.values()) expect(Math.abs(n - 10_000)).toBeLessThan(500)
  })

  test('chance は 0 なら必ず外れ、1 なら必ず当たり、間は確率どおり', () => {
    const dice = createDice([5, 6, 7, 8])
    const hits = (p: number) => Array.from({ length: 10_000 }, () => dice.chance(Q, p)).filter(Boolean).length
    expect(hits(0)).toBe(0)
    expect(hits(1)).toBe(10_000)
    expect(Math.abs(hits(0.2) - 2000)).toBeLessThan(200)
  })

  test('pick は候補のどれかを返し、候補がなければ例外にする', () => {
    const dice = createDice([1, 2, 3, 4])
    const picked = new Set(Array.from({ length: 200 }, () => dice.pick(Q, ['a', 'b', 'c'])))
    expect([...picked].sort()).toEqual(['a', 'b', 'c'])
    expect(() => dice.pick(Q, [])).toThrow()
  })
})
