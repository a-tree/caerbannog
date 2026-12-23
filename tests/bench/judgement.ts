/**
 * ダンジョンの合否判定（docs/design/dungeon-generation.md）の計算量を測る試作。
 * 実装ではない。本番の判定は Issue #7 で src/domain/ に作る。
 *
 * 実行: task bench:judgement
 */

/** 区画のグラフの辺。condition は通行条件の番号（なければ null） */
export interface Edge {
  from: number
  to: number
  condition: number | null
  kind: 'door' | 'down' | 'up' | 'pitfall' | 'elevator'
}
/**
 * 「要素」は、キーアイテムかイベントA。イベントと、それが与える品は、同時に手に入るので1つの要素にまとめる。
 * 要素の集合はビット集合で表す。
 */
export interface Shape {
  areas: number
  floors: number
  floorOf: Int32Array
  entrance: number
  edges: Edge[]
  /** 通行条件ごとの、必要な要素の集合。同じ要素を必要とする条件が複数あってよい */
  needs: number[]
  /** 要素の置き場所 */
  siteOf: number[]
  /** 街へのワープ地点に入れる区画。ワープ地点のマス自体は通り抜けられない */
  townWarps: number[]
  /** シナリオのワープ先 */
  warps: number[]
  goal: number
  /** 始まりの集合: 所持、使用済み、発生済み */
  owned: number
}
export type Verdict = 'ok' | 'INV-08' | 'INV-09' | 'INV-10' | 'INV-24' | 'REQ-123' | 'REQ-124' | 'REQ-157'

interface Csr {
  start: Int32Array
  to: Int32Array
  /** 通行条件の番号。なければ -1 */
  condition: Int32Array
}
type Open = (condition: number) => boolean

function csr(n: number, edges: readonly Edge[], reverse: boolean): Csr {
  const start = new Int32Array(n + 1)
  for (const e of edges) start[(reverse ? e.to : e.from) + 1]!++
  for (let i = 0; i < n; i++) start[i + 1]! += start[i]!
  const fill = start.slice()
  const to = new Int32Array(edges.length)
  const condition = new Int32Array(edges.length)
  for (const e of edges) {
    const at = fill[reverse ? e.to : e.from]!++
    to[at] = reverse ? e.from : e.to
    condition[at] = e.condition ?? -1
  }
  return { start, to, condition }
}

/** mark[base + v] が 1 の区画から、開いている辺だけを通って広げる */
function spread(g: Csr, n: number, mark: Uint8Array, base: number, stack: Int32Array, open: Open): void {
  let top = 0
  for (let v = 0; v < n; v++) if (mark[base + v]) stack[top++] = v
  while (top > 0) {
    const v = stack[--top]!
    for (let i = g.start[v]!; i < g.start[v + 1]!; i++) {
      const w = g.to[i]!
      if (!mark[base + w] && open(g.condition[i]!)) {
        mark[base + w] = 1
        stack[top++] = w
      }
    }
  }
}

/** 条件の集合 banned を達成しないで、入口から「行く → 集める」を繰り返して行ける区画と、集めた要素 */
function solve(s: Shape, forward: Csr, banned: number): { reached: Uint8Array; own: number } {
  const stack = new Int32Array(s.areas)
  let own = s.owned
  for (;;) {
    const reached = new Uint8Array(s.areas)
    reached[s.entrance] = 1
    const held = own
    spread(
      forward,
      s.areas,
      reached,
      0,
      stack,
      (c) => c < 0 || (!(banned & (1 << c)) && !(s.needs[c]! & ~held)),
    )
    let next = own
    s.siteOf.forEach((site, e) => {
      if (reached[site]) next |= 1 << e
    })
    if (next === own) return { reached, own }
    own = next
  }
}

/** 必要なものがまだ揃っていない条件の、空でない部分集合 */
function* pendingSets(s: Shape): Generator<number> {
  const pending = s.needs.flatMap((need, c) => (need & ~s.owned ? [c] : []))
  for (let bits = 1; bits < 1 << pending.length; bits++) {
    yield pending.reduce((set, c, i) => (bits & (1 << i) ? set | (1 << c) : set), 0)
  }
}

/** 歩き（扉と階段）だけの辺。上り階段の条件は無視する */
function walkEdges(s: Shape): Edge[] {
  return s.edges
    .filter((e) => e.kind !== 'pitfall' && e.kind !== 'elevator')
    .map((e) => (e.kind === 'up' ? { ...e, condition: null } : e))
}

