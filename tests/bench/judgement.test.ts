import { describe, expect, test } from 'vitest'
import { judge, sample, type Edge, type Shape } from './judgement.ts'

// 試作の判定が違反を見落としていれば、測った時間に意味がない。規則ごとに、違反する形状を1つずつ確かめる。

/** 2階建て。区画 0,1 が1階、2,3 が2階。階段は 1 → 2、上りは 2 → 1 */
function shape(edit: (s: Shape) => void = () => undefined): Shape {
  const both = (a: number, b: number): Edge[] => [
    { from: a, to: b, needs: 0, kind: 'door' },
    { from: b, to: a, needs: 0, kind: 'door' },
  ]
  const s: Shape = {
    areas: 4,
    floors: 2,
    floorOf: Int32Array.of(0, 0, 1, 1),
    entrance: 0,
    edges: [
      ...both(0, 1),
      ...both(2, 3),
      { from: 1, to: 2, needs: 1, kind: 'down' },
      { from: 2, to: 1, needs: 0, kind: 'up' },
    ],
    siteOf: [1],
    townWarps: [],
    warps: [],
    goal: 3,
  }
  edit(s)
  return s
}
const up = (s: Shape): Edge => s.edges.find((e) => e.kind === 'up')!
/** 2階の 3 を、ほかの区画から切り離し、1階から落ちる先にする */
const cutOffArea3 = (s: Shape): void => {
  s.edges = s.edges.filter((e) => e.from !== 3 && e.to !== 3)
  s.edges.push({ from: 0, to: 3, needs: 0, kind: 'pitfall' })
}

describe('合否判定の試作', () => {
  test('規則を満たす形状は合格する', () => {
    expect(judge(shape())).toBe('ok')
  })
  test('INV-08: どこからも行けない区画', () => {
    expect(judge(shape((s) => (s.edges = s.edges.filter((e) => e.to !== 3))))).toBe('INV-08')
  })
  test('INV-09: 必要な品が、その条件の先にある', () => {
    expect(judge(shape((s) => (s.siteOf = [3])))).toBe('INV-09')
  })
  test('INV-24: 落とし穴の先から戻れない', () => {
    expect(judge(shape(cutOffArea3))).toBe('INV-24')
  })
  test('INV-24: 街へのワープ地点があれば戻れる', () => {
    expect(
      judge(
        shape((s) => {
          cutOffArea3(s)
          s.townWarps = [3]
        }),
      ),
    ).toBe('ok')
  })
  test('REQ-123: 上り階段の条件が、別の階の品を必要とする', () => {
    expect(judge(shape((s) => (up(s).needs = 1)))).toBe('REQ-123')
  })
  test('REQ-124: 条件つきの階段を、落とし穴で飛び越える', () => {
    expect(judge(shape((s) => s.edges.push({ from: 0, to: 3, needs: 0, kind: 'pitfall' })))).toBe('REQ-124')
  })
  test('REQ-157: 帰還手段のない階がある', () => {
    // 2階からは、エレベーターでだけ戻れる
    expect(
      judge(
        shape((s) => {
          s.edges = s.edges.filter((e) => e.kind !== 'up')
          s.edges.push({ from: 2, to: 1, needs: 0, kind: 'elevator' })
        }),
      ),
    ).toBe('REQ-157')
  })
  test.each([1, 2, 3])('測定用の形状は合格する（seed %i）', (seed) => {
    expect(judge(sample(10, 20, 8, 4, seed))).toBe('ok')
  })
})
