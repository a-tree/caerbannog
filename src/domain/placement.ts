import type { Rules } from '../generated/rules.ts'
import type { Dungeon, Elevator, Floor, Position, Scenario } from '../generated/save-data.ts'
import { mapAreas, SIDES } from './areas.ts'
import { itemAt } from './arrays.ts'
import type { Board, Place } from './board.ts'
import type { Connections } from './connection.ts'
import { shuffle, type Dice } from './dice.ts'
import type { DeepReadonly } from './game.ts'
import type { FloorLayout, Room } from './layout.ts'

// つないだ階に、シナリオの通行条件・品・イベントを置く。方法は docs/design/dungeon-generation.md の「シナリオの配置」

/** 罠の種類（T-10）と、イベントB の部品（T-14）の ID */
const PIT = 'pit'
const TOWN_WARP = 'town-warp'
const WARP_REGISTRATION = 'warp-registration'

/** 通行条件を付ける所。マスの印を並べたもので、全てを閉じると、その先へは歩いて行けない */
type Gate = readonly string[]
export type GateKind = 'Stairs' | 'Doors'

export interface PlacementContext {
  readonly layouts: readonly FloorLayout[]
  readonly connections: Connections
  readonly board: Board
  readonly rules: DeepReadonly<Rules>
  readonly dice: Dice
  /** 通行条件を付けてよいもの */
  readonly gateKinds: readonly GateKind[]
}
type ScenarioView = DeepReadonly<Scenario>

/** 置ききれなければ undefined。合否は調べない */
export function placeScenario(scenario: ScenarioView, context: PlacementContext): Dungeon | undefined {
  const { layouts, connections, board, rules, dice } = context
  const { conditions } = scenario
  const floors = layouts.map((layout, i) => bareFloor(layout, i + 1, connections, rules))
  const walk = walkFrom(connections.entrance, floors)

  const { goalRoom, gates } = placeGates(conditions.length, walk, context)
  const stageOf = stagesOf(gates, walk)
  const placesIn = (min: number, max: number): Place[] =>
    placesOf(layouts).filter((place) => {
      const stage = stageOf(positionIn(place))
      return stage >= min && stage <= max
    })
  const goalAt = board.put('Goal', [{ depth: floors.length, room: goalRoom }])
  if (!goalAt) return undefined

  const { sites, anchored } = arrangeSites(scenario, dice)
  for (const { id, purpose, min, max } of sites) {
    const position = board.put(purpose, placesIn(min, max))
    if (!position) return undefined
    const { x, y } = position
    const floor = itemAt(floors, position.depth - 1)
    if (purpose === 'KeyItem') floor.keyItems.push({ x, y, keyItemId: id })
    else floor.oneTimeEvents.push({ x, y, eventId: id })
  }

  const beforeLast = placesIn(0, stageBeforeGoal(conditions.length))
  const warpPoints: Dungeon['warpPoints'] = []
  for (const { id } of scenario.warpDestinations) {
    const position = board.put('WarpPoint', beforeLast)
    const event = board.put('WarpRegistration', beforeLast)
    if (!position || !event) return undefined
    warpPoints.push({ warpDestinationId: id, position })
    itemAt(floors, event.depth - 1).repeatableEvents.push({
      ...{ x: event.x, y: event.y, definitionId: WARP_REGISTRATION },
      ...{ effect: 'WarpRegistration', warpDestinationId: id },
    })
  }
  for (const { depth, repeatableEvents } of floors) {
    if (depth <= floors.length / 2) continue
    if (!dice.chance({ kind: 'TownWarp' }, rules.placement.townWarpPercent / 100)) continue
    const position = board.block('TownWarp', depth)
    if (!position) continue
    const { x, y } = position
    repeatableEvents.push({ x, y, definitionId: TOWN_WARP, effect: 'TownWarp', warpDestinationId: null })
  }

  connections.floors.forEach(({ pitfalls }, i) => {
    for (const { x, y, dropsTo } of pitfalls) {
      const stage = stageOf({ depth: i + 1, x, y })
      // 条件の先へ落ちるなら、落ちる先を選び直す（REQ-124）。手前に落ちられなければ、掘らない
      const landing =
        stageOf(dropsTo) <= stage
          ? dropsTo
          : board.put(
              'Landing',
              placesIn(0, stage).filter(({ depth }) => depth === dropsTo.depth),
            )
      if (landing) {
        itemAt(floors, i).traps.push({ x, y, trapType: PIT, state: 'Hidden', dropsTo: { ...landing } })
      }
    }
  })

  attachConditions(floors, gates, conditions)
  return {
    entrance: { ...connections.entrance },
    floors,
    elevators: limitElevators(connections.elevators, scenario, stageOf, anchored),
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
    explored: terrain.map(() => '0'.repeat(width)),
    doors: doors.map((door) => ({ ...door })),
    traps: [],
    chests: [],
    stairs: itemAt(floors, depth - 1).stairs.map(({ to, ...stairs }) => ({ ...stairs, to: to && { ...to } })),
    items: [],
    keyItems: [],
    oneTimeEvents: [],
    repeatableEvents: [],
    monsters: [],
  }
}

