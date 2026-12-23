import { describe, expect, test } from 'vitest'
import { judge, random, sample, violatesReq124, type Edge, type Shape } from './judgement.ts'

// 試作の判定が間違っていれば、測った時間に意味がない。規則ごとに、違反する形状を確かめる。

const door = (a: number, b: number, condition: number | null = null): Edge[] => [
  { from: a, to: b, condition, kind: 'door' },
  { from: b, to: a, condition, kind: 'door' },
]
const link = (kind: Edge['kind'], from: number, to: number, condition: number | null = null): Edge => ({
  from,
  to,
  condition,
  kind,
})
/** 2階建て。区画 0,1 が1階、2,3 が2階。条件 0 の付いた階段が 1 → 2、上りは 2 → 1。要素 0 は区画 1 にある */
function shape(change: Partial<Shape> = {}): Shape {
  return {
    areas: 4,
    floors: 2,
    floorOf: Int32Array.of(0, 0, 1, 1),
    entrance: 0,
    edges: [...door(0, 1), ...door(2, 3), link('down', 1, 2, 0), link('up', 2, 1)],
    needs: [1],
    siteOf: [1],
    townWarps: [],
    warps: [],
    goal: 3,
    owned: 0,
    ...change,
  }
}
/** 区画 3 へは、1階から落ちるしかない */
const pitOnly = [...door(0, 1), link('down', 1, 2, 0), link('up', 2, 1), link('pitfall', 0, 3)]

describe('合否判定の試作', () => {
  test.each<[string, Partial<Shape>, string]>([
    ['規則を満たす', {}, 'ok'],
    ['どこからも行けない区画がある', { edges: shape().edges.filter((e) => e.to !== 3) }, 'INV-08'],
    ['必要な品が、その条件の先にある', { siteOf: [3] }, 'INV-09'],
    ['必要な品を、すでに持っている', { siteOf: [3], owned: 1 }, 'ok'],
    ['落とし穴の先から戻れない', { edges: pitOnly }, 'INV-24'],
    ['落とし穴の先に、街へのワープ地点がある', { edges: pitOnly, townWarps: [3] }, 'ok'],
    [
      '上り階段の条件が、別の階の品を必要とする',
      { edges: [...door(0, 1), ...door(2, 3), link('down', 1, 2, 0), link('up', 2, 1, 0)] },
      'REQ-123',
    ],
    [
      '条件つきの階段を、落とし穴で飛び越える',
      { edges: [...shape().edges, link('pitfall', 0, 3)] },
      'REQ-124',
    ],
    [
      '飛び越えても、条件が揃っていれば問題ない',
      { edges: [...shape().edges, link('pitfall', 0, 3)], owned: 1 },
      'ok',
    ],
    [
      '帰還手段のない階がある（エレベーターでだけ戻れる）',
      { edges: [...door(0, 1), ...door(2, 3), link('down', 1, 2, 0), link('elevator', 2, 1)] },
      'REQ-157',
    ],
    [
      '必要な品が同じ、別の条件を飛び越える',
      {
        needs: [1, 1],
        siteOf: [0],
        edges: [
          ...door(0, 1, 1),
          ...door(2, 3),
          link('down', 0, 2, 0),
          link('up', 2, 0),
          link('pitfall', 1, 2),
        ],
      },
      'REQ-124',
    ],
  ])('%s', (_, change, verdict) => {
    expect(judge(shape(change))).toBe(verdict)
  })

  test('INV-24: 唯一の出口が落とし穴なら、解除すると戻れないので不合格', () => {
    // 1階 0 → 2階 1（落とし穴） → 3階 2（落とし穴） → 2階 3 → 1階 0（上り階段）
    const s: Shape = {
      areas: 4,
      floors: 3,
      floorOf: Int32Array.of(0, 1, 2, 1),
      entrance: 0,
      edges: [link('pitfall', 0, 1), link('pitfall', 1, 2), link('up', 2, 3), link('up', 3, 0)],
      needs: [],
      siteOf: [],
      townWarps: [],
      warps: [],
      goal: 2,
      owned: 0,
    }
    expect(judge(s)).toBe('INV-24')
    expect(judge({ ...s, edges: [...s.edges, link('up', 1, 0)] })).toBe('ok')
  })

  test('INV-24: 上り階段が、降りた所と違う閉じた区画に出る', () => {
    const s: Shape = {
      areas: 3,
      floors: 2,
      floorOf: Int32Array.of(0, 0, 1),
      entrance: 0,
      edges: [...door(0, 1, 0), link('down', 0, 2), link('down', 1, 2), link('up', 2, 1)],
      needs: [1],
      siteOf: [0],
      townWarps: [],
      warps: [],
      goal: 2,
      owned: 0,
    }
    expect(judge(s)).toBe('INV-24')
  })

  test('INV-10: 目的の場所だけに着けない形状は、INV-08 か INV-09 で先に不合格になる', () => {
    expect(judge(shape({ edges: shape().edges.filter((e) => e.from !== 2 || e.to !== 3) }))).toBe('INV-08')
  })

  test('REQ-124: domain.als の定義を書き写した計算と、乱数で作った形状で一致する', () => {
    let violations = 0
    for (let seed = 1; seed <= 20000; seed++) {
      const s = randomShape(seed)
      const expected = naiveReq124(s)
      if (expected) violations++
      expect(violatesReq124(s), `seed ${seed}`).toBe(expected)
    }
    // 片方の結果ばかりでは、比べたことにならない
    expect(violations).toBeGreaterThan(1000)
    expect(violations).toBeLessThan(19000)
  })

  test('単純な形状は、シナリオの途中の状態からでも必ず合格する', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const options = {
        floors: 5,
        areasPerFloor: 9,
        elements: 6,
        conditions: 3,
        simple: true,
        owned: seed % 64,
      }
      expect(judge(sample({ ...options, layout: 'stairs', seed })), `stairs ${seed}`).toBe('ok')
      expect(judge(sample({ ...options, layout: 'doors', seed })), `doors ${seed}`).toBe('ok')
    }
  })
})

