import type { Dungeon, Position, Scenario } from '../generated/save-data.ts'
import { mapAreas, SIDES, type AreaMap } from './areas.ts'
import { missingElements } from './elements.ts'
import type { DeepReadonly } from './game.ts'

// ダンジョンの合否判定。方法は docs/design/dungeon-generation.md、理由は ADR 0001 と ADR 0005

/** 区画のグラフの辺。condition は、通るのに要る通行条件の番号 */
export interface Edge {
  readonly from: number
  readonly to: number
  readonly condition: number | null
  readonly kind: 'Walk' | 'Down' | 'Up' | 'Pitfall' | 'Elevator' | 'TownWarp'
}
/**
 * 「要素」は、通行条件に必要で、まだ手に入れていないキーアイテムかイベントA。
 * イベントと、それが与える品は同時に手に入るので、1つにまとめる。要素の集合はビット集合で表す
 */
export interface Graph {
  /** 点の数。区画、ドア、街へのワープ地点、落とし穴と、最後に街 */
  readonly nodes: number
  /** 街は 0 */
  readonly depthOf: readonly number[]
  readonly town: number
  readonly entrance: number
  readonly edges: readonly Edge[]
  /** 落とし穴のある点。解除しなければ、入ると必ず落ちる */
  readonly pits: ReadonlySet<number>
  /** 通行条件ごとの、足りない要素の集合。揃っていれば 0 */
  readonly needs: readonly number[]
  /** 要素の置き場所 */
  readonly siteOf: readonly number[]
  /** シナリオのワープ先 */
  readonly warps: readonly number[]
}
export type BrokenRule = 'INV-08' | 'INV-09' | 'INV-24' | 'REQ-123' | 'REQ-124' | 'REQ-157'

type DungeonView = DeepReadonly<Dungeon>
type ScenarioView = DeepReadonly<Scenario>

// --- 形状とシナリオからグラフを作る -------------------------------------------

/** ID の参照先があり、階段などが通れるマスにあること（findViolations で調べるもの）を前提にする */
export function graphOf(
  dungeon: DungeonView,
  scenario: ScenarioView,
  areas: AreaMap = mapAreas(dungeon),
): Graph {
  const nodeAt = (position: DeepReadonly<Position>): number => {
    const node = areas.at(position)
    if (node === undefined) {
      throw new Error(`${position.depth} 階の ${position.x},${position.y} は通れないマス`)
    }
    return node
  }
  const { siteOf, needs, conditionOf } = elementsOf(dungeon, scenario, nodeAt)
  const town = areas.count
  const edges: Edge[] = []
  const link = (kind: Edge['kind'], from: number, to: number, conditionId: string | null = null) => {
    edges.push({ kind, from, to, condition: conditionOf(conditionId) })
  }

  const pits = new Set<number>()
  for (const { depth, doors, repeatableEvents, stairs, traps } of dungeon.floors) {
    /** 1マスだけの点と、隣とをつなぐ。条件はそのマスに入るときに要り、出るときには要らない */
    const connect = (x: number, y: number, conditionId: string | null = null) => {
      const cell = nodeAt({ depth, x, y })
      for (const { dx, dy } of SIDES) {
        const side = areas.at({ depth, x: x + dx, y: y + dy })
        if (side === undefined) continue
        if (areas.kindOf[side] !== 'TownWarp') link('Walk', side, cell, conditionId)
        // 隣も1マスだけの点なら、向こうの側で足す
        if (areas.kindOf[side] === 'Area' && areas.kindOf[cell] !== 'TownWarp') link('Walk', cell, side)
      }
    }
    for (const { x, y, conditionId } of doors) connect(x, y, conditionId)
    for (const { x, y, effect } of repeatableEvents) {
      if (effect !== 'TownWarp') continue
      connect(x, y)
      link('TownWarp', nodeAt({ depth, x, y }), town)
    }
    // 解除済みでも、あるものとして扱う。形状の合否が、遊んでいる途中で変わらないようにするため
    for (const { x, y, dropsTo } of traps) {
      if (!dropsTo) continue
      const pit = nodeAt({ depth, x, y })
      if (areas.kindOf[pit] === 'Pit') connect(x, y)
      pits.add(pit)
      link('Pitfall', pit, nodeAt(dropsTo))
    }
    for (const { x, y, direction, to, conditionId } of stairs) {
      link(direction, nodeAt({ depth, x, y }), to ? nodeAt(to) : town, conditionId)
    }
  }
  for (const { stops } of dungeon.elevators) {
    for (const from of stops) {
      for (const to of stops) {
        if (from !== to) link('Elevator', nodeAt(from.position), nodeAt(to.position), to.conditionId)
      }
    }
  }
  return {
    nodes: town + 1,
    depthOf: [...areas.depthOf, 0],
    town,
    entrance: nodeAt(dungeon.entrance),
    edges,
    pits,
    needs,
    siteOf,
    warps: dungeon.warpPoints.map(({ position }) => nodeAt(position)),
  }
}