// --- 歩いて行ける所 -----------------------------------------------------------

interface Walk {
  /** 閉じたマスを使わずに、入口から歩いて行ける所 */
  reach(closed: Gate): { has(position: Position): boolean; readonly size: number }
}

/** 落とし穴とエレベーターは使わない。落とし穴と街へのワープ地点を置く前の階を渡す */
function walkFrom(entrance: Position, floors: readonly Floor[]): Walk {
  const areas = mapAreas({
    entrance,
    floors: [...floors],
    elevators: [],
    warpPoints: [],
    goalAt: entrance,
    markers: [],
  })
  const areaAt = (position: Position): number => {
    const area = areas.at(position)
    if (area === undefined) throw new Error(`${keyOf(position)} は通れないマス`)
    return area
  }
  /** 区画ごとの行き先。at は、閉じると通れなくなるマス */
  const exits = Array.from({ length: areas.count }, (): { to: number; at: string }[] => [])
  for (const { depth, doors, stairs } of floors) {
    for (const { x, y } of doors) {
      const door = areaAt({ depth, x, y })
      const at = keyOf({ depth, x, y })
      for (const { dx, dy } of SIDES) {
        const side = areas.at({ depth, x: x + dx, y: y + dy })
        if (side === undefined) continue
        itemAt(exits, side).push({ to: door, at })
        itemAt(exits, door).push({ to: side, at })
      }
    }
    for (const { x, y, to } of stairs) {
      if (to) itemAt(exits, areaAt({ depth, x, y })).push({ to: areaAt(to), at: keyOf({ depth, x, y }) })
    }
  }
  return {
    reach(closed) {
      const reached = new Set([areaAt(entrance)])
      // 調べている間に加えた区画も、続けて調べる
      for (const area of reached) {
        for (const { to, at } of itemAt(exits, area)) if (!closed.includes(at)) reached.add(to)
      }
      return { has: (position) => reached.has(areaAt(position)), size: reached.size }
    },
  }
}

/** その場所へ歩いて行くまでに通る、通行条件の数 */
function stagesOf(gates: readonly Gate[], walk: Walk): (position: Position) => number {
  const reached = [...gates.map((_, i) => walk.reach(gates.slice(i).flat())), walk.reach([])]
  return (position) => reached.findIndex((area) => area.has(position))
}

// --- 通行条件を付ける所 -------------------------------------------------------