/** REQ-124 に違反するか。行き先の側から逆にたどり、互いに行き来できる区画は1回だけ調べる */
export function violatesReq124(s: Shape): boolean {
  const n = s.areas
  const stack = new Int32Array(n)
  const forward = csr(n, s.edges, false)
  const walk = csr(n, walkEdges(s), false)
  const walkBack = csr(n, walkEdges(s), true)
  const from = (g: Csr, v: number, open: Open): Uint8Array => {
    const mark = new Uint8Array(n)
    mark[v] = 1
    spread(g, n, mark, 0, stack, open)
    return mark
  }
  for (const banned of pendingSets(s)) {
    const { reached } = solve(s, forward, banned)
    const closed: Open = (c) => c < 0 || !(banned & (1 << c))
    const done = from(walk, s.entrance, closed)
    for (let x = 0; x < n; x++) {
      if (!reached[x] || done[x]) continue
      const free = from(walkBack, x, closed)
      const full = from(walkBack, x, () => true)
      for (let v = 0; v < n; v++) if (reached[v] && full[v] && !free[v]) return true
      const onward = from(walk, x, closed)
      for (let v = 0; v < n; v++) if (free[v] && onward[v]) done[v] = 1
    }
  }
  return false
}

export function judge(s: Shape): Verdict {
  const n = s.areas
  const elements = s.siteOf.length
  const states = 1 << elements
  const stack = new Int32Array(n)
  const forward = csr(n, s.edges, false)
  const backward = csr(n, s.edges, true)
  // 落とし穴は解除できるので、街に戻る道には数えない。行けてしまう所には数える
  const wayBack = csr(
    n,
    s.edges.filter((e) => e.kind !== 'pitfall'),
    true,
  )
  const openAt =
    (own: number): Open =>
    (c) =>
      c < 0 || !(s.needs[c]! & ~own)

  // INV-08
  const all = new Uint8Array(n)
  all[s.entrance] = 1
  spread(forward, n, all, 0, stack, () => true)
  if (all.includes(0)) return 'INV-08'

  // INV-09, INV-10
  const solved = solve(s, forward, 0)
  if (s.needs.some((need) => need & ~solved.own)) return 'INV-09'
  if (!solved.reached[s.goal]) return 'INV-10'

  // REQ-123
  for (const e of s.edges) {
    if (e.kind !== 'up' || e.condition === null) continue
    const missing = s.needs[e.condition]! & ~s.owned
    if (s.siteOf.some((site, x) => missing & (1 << x) && s.floorOf[site] !== s.floorOf[e.from]))
      return 'REQ-123'
  }

  // INV-24, REQ-163: 状態 = (要素の集合, 区画)。集合は増えるだけなので、大きい方から決まる
  const returnable = new Uint8Array(states * n)
  const unsafe = new Uint8Array(states * n)
  for (let own = states - 1; own >= s.owned; own--) {
    if (s.owned & ~own) continue
    const base = own * n
    const open = openAt(own)
    returnable[base + s.entrance] = 1
    for (const w of s.townWarps) returnable[base + w] = 1
    for (let e = 0; e < elements; e++) {
      const site = s.siteOf[e]!
      if (!(own & (1 << e)) && returnable[(own | (1 << e)) * n + site]) returnable[base + site] = 1
    }
    spread(wayBack, n, returnable, base, stack, open)
    for (let v = 0; v < n; v++) unsafe[base + v] = returnable[base + v] ? 0 : 1
    for (let e = 0; e < elements; e++) {
      const site = s.siteOf[e]!
      if (!(own & (1 << e)) && unsafe[(own | (1 << e)) * n + site]) unsafe[base + site] = 1
    }
    spread(backward, n, unsafe, base, stack, open)
  }
  if (unsafe[s.owned * n + s.entrance]) return 'INV-24'

  // REQ-157: 呪文と転移の罠も使ってあり得る状態を、小さい集合から順に求める
  const returnPoints = [...s.edges.filter((e) => e.kind === 'up').map((e) => e.from), s.entrance]
  const townWarpFloors = new Set(s.townWarps.map((w) => s.floorOf[w]!))
  const possible = new Uint8Array(states * n)
  /** それまでに着いたことがあり得る区画（目印を置けた所） */
  const visited = new Uint8Array(states * n)
  possible[s.owned * n + s.entrance] = 1
  for (let own = s.owned; own < states; own++) {
    if (s.owned & ~own) continue
    const base = own * n
    let any = own === s.owned
    for (let e = 0; e < elements; e++) {
      if (!(own & (1 << e)) || s.owned & (1 << e)) continue
      const before = (own & ~(1 << e)) * n
      if (!possible[before + s.siteOf[e]!]) continue
      any = true
      possible[base + s.siteOf[e]!] = 1
      for (let v = 0; v < n; v++) if (visited[before + v]) visited[base + v] = 1
    }
    if (!any) continue
    for (let v = 0; v < n; v++) if (visited[base + v] && !unsafe[base + v]) possible[base + v] = 1
    for (const w of s.warps) if (!unsafe[base + w]) possible[base + w] = 1
    const floorSeen = new Uint8Array(s.floors)
    for (let changed = true; changed;) {
      changed = false
      spread(forward, n, possible, base, stack, openAt(own))
      for (let v = 0; v < n; v++) {
        const f = s.floorOf[v]!
        if (possible[base + v] && !floorSeen[f]) {
          floorSeen[f] = 1
          changed = true
        }
      }
      if (changed) {
        for (let v = 0; v < n; v++) if (floorSeen[s.floorOf[v]!] && !unsafe[base + v]) possible[base + v] = 1
      }
    }
    for (let v = 0; v < n; v++) if (possible[base + v]) visited[base + v] = 1
    for (let f = 0; f < s.floors; f++) {
      if (!floorSeen[f] || townWarpFloors.has(f)) continue
      if (!returnPoints.some((r) => s.floorOf[r] === f && !unsafe[base + r])) return 'REQ-157'
    }
  }

  return violatesReq124(s) ? 'REQ-124' : 'ok'
}

