import type { Rules } from '../generated/rules.ts'
import type { Dungeon, Elevator, Floor, Position, Scenario } from '../generated/save-data.ts'
import { itemAt } from './arrays.ts'
import { placesOf, positionIn, type Board, type Place } from './board.ts'
import { MARK } from './cells.ts'
import { floorTrapChance, type Connections } from './connection.ts'
import type { Dice } from './dice.ts'
import { missingElements } from './elements.ts'
import type { DeepReadonly } from './game.ts'
import { placeGates } from './gates.ts'
import type { FloorLayout } from './layout.ts'
import type { Tables } from './tables.ts'
import { keyOf, stagesOf, walkFrom, type Gate } from './walk.ts'

// つないだ階に、シナリオの通行条件・品・イベントを置く。方法は docs/design/dungeon-generation.md の「シナリオの配置」

/** 罠の種類（T-10）と、イベントB の部品（T-14）の ID */
const PIT = 'pit'
const TOWN_WARP = 'town-warp'
const WARP_REGISTRATION = 'warp-registration'

export interface PlacementContext {
  readonly layouts: readonly FloorLayout[]
  readonly connections: Connections
  readonly board: Board
  readonly rules: DeepReadonly<Rules>
  readonly tables: Tables
  readonly dice: Dice
  /** 通行条件を、下り階段だけでなくドアにも付ける */
  readonly allowDoorGates: boolean
}
type ScenarioView = DeepReadonly<Scenario>
/** 段階（stagesOf）が min から max までの部屋 */
type PlacesIn = (min: number, max: number) => Place[]

/** 置ききれなければ undefined。合否は調べない */
export function placeScenario(scenario: ScenarioView, context: PlacementContext): Dungeon | undefined {
  const { layouts, connections, board, rules, dice } = context
  const { conditions } = scenario
  const walk = walkFrom(layouts, connections)
  const { goalRoom, gates } = placeGates(conditions.length, walk, context)
  const stageOf = stagesOf(gates, walk)
  const staged = placesOf(layouts).map((place) => ({ place, stage: stageOf(positionIn(place)) }))
  const placesIn: PlacesIn = (min, max) =>
    staged.filter(({ stage }) => stage >= min && stage <= max).map(({ place }) => place)

  /** ここから下の関数が、置いたものを書き加えていく */
  const floors = layouts.map((layout, i) => bareFloor(layout, i + 1, connections, rules))
  attachConditions(floors, gates, conditions)
  // 場所の限られるものから順に置く
  const goalAt = board.tryPut('Goal', [{ depth: floors.length, room: goalRoom }])
  const { sites, progress } = arrangeSites(scenario, dice)
  if (!goalAt || !placeSites(floors, sites, placesIn, board)) return undefined
  const beforeGoal = placesIn(0, stageBeforeGoal(conditions.length))
  const warpPoints = placeWarps(floors, scenario.warpDestinations, beforeGoal, board)
  if (!warpPoints) return undefined
  placeTownWarps(floors, rules, board, dice)
  digPits(floors, connections, stageOf, placesIn, board)
  setTraps(floors, context)
  return {
    entrance: { ...connections.entrance },
    floors,
    elevators: limitElevators(connections.elevators, stageOf, progress),
    warpPoints,
    goalAt,
    markers: [],
  }
}

/** 部屋と道と階段だけの階 */
function bareFloor(
  { terrain, lighting, doors }: FloorLayout,
  depth: number,
  { floors }: Connections,
  { floor: { width, height } }: DeepReadonly<Rules>,
): Floor {
  return {
    ...{ depth, width, height },
    terrain: [...terrain],
    lighting: [...lighting],
    explored: terrain.map(() => MARK.Unknown.repeat(width)),
    doors: doors.map((door) => ({ ...door })),
    traps: [],
    chests: [],
    stairs: itemAt(floors, depth - 1).stairs.map(({ to, ...stairs }) => ({ ...stairs, to: to && { ...to } })),
    items: [],
    keyItems: [],
    collectionItems: [],
    oneTimeEvents: [],
    repeatableEvents: [],
    monsters: [],
  }
}

