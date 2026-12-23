/**
 * ダンジョンの合否判定（docs/design/dungeon-generation.md）の計算量を測る試作。
 * 実装ではない。本番の判定は Issue #7 で src/domain/ に作る。
 *
 * 実行: task bench:judgement
 */

/** 区画のグラフ。needs は、通るのに必要な品とイベントのビット集合（0 なら条件なし） */
export interface Edge {
  from: number
  to: number
  needs: number
  kind: 'door' | 'down' | 'up' | 'pitfall' | 'elevator'
}
export interface Shape {
  areas: number
  floors: number
  floorOf: Int32Array
  entrance: number
  edges: Edge[]
  /** 品とイベント e の置き場所 */
  siteOf: number[]
  townWarps: number[]
  /** シナリオのワープ先 */
  warps: number[]
  goal: number
}
export type Verdict = 'ok' | 'INV-08' | 'INV-09' | 'INV-10' | 'INV-24' | 'REQ-123' | 'REQ-124' | 'REQ-157'

interface Csr {
  start: Int32Array
  to: Int32Array
  needs: Int32Array
}

function csr(n: number, edges: Edge[], reverse: boolean): Csr {
  const start = new Int32Array(n + 1)
  for (const e of edges) start[(reverse ? e.to : e.from) + 1]!++
  for (let i = 0; i < n; i++) start[i + 1]! += start[i]!
  const fill = start.slice()
  const to = new Int32Array(edges.length)
  const needs = new Int32Array(edges.length)
  for (const e of edges) {
    const at = fill[reverse ? e.to : e.from]!++
    to[at] = reverse ? e.from : e.to
    needs[at] = e.needs
  }
  return { start, to, needs }
}

/** mark[base + v] が 1 の区画から、open(needs) の辺だけを通って広げる */
function spread(
  g: Csr,
  n: number,
  mark: Uint8Array,
  base: number,
  stack: Int32Array,
  open: (needs: number) => boolean,
): void {
  let top = 0
  for (let v = 0; v < n; v++) if (mark[base + v]) stack[top++] = v
  while (top > 0) {
    const v = stack[--top]!
    for (let i = g.start[v]!; i < g.start[v + 1]!; i++) {
      const w = g.to[i]!
      if (!mark[base + w] && open(g.needs[i]!)) {
        mark[base + w] = 1
        stack[top++] = w
      }
    }
  }
}

export function judge(s: Shape): Verdict {
  const n = s.areas
  const elements = s.siteOf.length
  const states = 1 << elements
  const stack = new Int32Array(n)
  const forward = csr(n, s.edges, false)
  const backward = csr(n, s.edges, true)

  // INV-08
  const all = new Uint8Array(n)
  all[s.entrance] = 1
  spread(forward, n, all, 0, stack, () => true)
  if (all.includes(0)) return 'INV-08'

  /** 条件の集合 banned を達成しないで、入口から解いて行ける区画と、集めた品 */
  const solve = (banned: ReadonlySet<number>): { reached: Uint8Array; own: number } => {
    let own = 0
    for (;;) {
      const reached = new Uint8Array(n)
      reached[s.entrance] = 1
      const held = own
      spread(forward, n, reached, 0, stack, (c) => (c & ~held) === 0 && !banned.has(c))
      let next = own
      s.siteOf.forEach((site, e) => {
        if (reached[site]) next |= 1 << e
      })
      if (next === own) return { reached, own }
      own = next
    }
  }

  // INV-09, INV-10
  const conditions = [...new Set(s.edges.map((e) => e.needs).filter((c) => c !== 0))]
  const solved = solve(new Set())
  if (conditions.some((c) => (c & ~solved.own) !== 0)) return 'INV-09'
  if (!solved.reached[s.goal]) return 'INV-10'

  // REQ-123
  for (const e of s.edges) {
    if (e.kind !== 'up') continue
    for (let x = 0; x < elements; x++) {
      if (e.needs & (1 << x) && s.floorOf[s.siteOf[x]!] !== s.floorOf[e.from]) return 'REQ-123'
    }
  }

  // INV-24, REQ-163: 状態 = (集めた品の集合, 区画)。集合は増えるだけなので、大きい方から決まる
  const returnable = new Uint8Array(states * n)
  const unsafe = new Uint8Array(states * n)
  for (let own = states - 1; own >= 0; own--) {
    const base = own * n
    const open = (c: number): boolean => (c & ~own) === 0
    returnable[base + s.entrance] = 1
    for (const w of s.townWarps) returnable[base + w] = 1
    for (let e = 0; e < elements; e++) {
      const site = s.siteOf[e]!
      if (!(own & (1 << e)) && returnable[(own | (1 << e)) * n + site]) returnable[base + site] = 1
    }
    spread(backward, n, returnable, base, stack, open)
    for (let v = 0; v < n; v++) unsafe[base + v] = returnable[base + v] ? 0 : 1
    for (let e = 0; e < elements; e++) {
      const site = s.siteOf[e]!
      if (!(own & (1 << e)) && unsafe[(own | (1 << e)) * n + site]) unsafe[base + site] = 1
    }
    spread(backward, n, unsafe, base, stack, open)
  }
  if (unsafe[s.entrance]) return 'INV-24'

  // REQ-157: 呪文も使ってあり得る状態を、小さい集合から順に求める
  const upFrom = s.edges.filter((e) => e.kind === 'up').map((e) => e.from)
  const returnPoints = [...upFrom, s.entrance]
  const townWarpFloors = new Set(s.townWarps.map((w) => s.floorOf[w]!))
  const possible = new Uint8Array(states * n)
  possible[s.entrance] = 1
  for (let own = 0; own < states; own++) {
    const base = own * n
    const open = (c: number): boolean => (c & ~own) === 0
    let any = false
    for (let e = 0; e < elements; e++) {
      if (!(own & (1 << e))) continue
      const before = (own & ~(1 << e)) * n
      if (!possible[before + s.siteOf[e]!]) continue
      any = true
      possible[base + s.siteOf[e]!] = 1
      // 前に着いた区画には目印を置けた
      for (let v = 0; v < n; v++) if (possible[before + v] && !unsafe[base + v]) possible[base + v] = 1
    }
    if (own !== 0 && !any) continue
    for (const w of s.warps) if (!unsafe[base + w]) possible[base + w] = 1
    const floorSeen = new Uint8Array(s.floors)
    for (let changed = true; changed;) {
      changed = false
      spread(forward, n, possible, base, stack, open)
      for (let v = 0; v < n; v++) {
        const f = s.floorOf[v]!
        if (possible[base + v] && !floorSeen[f]) {
          floorSeen[f] = 1
          changed = true
        }
      }
      if (changed) {
        for (let v = 0; v < n; v++) {
          if (floorSeen[s.floorOf[v]!] && !unsafe[base + v]) possible[base + v] = 1
        }
      }
    }
    for (let f = 0; f < s.floors; f++) {
      if (!floorSeen[f] || townWarpFloors.has(f)) continue
      if (!returnPoints.some((r) => s.floorOf[r] === f && !unsafe[base + r])) return 'REQ-157'
    }
  }

  // REQ-124: 条件の集合ごとに、行ける区画の組 (from, to) を調べる
  const walk = csr(
    n,
    s.edges
      .filter((e) => e.kind !== 'pitfall' && e.kind !== 'elevator')
      .map((e) => (e.kind === 'up' ? { ...e, needs: 0 } : e)),
    false,
  )
  for (let cs = 1; cs < 1 << conditions.length; cs++) {
    const banned = new Set(conditions.filter((_, i) => cs & (1 << i)))
    const { reached } = solve(banned)
    const closed = (c: number): boolean => !banned.has(c)
    const fromEntrance = new Uint8Array(n)
    fromEntrance[s.entrance] = 1
    spread(walk, n, fromEntrance, 0, stack, closed)
    // 入口から歩いて行ける区画は対象外。残りが無ければ、組を調べなくてよい
    const targets: number[] = []
    for (let v = 0; v < n; v++) if (reached[v] && !fromEntrance[v]) targets.push(v)
    if (targets.length === 0) continue
    for (let v = 0; v < n; v++) {
      if (!reached[v]) continue
      const free = new Uint8Array(n)
      free[v] = 1
      spread(walk, n, free, 0, stack, closed)
      const full = new Uint8Array(n)
      full[v] = 1
      spread(walk, n, full, 0, stack, () => true)
      if (targets.some((x) => full[x] && !free[x])) return 'REQ-124'
    }
  }
  return 'ok'
}