/** 目的の部屋と、そこまでに順に通る、通行条件を付ける所を選ぶ */
function placeGates(
  count: number,
  walk: Walk,
  { layouts, connections, dice, gateKinds }: PlacementContext,
): { goalRoom: Room; gates: Gate[] } {
  const useDoors = gateKinds.includes('Doors')
  const bottom = layouts.length
  /** 部屋の全てのドア。それを閉じても行ける部屋なら undefined */
  const doorsOf = (place: Place): Gate | undefined => {
    const gate = itemAt(layouts, place.depth - 1)
      .doors.filter((door) => isOnWall(place.room, door))
      .map(({ x, y }) => keyOf({ depth: place.depth, x, y }))
    return useDoors && !walk.reach(gate).has(positionIn(place)) ? gate : undefined
  }

  const rooms = placesOf(layouts).filter(({ depth }) => depth === bottom)
  const closable = rooms.filter((place) => doorsOf(place) !== undefined)
  const goal = dice.pick({ kind: 'GoalRoom' }, closable.length > 0 ? closable : rooms)
  const goalDoors = doorsOf(goal)

  /** 入口から目的の部屋まで必ず通る下り階段の組と、そのある部屋。入口に近い順 */
  const steps = flightsOf(layouts, connections)
    .map(({ stairs, places }) => ({ gate: stairs, places, near: walk.reach(stairs) }))
    .filter(({ near }) => !near.has(positionIn(goal)))
    .toSorted((a, b) => a.near.size - b.near.size)
    .map(({ gate, places }) => {
      const [place, ...others] = places
      const doors = place && others.length === 0 ? doorsOf(place) : undefined
      return doors ? [gate, doors] : [gate]
    })
  // 最後の条件は目的の部屋のドアに付ける。ドアを閉じても行ける部屋なら、最後の下り階段に付ける
  const last = goalDoors ?? itemAt(itemAt(steps, steps.length - 1), 0)
  const between = goalDoors ? steps : steps.slice(0, -1)
  const chosen = shuffle({ kind: 'GateStep' }, [...between.keys()], dice)
    .slice(0, Math.max(0, count - 1))
    .toSorted((a, b) => a - b)
    .map((step) => dice.pick({ kind: 'GateKind' }, itemAt(between, step)))
  return { goalRoom: goal.room, gates: count === 0 ? [] : [...chosen, last] }
}