// --- 測定用の形状 -------------------------------------------------------------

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
  owned?: number
  seed: number
}

/** 合格する形状を作る。途中で不合格になると計算が早く終わり、重い場合を測れないため */
export function sample(o: SampleOptions): Shape {
  const { floors, areasPerFloor, elements, conditions } = o
  const rnd = random(o.seed)
  const pick = (k: number): number => Math.floor(rnd() * k)
  const id = (f: number, a: number): number => f * areasPerFloor + a
  const last = floors - 1
  const edges: Edge[] = []
  const both = (a: number, b: number, condition: number | null = null): void => {
    edges.push({ from: a, to: b, condition, kind: 'door' }, { from: b, to: a, condition, kind: 'door' })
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
    edges.push({ from: down, to: id(f + 1, 0), condition: c < 0 ? null : c, kind: 'down' })
    edges.push({ from: id(f + 1, 0), to: down, condition: null, kind: 'up' })
    if (c < 0 && !o.simple) {
      // 落とし穴の先は、上り階段でしか出られない区画にする
      edges.push({ from: id(f, pick(plain)), to: id(f + 1, pit), condition: null, kind: 'pitfall' })
      edges.push({ from: id(f + 1, pit), to: down, condition: null, kind: 'up' })
    } else {
      both(id(f + 1, 0), id(f + 1, pit))
    }
  }
  if (o.layout === 'doors' && !o.simple) {
    const stops = Array.from({ length: floors }, (_, f) => id(f, pick(plain)))
    for (const a of stops) {
      for (const b of stops) if (a !== b) edges.push({ from: a, to: b, condition: null, kind: 'elevator' })
    }
  }
  return {
    areas: floors * areasPerFloor,
    floors,
    floorOf: Int32Array.from({ length: floors * areasPerFloor }, (_, v) => Math.floor(v / areasPerFloor)),
    entrance: 0,
    edges,
    needs,
    siteOf,
    townWarps: o.simple ? [] : [id(last, 1)],
    warps: [id(1, 1), id(last - 1, 1)],
    goal: id(last, plain),
    owned: o.owned ?? 0,
  }
}

/** マスの塗り分け（区画を求める処理）。壁で区切った格子を調べる */
export function labelAreas(width: number, height: number, seed: number): number {
  const rnd = random(seed)
  const wall = Uint8Array.from({ length: width * height }, () => (rnd() < 0.3 ? 1 : 0))
  const label = new Int32Array(width * height)
  const stack: number[] = []
  let count = 0
  for (let start = 0; start < label.length; start++) {
    if (wall[start] || label[start]) continue
    label[start] = ++count
    stack.push(start)
    while (stack.length > 0) {
      const c = stack.pop()!
      const x = c % width
      const y = (c - x) / width
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
          const m = ny * width + nx
          if (!wall[m] && !label[m]) {
            label[m] = count
            stack.push(m)
          }
        }
      }
    }
  }
  return count
}