function elementsOf({ floors }: DungeonView, scenario: ScenarioView, nodeAt: (position: Position) => number) {
  const { conditions } = scenario
  const missingOf = missingElements(scenario)
  const sites = new Map(
    floors.flatMap(({ depth, keyItems, oneTimeEvents }) => [
      ...keyItems.map(({ x, y, keyItemId }) => [keyItemId, { depth, x, y }] as const),
      ...oneTimeEvents.map(({ x, y, eventId }) => [eventId, { depth, x, y }] as const),
    ]),
  )
  const siteOf: number[] = []
  const bits = new Map<string, number>()
  const bitOf = (element: string): number => {
    const known = bits.get(element)
    if (known !== undefined) return known
    const site = sites.get(element)
    if (!site) throw new Error(`${element} が置かれていない`)
    const bit = 1 << (siteOf.push(nodeAt(site)) - 1)
    bits.set(element, bit)
    return bit
  }
  const needs = conditions.map(({ requires }) =>
    [...missingOf(requires)].reduce((set, element) => set | bitOf(element), 0),
  )
  const numbers = new Map(conditions.map(({ id }, i) => [id, i]))
  const conditionOf = (id: string | null): number | null => {
    if (id === null) return null
    const number = numbers.get(id)
    if (number === undefined) throw new Error(`条件 ${id} がシナリオにない`)
    return number
  }
  return { siteOf, needs, conditionOf }
}

// --- グラフを広げる -----------------------------------------------------------

/** 点から出る辺を続けて並べた表。start[v] から start[v + 1] の手前までが、v から出る辺 */
interface Links {
  readonly start: Int32Array
  readonly to: Int32Array
  /** 通行条件の番号。なければ -1 */
  readonly condition: Int32Array
}
type IsOpen = (condition: number) => boolean

function linksOf({ nodes }: Graph, edges: readonly Edge[], direction: 'forward' | 'backward'): Links {
  const ends = edges.map(({ from, to, condition }) =>
    direction === 'forward' ? { from, to, condition } : { from: to, to: from, condition },
  )
  const start = new Int32Array(nodes + 1)
  for (const { from } of ends) start[from + 1] = (start[from + 1] ?? 0) + 1
  for (let v = 0; v < nodes; v++) start[v + 1] = (start[v + 1] ?? 0) + (start[v] ?? 0)
  const next = start.slice()
  const to = new Int32Array(ends.length)
  const condition = new Int32Array(ends.length)
  for (const end of ends) {
    const i = next[end.from] ?? 0
    next[end.from] = i + 1
    to[i] = end.to
    condition[i] = end.condition ?? -1
  }
  return { start, to, condition }
}

/** 印の付いた点から、開いている辺だけを通って、印を広げる */
function spread({ start, to, condition }: Links, marks: Uint8Array, isOpen: IsOpen): void {
  // 判定の時間のほとんどを占めるので、配列の伸び縮みと関数の呼び出しを避ける
  const stack = new Int32Array(marks.length)
  let size = 0
  for (let v = 0; v < marks.length; v++) if (marks[v]) stack[size++] = v
  while (size > 0) {
    const v = stack[--size] ?? 0
    const end = start[v + 1] ?? 0
    for (let i = start[v] ?? 0; i < end; i++) {
      const next = to[i] ?? 0
      if (marks[next] || !isOpen(condition[i] ?? -1)) continue
      marks[next] = 1
      stack[size++] = next
    }
  }
}

function reach(graph: Graph, links: Links, from: number, isOpen: IsOpen): Uint8Array {
  const marks = new Uint8Array(graph.nodes)
  marks[from] = 1
  spread(links, marks, isOpen)
  return marks
}

const always: IsOpen = () => true
/** own を持っているときに開く辺 */
const openWith =
  ({ needs }: Graph, own: number): IsOpen =>
  (condition) =>
    condition < 0 || ((needs[condition] ?? 0) & ~own) === 0

/** 条件の集合 banned を達成しないで、入口から「行ける所へ行く → 集める」を、増えなくなるまで繰り返す */
function explore(graph: Graph, forward: Links, banned: number): { reached: Uint8Array; own: number } {
  let own = 0
  for (;;) {
    const isOpen = openWith(graph, own)
    const reached = reach(
      graph,
      forward,
      graph.entrance,
      (condition) => isOpen(condition) && (condition < 0 || !(banned & (1 << condition))),
    )
    const next = graph.siteOf.reduce((set, site, e) => (reached[site] ? set | (1 << e) : set), own)
    if (next === own) return { reached, own }
    own = next
  }
}