function randomShape(seed: number): Shape {
  const rnd = random(seed)
  const pick = (k: number): number => Math.floor(rnd() * k)
  const areas = 4 + pick(5)
  const conditions = 1 + pick(3)
  const elements = 1 + pick(3)
  const kinds = ['door', 'door', 'down', 'up', 'pitfall', 'elevator'] as const
  const edges = Array.from({ length: areas + pick(areas) }, () => {
    const kind = kinds[pick(kinds.length)] ?? 'door'
    const condition = kind !== 'pitfall' && rnd() < 0.4 ? pick(conditions) : null
    const [a, b] = [pick(areas), pick(areas)]
    return kind === 'door' ? door(a, b, condition) : [link(kind, a, b, condition)]
  }).flat()
  return shape({
    areas,
    edges,
    needs: Array.from({ length: conditions }, () => 1 + pick((1 << elements) - 1)),
    siteOf: Array.from({ length: elements }, () => pick(areas)),
    owned: pick(1 << elements),
  })
}

/** domain.als の req124 と walkNeeds を、速さを考えずに書き写したもの */
function naiveReq124(s: Shape): boolean {
  const reach = (start: number, edges: Edge[]): Set<number> => {
    const seen = new Set([start])
    for (const v of seen) for (const e of edges) if (e.from === v) seen.add(e.to)
    return seen
  }
  const all = [...s.needs.keys()]
  const pending = all.filter((c) => ((s.needs[c] ?? 0) & ~s.owned) !== 0)
  const walk = (banned: number[]): Edge[] =>
    s.edges.filter(
      (e) =>
        ['door', 'down', 'up'].includes(e.kind) &&
        (e.kind === 'up' || e.condition === null || !banned.includes(e.condition)),
    )
  for (let bits = 1; bits < 1 << pending.length; bits++) {
    const banned = pending.filter((_, i) => bits & (1 << i))
    let own = s.owned
    let area = new Set<number>()
    for (let i = 0; i <= s.siteOf.length; i++) {
      const held = own
      area = reach(
        s.entrance,
        s.edges.filter(
          (e) =>
            e.condition === null ||
            (!banned.includes(e.condition) && ((s.needs[e.condition] ?? 0) & ~held) === 0),
        ),
      )
      s.siteOf.forEach((site, e) => {
        if (area.has(site)) own |= 1 << e
      })
    }
    const fromEntrance = reach(s.entrance, walk(banned))
    for (const a of area) {
      const full = reach(a, walk([]))
      const free = reach(a, walk(banned))
      for (const x of area) if (full.has(x) && !free.has(x) && !fromEntrance.has(x)) return true
    }
  }
  return false
}