// --- 測定用の形状 -------------------------------------------------------------

function random(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * 合格する形状を作る（途中で不合格になると計算が早く終わり、最悪の時間を測れないため）。
 * 条件 i は下り階段に付き、必要な品はその階か上の階に置く。落とし穴は、条件の付かない階だけに置く。
 * 落とし穴の先は、上り階段でしか出られない区画にする（REQ-124 の、区画の組を調べる処理を必ず通すため）。
 */
export function sample(
  floors: number,
  areasPerFloor: number,
  elements: number,
  conditions: number,
  seed: number,
): Shape {
  const rnd = random(seed)
  const pick = (k: number): number => Math.floor(rnd() * k)
  const areas = floors * areasPerFloor
  const id = (f: number, a: number): number => f * areasPerFloor + a
  const floorOf = Int32Array.from({ length: areas }, (_, v) => Math.floor(v / areasPerFloor))
  const edges: Edge[] = []
  const both = (a: number, b: number): void => {
    edges.push({ from: a, to: b, needs: 0, kind: 'door' }, { from: b, to: a, needs: 0, kind: 'door' })
  }
  // 各階の最後の区画（pit）は、落とし穴の先として、ほかの区画とつながない
  const pit = areasPerFloor - 1
  for (let f = 0; f < floors; f++) {
    for (let a = 1; a < pit; a++) both(id(f, a), id(f, pick(a)))
    for (let k = 0; k < areasPerFloor / 2; k++) both(id(f, pick(pit)), id(f, pick(pit)))
  }
  both(id(0, pit), id(0, 0))
  const siteOf: number[] = []
  const needsOf = new Int32Array(floors)
  for (let e = 0; e < elements; e++) {
    const c = e % conditions
    const f = Math.floor(((c + 1) * (floors - 1)) / (conditions + 1))
    needsOf[f]! |= 1 << e
    siteOf.push(id(pick(f + 1), pick(pit)))
  }
  for (let f = 0; f + 1 < floors; f++) {
    const down = id(f, pick(pit))
    const up = id(f + 1, 0)
    edges.push({ from: down, to: up, needs: needsOf[f]!, kind: 'down' })
    edges.push({ from: up, to: down, needs: 0, kind: 'up' })
    if (needsOf[f] === 0) {
      edges.push({ from: id(f, pick(pit)), to: id(f + 1, pit), needs: 0, kind: 'pitfall' })
      edges.push({ from: id(f + 1, pit), to: down, needs: 0, kind: 'up' })
    } else {
      both(id(f + 1, pit), id(f + 1, 0))
    }
  }
  return {
    areas,
    floors,
    floorOf,
    entrance: 0,
    edges,
    siteOf,
    townWarps: [id(floors - 1, 1)],
    warps: [id(1, 1), id(floors - 2, 1)],
    goal: id(floors - 1, 2),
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