// --- 安全な状態（INV-24、REQ-163） --------------------------------------------

/**
 * 要素の集合ごとの、そこからも、その先のどこからも、生きて街に戻れる点。
 * 集合は増えるだけなので、大きい集合から順に決まる。
 */
function safeStates(graph: Graph): readonly Uint8Array[] {
  const { nodes, town, siteOf, edges, pits } = graph
  // 落とし穴は、解除できることも、できないこともある。落ちる道も、穴のマスを通る道も、
  // 街に戻る道には数えず、行けてしまう所には数える
  const wayBack = linksOf(
    graph,
    edges.filter(({ kind, to }) => kind !== 'Pitfall' && !pits.has(to)),
    'backward',
  )
  const backward = linksOf(graph, edges, 'backward')
  const states = 1 << siteOf.length
  const returnable: Uint8Array[] = []
  const unsafe: Uint8Array[] = []
  for (let own = states - 1; own >= 0; own--) {
    const isOpen = openWith(graph, own)
    // 品は拾わないこともできるので、「拾う」も1つの移動として扱う
    const picks = siteOf.flatMap((site, e) => (own & (1 << e) ? [] : [{ site, after: own | (1 << e) }]))

    const back = new Uint8Array(nodes)
    back[town] = 1
    for (const { site, after } of picks) if (returnable[after]?.[site]) back[site] = 1
    spread(wayBack, back, isOpen)
    returnable[own] = back

    const trapped = new Uint8Array(nodes)
    for (let v = 0; v < nodes; v++) trapped[v] = back[v] ? 0 : 1
    for (const { site, after } of picks) if (unsafe[after]?.[site]) trapped[site] = 1
    spread(backward, trapped, isOpen)
    unsafe[own] = trapped
  }
  return unsafe.map((marks) => marks.map((mark) => (mark ? 0 : 1)))
}

/** 今のシナリオの状態で、その場所からも、その先のどこからも、生きて街に戻れるか（REQ-163） */
export function isSafe(
  dungeon: DungeonView,
  scenario: ScenarioView,
  position: DeepReadonly<Position>,
): boolean {
  return safePlaces(dungeon, scenario)(position)
}
/** 多くの場所を調べるときの isSafe。計算は1回だけで済む */
export function safePlaces(
  dungeon: DungeonView,
  scenario: ScenarioView,
): (position: DeepReadonly<Position>) => boolean {
  const areas = mapAreas(dungeon)
  const [safe] = safeStates(graphOf(dungeon, scenario, areas))
  return (position) => {
    const node = areas.at(position)
    return node !== undefined && safe?.[node] === 1
  }
}
export function isSafeNode(graph: Graph, node: number): boolean {
  return safeStates(graph)[0]?.[node] === 1
}

// --- 規則ごとの判定 -----------------------------------------------------------

/** 形状を使ってよいか（REQ-33）。使えないなら、破られている規則の1つを返す。置いた数（REQ-155, 156）は調べない */
export function judgeDungeon(dungeon: DungeonView, scenario: ScenarioView): BrokenRule | null {
  return judge(graphOf(dungeon, scenario))
}

/** INV-10（目的を果たせる）は、INV-08 と INV-09 から必ず成り立つので調べない（ADR 0001 の「根拠」） */
export function judge(graph: Graph): BrokenRule | null {
  const broken = findUnsolvable(graph)
  if (broken) return broken
  if (violatesReq123(graph)) return 'REQ-123'
  const safe = safeStates(graph)
  if (!safe[0]?.[graph.entrance]) return 'INV-24'
  if (violatesReq157(graph, safe)) return 'REQ-157'
  return violatesReq124(graph) ? 'REQ-124' : null
}

/** 入口から全ての区画に行け（INV-08）、全ての条件を順に達成できるか（INV-09） */
export function findUnsolvable(graph: Graph): 'INV-08' | 'INV-09' | null {
  // 罠を解除できることは前提にないので、落とし穴のマスに入ったら、必ず落ちるとする
  const sure = graph.edges.filter(({ kind, from }) => kind === 'Pitfall' || !graph.pits.has(from))
  const forward = linksOf(graph, sure, 'forward')
  const all = reach(graph, forward, graph.entrance, always)
  if (all.some((mark, node) => !mark && node !== graph.town)) return 'INV-08'
  const { own } = explore(graph, forward, 0)
  return graph.needs.some((need) => need & ~own) ? 'INV-09' : null
}

/** 上り階段の条件に足りないものが、別の階にある */
function violatesReq123({ edges, needs, siteOf, depthOf }: Graph): boolean {
  return edges.some(({ kind, from, condition }) => {
    if (kind !== 'Up' || condition === null) return false
    const missing = needs[condition] ?? 0
    return siteOf.some((site, e) => missing & (1 << e) && depthOf[site] !== depthOf[from])
  })
}