function attachConditions(
  floors: readonly Floor[],
  gates: readonly Gate[],
  conditions: ScenarioView['conditions'],
): void {
  const conditionAt = new Map(gates.flatMap((gate, i) => gate.map((at) => [at, itemAt(conditions, i).id])))
  for (const { depth, doors, stairs } of floors) {
    for (const cell of [...doors, ...stairs]) {
      cell.conditionId = conditionAt.get(keyOf({ depth, x: cell.x, y: cell.y })) ?? null
    }
  }
}

/** 全て置けたら true */
function placeSites(
  floors: readonly Floor[],
  sites: readonly Site[],
  placesIn: PlacesIn,
  board: Board,
): boolean {
  return sites.every(({ id, purpose, min, max }) => {
    const position = board.tryPut(purpose, placesIn(min, max))
    if (!position) return false
    const { depth, x, y } = position
    const { keyItems, collectionItems, oneTimeEvents } = itemAt(floors, depth - 1)
    if (purpose === 'KeyItem') keyItems.push({ x, y, keyItemId: id })
    else if (purpose === 'CollectionItem') collectionItems.push({ x, y, collectionItemId: id })
    else oneTimeEvents.push({ x, y, eventId: id })
    return true
  })
}

/** ワープ先と、それを登録するイベントB。置ききれなければ undefined */
function placeWarps(
  floors: readonly Floor[],
  destinations: ScenarioView['warpDestinations'],
  places: readonly Place[],
  board: Board,
): Dungeon['warpPoints'] | undefined {
  const warpPoints: Dungeon['warpPoints'] = []
  for (const { id } of destinations) {
    const position = board.tryPut('WarpPoint', places)
    const event = board.tryPut('WarpRegistration', places)
    if (!position || !event) return undefined
    warpPoints.push({ warpDestinationId: id, position })
    itemAt(floors, event.depth - 1).repeatableEvents.push({
      x: event.x,
      y: event.y,
      definitionId: WARP_REGISTRATION,
      effect: 'WarpRegistration',
      warpDestinationId: id,
    })
  }
  return warpPoints
}

/** 下半分の階に、決めた確率で置く */
function placeTownWarps(
  floors: readonly Floor[],
  { placement }: DeepReadonly<Rules>,
  board: Board,
  dice: Dice,
): void {
  for (const { depth, repeatableEvents } of floors) {
    if (depth <= floors.length / 2) continue
    if (!dice.chance({ kind: 'TownWarp' }, placement.townWarpPercent / 100)) continue
    const position = board.tryBlock('TownWarp', depth)
    if (!position) continue
    const { x, y } = position
    repeatableEvents.push({ x, y, definitionId: TOWN_WARP, effect: 'TownWarp', warpDestinationId: null })
  }
}

/** 条件の先へ落ちるなら、落ちる先を選び直す（REQ-124）。手前に落ちられなければ、掘らない */
function digPits(
  floors: readonly Floor[],
  connections: Connections,
  stageOf: (position: Position) => number,
  placesIn: PlacesIn,
  board: Board,
): void {
  for (const { depth, traps } of floors) {
    for (const { x, y, dropsTo } of itemAt(connections.floors, depth - 1).pitfalls) {
      const stage = stageOf({ depth, x, y })
      const below = placesIn(0, stage).filter((place) => place.depth === dropsTo.depth)
      const landing = stageOf(dropsTo) <= stage ? dropsTo : board.tryPut('Landing', below)
      if (landing) traps.push({ x, y, trapType: PIT, state: 'Hidden', dropsTo: { ...landing } })
    }
  }
}

/**
 * 落とし穴のほかの床の罠。合否に影響しないので、最後に、残った部屋のマスに置く。
 * テレポーターは通り抜けられないので、落とし穴と同じく通り道をふさがない所に置き、なければ置かない
 */
function setTraps(floors: readonly Floor[], { layouts, board, rules, tables, dice }: PlacementContext): void {
  const { maxTraps, depthPerTrap } = rules.placement
  const kinds = tables.traps.floorTraps.filter(({ effect }) => effect !== 'Fall')
  for (const { depth, traps } of floors) {
    if (!dice.chance({ kind: 'FloorHasTraps' }, floorTrapChance(depth, rules))) continue
    const places = placesOf(layouts).filter((place) => place.depth === depth)
    const count = dice.roll({ kind: 'TrapCount' }, 0, maxTraps + Math.floor(depth / depthPerTrap))
    for (let i = 0; i < count; i++) {
      const { id, effect } = dice.pick({ kind: 'TrapType' }, kinds)
      const position = effect === 'Teleport' ? board.tryBlock('Trap', depth) : board.tryPut('Trap', places)
      if (!position) continue
      traps.push({ x: position.x, y: position.y, trapType: id, state: 'Hidden', dropsTo: null })
    }
  }
}