/** 下り階段を、同じまとまりどうしを結ぶ組にまとめる。組の全てを閉じないと、先へ行けてしまう */
function flightsOf(
  layouts: readonly FloorLayout[],
  { floors }: Connections,
): { stairs: string[]; places: Place[] }[] {
  const roomAt = ({ depth, x, y }: Position): Room => {
    const room = itemAt(layouts, depth - 1).rooms.find((r) => isInside(r, { x, y }))
    if (!room) throw new Error('階段が部屋の中にない')
    return room
  }
  const flights = new Map<string, { stairs: string[]; places: Place[] }>()
  floors.forEach(({ stairs }, i) => {
    for (const { x, y, direction, to } of stairs) {
      if (direction !== 'Down' || !to) continue
      const at = { depth: i + 1, x, y }
      const room = roomAt(at)
      const key = `${at.depth}:${room.wing}-${roomAt(to).wing}`
      const flight = flights.get(key) ?? { stairs: [], places: [] }
      flight.stairs.push(keyOf(at))
      if (!flight.places.some((place) => place.room === room)) flight.places.push({ depth: at.depth, room })
      flights.set(key, flight)
    }
  })
  return [...flights.values()]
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

/** 条件の先に止まる階には、そこまでの最後の条件を付ける。守れない階には止めない */
function limitElevators(
  elevators: Connections['elevators'],
  { conditions }: ScenarioView,
  stageOf: (position: Position) => number,
  anchored: readonly Anchoring[],
): Elevator[] {
  return elevators
    .map(({ stops }) => ({
      stops: stops.flatMap(({ position }) => {
        const stage = stageOf(position)
        // 揃っている条件は誰でも通れるので、まだ揃っていないものの中で最後の条件が要る
        const pending = anchored.slice(0, stage).findLast(({ isPending }) => isPending)
        if (pending && !pending.isBehindPrevious) return []
        const conditionId = pending?.id ?? conditions[stage - 1]?.id ?? null
        return [{ position: { ...position }, conditionId }]
      }),
    }))
    .filter(({ stops }) => stops.length >= 2)
}

// --- 品とイベントA ------------------------------------------------------------

/** 置くもの。min と max は、置いてよい場所の stagesOf の範囲 */
interface Site {
  readonly id: string
  readonly purpose: 'KeyItem' | 'OneTimeEvent'
  readonly min: number
  readonly max: number
}
/** 通行条件ごとの、揃い具合 */
interface Anchoring {
  readonly id: string
  /** 足りないものがある */
  readonly isPending: boolean
  /** 1つ前の揃っていない条件を通らないと、揃えられない。前がなければ true */
  readonly isBehindPrevious: boolean
}

/** 未入手の品と未発生のイベントA を、どの条件の手前に置くか決める。場所の限られるものから順に並べる */
function arrangeSites(
  { conditions, events, goal, keyItems }: ScenarioView,
  dice: Dice,
): { sites: Site[]; anchored: Anchoring[] } {
  const pendingEvents = events.filter(({ occurred }) => !occurred)
  const sourceOf = new Map(
    pendingEvents.flatMap(({ id, grants }) => grants.map((item) => [item, id] as const)),
  )
  const missing = [
    ...pendingEvents.map(({ id }) => ({ id, purpose: 'OneTimeEvent' as const })),
    // イベントが与える品は、イベントと同時に手に入る
    ...keyItems
      .filter(({ id, state }) => state === 'NotFound' && !sourceOf.has(id))
      .map(({ id }) => ({ id, purpose: 'KeyItem' as const })),
  ]
  const isMissing = new Set(missing.map(({ id }) => id))
  const missingOf = (requires: readonly string[]) =>
    new Set(requires.map((id) => sourceOf.get(id) ?? id).filter((id) => isMissing.has(id)))

  const needed = conditions.map(({ requires }) => missingOf(requires))
  const goalNeeds = missingOf(goal.requires)
  const beforeGoal = stageBeforeGoal(conditions.length)
  const behind = new Map<string, number>()
  let previous = 0
  const anchored = conditions.map(({ id }, i): Anchoring => {
    const needs = itemAt(needed, i)
    if (needs.size === 0) return { id, isPending: false, isBehindPrevious: true }
    const candidates = [...needs].filter((element) => !needed.slice(0, i).some((set) => set.has(element)))
    const isBehindPrevious = previous === 0 || candidates.length > 0
    if (candidates.length > 0) behind.set(dice.pick({ kind: 'ElementBehindGate' }, candidates), previous)
    previous = i + 1
    return { id, isPending: true, isBehindPrevious }
  })

  const sites = missing.map(({ id, purpose }): Site => {
    const first = needed.findIndex((set) => set.has(id))
    const max = first >= 0 ? first : goalNeeds.has(id) ? beforeGoal : conditions.length
    return { id, purpose, min: behind.get(id) ?? 0, max }
  })
  return { sites: sites.toSorted((a, b) => a.max - a.min - (b.max - b.min)), anchored }
}

/** 最後の条件の手前までの範囲 */
const stageBeforeGoal = (conditions: number): number => Math.max(0, conditions - 1)

// --- 部屋とマス ---------------------------------------------------------------

const placesOf = (layouts: readonly FloorLayout[]): Place[] =>
  layouts.flatMap(({ rooms }, i) => rooms.map((room) => ({ depth: i + 1, room })))
const positionIn = ({ depth, room: { x, y } }: Place): Position => ({ depth, x, y })
const keyOf = ({ depth, x, y }: Position): string => `${depth}:${x},${y}`
const isInside = ({ x, y, width, height }: Room, cell: { x: number; y: number }): boolean =>
  cell.x >= x && cell.x < x + width && cell.y >= y && cell.y < y + height
/** 部屋を囲む壁のマスか */
const isOnWall = ({ x, y, width, height }: Room, cell: { x: number; y: number }): boolean =>
  isInside({ x: x - 1, y: y - 1, width: width + 2, height: height + 2, wing: 0 }, cell)