/**
 * 帰還手段のない階があるか、パーティがいられる階に、安全な帰還手段がないことがある。
 * 呪文と転移の罠も含めた、あり得る状態を、小さい集合から順に求める
 */
function violatesReq157(graph: Graph, safe: readonly Uint8Array[]): boolean {
  const { nodes, depthOf, town, entrance, edges, siteOf, warps } = graph
  const forward = linksOf(graph, edges, 'forward')
  const returnPoints = edges
    .filter(({ kind }) => kind === 'Up' || kind === 'TownWarp')
    .map(({ from }) => from)
  if (
    depthOf.some((depth, node) => node !== town && !returnPoints.some((point) => depthOf[point] === depth))
  ) {
    return true
  }
  /** 集合ごとの、パーティがいられる点 */
  const possibleWith: (Uint8Array | undefined)[] = []
  /** 集合ごとの、それまでに着いたことがあり得る点。目印を置けたので、安全なら MALOR で戻れる */
  const visited: (Uint8Array | undefined)[] = []

  // 点ごとの繰り返しは回数が多いので、関数を呼ばずに書く
  for (const [own, safeNow] of safe.entries()) {
    const possible = new Uint8Array(nodes)
    const seen = new Uint8Array(nodes)
    if (own === 0) possible[entrance] = 1
    siteOf.forEach((site, e) => {
      const without = own & ~(1 << e)
      const before = visited[without]
      if (without === own || !before || !possibleWith[without]?.[site]) return
      possible[site] = 1
      for (let v = 0; v < nodes; v++) if (before[v]) seen[v] = 1
    })
    if (!possible.includes(1)) continue
    for (let v = 0; v < nodes; v++) if (seen[v] && safeNow[v]) possible[v] = 1
    for (const warp of warps) if (safeNow[warp]) possible[warp] = 1

    // 着いた階では、安全なマスのどこへでも飛べる
    const depths = new Set<number>()
    for (let before = -1; before < depths.size;) {
      before = depths.size
      spread(forward, possible, openWith(graph, own))
      for (let v = 0; v < nodes; v++) if (possible[v] && v !== town) depths.add(depthOf[v] ?? 0)
      for (let v = 0; v < nodes; v++) if (safeNow[v] && depths.has(depthOf[v] ?? 0)) possible[v] = 1
    }
    for (let v = 0; v < nodes; v++) if (possible[v]) seen[v] = 1
    possibleWith[own] = possible
    visited[own] = seen
    for (const depth of depths) {
      if (!returnPoints.some((node) => depthOf[node] === depth && safeNow[node])) return true
    }
  }
  return false
}

/**
 * 歩いて行くなら条件が要る場所へ、その条件なしで行けてしまう（domain.als の req124）。
 * 条件は、まだ揃っていないものの集合ごとに調べる。上り階段の条件は対象にしない
 */
export function violatesReq124(graph: Graph): boolean {
  const { nodes, town, entrance, edges, needs } = graph
  const inside = edges.filter(({ to }) => to !== town)
  const walks = inside
    .filter(({ kind }) => kind !== 'Pitfall' && kind !== 'Elevator')
    .map((edge) => (edge.kind === 'Up' ? { ...edge, condition: null } : edge))
  const forward = linksOf(graph, inside, 'forward')
  const walk = linksOf(graph, walks, 'forward')
  const walkBack = linksOf(graph, walks, 'backward')

  for (const banned of nonEmptySubsets(needs.flatMap((need, condition) => (need ? [condition] : [])))) {
    const { reached } = explore(graph, forward, banned)
    const isAllowed: IsOpen = (condition) => condition < 0 || !(banned & (1 << condition))
    /** 調べ終えた行き先。入口から、その条件なしで歩いて行ける所は除く */
    const done = reach(graph, walk, entrance, isAllowed)
    for (let goal = 0; goal < nodes; goal++) {
      if (!reached[goal] || done[goal]) continue
      const free = reach(graph, walkBack, goal, isAllowed)
      const full = reach(graph, walkBack, goal, always)
      if (reached.some((mark, node) => mark && full[node] && !free[node])) return true
      // 互いに行き来できる所は、どれも同じ結果になる
      const onward = reach(graph, walk, goal, isAllowed)
      onward.forEach((mark, node) => {
        if (mark && free[node]) done[node] = 1
      })
    }
  }
  return false
}

/** 番号の集合の、空でない部分集合を、ビット集合で返す */
function nonEmptySubsets(members: readonly number[]): number[] {
  const subsets = members.reduce<number[]>(
    (sets, member) => [...sets, ...sets.map((set) => set | (1 << member))],
    [0],
  )
  return subsets.slice(1)
}