/** 条件の先に止まる階には、そこまでの最後の条件を付ける。守れない階には止めない */
function limitElevators(
  elevators: Connections['elevators'],
  stageOf: (position: Position) => number,
  progress: readonly ConditionProgress[],
): Elevator[] {
  return elevators
    .map(({ stops }) => ({
      stops: stops.flatMap(({ position }) => {
        const passed = progress.slice(0, stageOf(position))
        // 揃っている条件は誰でも通れるので、まだ揃っていないものの中で最後の条件が要る
        const pending = passed.findLast(({ isPending }) => isPending)
        if (pending && !pending.isBehindPrevious) return []
        return [{ position: { ...position }, conditionId: (pending ?? passed.at(-1))?.id ?? null }]
      }),
    }))
    .filter(({ stops }) => stops.length >= 2)
}

// --- 品とイベントA を置く範囲 -------------------------------------------------

/** 置くもの。min と max は、置いてよい段階の範囲 */
interface Site {
  readonly id: string
  readonly purpose: 'KeyItem' | 'CollectionItem' | 'OneTimeEvent'
  readonly min: number
  readonly max: number
}
/** 通行条件ごとの、揃い具合 */
interface ConditionProgress {
  readonly id: string
  /** 足りないものがある */
  readonly isPending: boolean
  /** 1つ前の揃っていない条件を通らないと、揃えられない。前がなければ true */
  readonly isBehindPrevious: boolean
}

/** 未入手の品と収集品と、未発生のイベントA を、どの条件の手前に置くか決める。場所の限られるものから順に並べる */
function arrangeSites(scenario: ScenarioView, dice: Dice): { sites: Site[]; progress: ConditionProgress[] } {
  const { collectionItems, conditions, events, goal, keyItems } = scenario
  const missingOf = missingElements(scenario)
  const needed = conditions.map(({ requires }) => missingOf(requires))
  /** 直前の条件の先に置くものと、その段階 */
  const behind = new Map<string, number>()
  let previous = 0
  const progress = conditions.map(({ id }, i): ConditionProgress => {
    const needs = itemAt(needed, i)
    if (needs.size === 0) return { id, isPending: false, isBehindPrevious: true }
    const candidates = [...needs].filter((element) => !needed.slice(0, i).some((set) => set.has(element)))
    const isBehindPrevious = previous === 0 || candidates.length > 0
    if (candidates.length > 0) behind.set(dice.pick({ kind: 'ElementBehindGate' }, candidates), previous)
    previous = i + 1
    return { id, isPending: true, isBehindPrevious }
  })

  const goalNeeds = missingOf(goal.requires)
  const siteOf =
    (purpose: Site['purpose']) =>
    ({ id }: { readonly id: string }): Site => {
      const first = needed.findIndex((set) => set.has(id))
      const last = goalNeeds.has(id) ? stageBeforeGoal(conditions.length) : conditions.length
      return { id, purpose, min: behind.get(id) ?? 0, max: first < 0 ? last : first }
    }
  const pendingEvents = events.filter(({ occurred }) => !occurred)
  // イベントが与える品は、イベントと同時に手に入るので、置かない
  const granted = new Set(pendingEvents.flatMap(({ grants }) => grants))
  const lying = keyItems.filter(({ id, state }) => state === 'NotFound' && !granted.has(id))
  // 収集品は条件に要らないので、どこに置いてもよい（INV-39）
  const scattered = collectionItems
    .filter(({ taken }) => !taken)
    .map(({ id }): Site => ({ id, purpose: 'CollectionItem', min: 0, max: conditions.length }))
  const sites = [...pendingEvents.map(siteOf('OneTimeEvent')), ...lying.map(siteOf('KeyItem')), ...scattered]
  return { sites: sites.toSorted((a, b) => a.max - a.min - (b.max - b.min)), progress }
}

/** 最後の条件の手前の段階 */
const stageBeforeGoal = (conditions: number): number => Math.max(0, conditions - 1)
