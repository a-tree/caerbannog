import * as fc from 'fast-check'

const word = fc.integer({ min: 0, max: 0xffffffff })
/** 乱数の内部状態の、任意の値 */
export const seeds = fc.tuple(word, word, word, word)

/** 割合を調べるための、32 ビット全体に散らした種。どの実行でも同じ */
export const spread = Array.from({ length: 300 }, (_, i) =>
  [0x9e3779b9, 0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f].map((odd) => Math.imul(i + 1, odd) >>> 0),
)
