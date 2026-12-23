import type { Edge, Graph } from '../../src/domain/judgement.ts'

// 計算量の測定と、判定のテストに使うグラフ

export function random(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface SampleOptions {
  floors: number
  areasPerFloor: number
  elements: number
  conditions: number
  /** stairs: 途中の階の下り階段に条件を付ける。doors: 最下階の行き止まりの扉に付ける（調べる範囲が広く、重い） */
  layout: 'stairs' | 'doors'
  /** 落とし穴とエレベーターを使わない「単純な形状」にする */
  simple?: boolean
  /** すでに手に入れた要素の集合 */
  owned?: number
  seed: number
}

/** 合格する形状を作る。途中で不合格になると計算が早く終わり、重い場合を測れないため */
export function sample(o: SampleOptions): Graph {
  const { floors, areasPerFloor, elements, conditions } = o
  const rnd = random(o.seed)
  const pick = (k: number): number => Math.floor(rnd() * k)
  const id = (f: number, a: number): number => f * areasPerFloor + a
  const last = floors - 1
  const edges: Edge[] = []
  const both = (a: number, b: number, condition: number | null = null): void => {
    edges.push({ from: a, to: b, condition, kind: 'Walk' }, { from: b, to: a, condition, kind: 'Walk' })
  }
  // 各階の区画は、普通の区画 [0, plain)、行き止まり [plain, pit)、落とし穴の先 pit の順に並べる
  const pit = areasPerFloor - 1
  const plain = pit - conditions
  for (let f = 0; f < floors; f++) {
    for (let a = 1; a < plain; a++) both(id(f, a), id(f, pick(a)))
    for (let k = 0; k < areasPerFloor / 2; k++) both(id(f, pick(plain)), id(f, pick(plain)))
    for (let c = 0; c < conditions; c++) {
      both(id(f, pick(plain)), id(f, plain + c), o.layout === 'doors' && f === last ? c : null)
    }
  }

  const needs = Array.from({ length: conditions }, () => 0)
  const siteOf: number[] = []
  const stairFloor = (c: number): number => Math.floor(((c + 1) * last) / (conditions + 1))
  for (let e = 0; e < elements; e++) {
    const c = e % conditions
    needs[c]! |= 1 << e
    siteOf.push(id(pick(o.layout === 'stairs' ? stairFloor(c) + 1 : floors), pick(plain)))
  }

  both(id(0, 0), id(0, pit))
  for (let f = 0; f < last; f++) {
    const c = needs.findIndex((_, i) => o.layout === 'stairs' && stairFloor(i) === f)
    const down = id(f, pick(plain))
    edges.push({ from: down, to: id(f + 1, 0), condition: c < 0 ? null : c, kind: 'Down' })
    edges.push({ from: id(f + 1, 0), to: down, condition: null, kind: 'Up' })
    if (c < 0 && !o.simple) {
      // 落とし穴の先は、上り階段でしか出られない区画にする
      edges.push({ from: id(f, pick(plain)), to: id(f + 1, pit), condition: null, kind: 'Pitfall' })
      edges.push({ from: id(f + 1, pit), to: down, condition: null, kind: 'Up' })
    } else {
      both(id(f + 1, 0), id(f + 1, pit))
    }
  }
  if (o.layout === 'doors' && !o.simple) {
    const stops = Array.from({ length: floors }, (_, f) => id(f, pick(plain)))
    for (const a of stops) {
      for (const b of stops) if (a !== b) edges.push({ from: a, to: b, condition: null, kind: 'Elevator' })
    }
  }
  const town = floors * areasPerFloor
  edges.push({ from: 0, to: town, condition: null, kind: 'Up' })
  if (!o.simple) edges.push({ from: id(last, 1), to: town, condition: null, kind: 'TownWarp' })
  // 手に入れた要素は、グラフに残らない
  const left = siteOf.flatMap((site, e) => ((o.owned ?? 0) & (1 << e) ? [] : [{ site, e }]))
  return {
    nodes: town + 1,
    depthOf: [...Array.from({ length: town }, (_, v) => Math.floor(v / areasPerFloor) + 1), 0],
    town,
    entrance: 0,
    edges,
    pits: new Set(),
    needs: needs.map((need) => left.reduce((set, { e }, i) => (need & (1 << e) ? set | (1 << i) : set), 0)),
    siteOf: left.map(({ site }) => site),
    warps: [id(1, 1), id(last - 1, 1)],
  }
}
