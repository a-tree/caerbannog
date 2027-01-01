import type { Position } from '../generated/save-data.ts'
import { itemAt } from './arrays.ts'
import { positionIn, placesOf, type Place } from './board.ts'
import type { Connections } from './connection.ts'
import { shuffle, type Dice } from './dice.ts'
import type { FloorLayout, Room } from './layout.ts'
import { keyOf, type Gate, type Walk } from './walk.ts'

// 目的の部屋と、通行条件を付ける所を選ぶ。方法は docs/design/dungeon-generation.md の「シナリオの配置」

interface GateContext {
  readonly layouts: readonly FloorLayout[]
  readonly connections: Connections
  readonly dice: Dice
  /** 通行条件を、下り階段だけでなくドアにも付ける */
  readonly allowDoorGates: boolean
}

/** 目的の部屋と、そこまでに順に通る、通行条件を付ける所を選ぶ */
export function placeGates(
  count: number,
  walk: Walk,
  { layouts, connections, dice, allowDoorGates }: GateContext,
): { goalRoom: Room; gates: Gate[] } {
  const bottom = layouts.length
  /** 部屋の全てのドア。それを閉じても行ける部屋なら undefined */
  const doorsOf = (place: Place): Gate | undefined => {
    const gate = itemAt(layouts, place.depth - 1)
      .doors.filter((door) => isOnWall(place.room, door))
      .map(({ x, y }) => keyOf({ depth: place.depth, x, y }))
    return allowDoorGates && !walk.reach(gate).has(positionIn(place)) ? gate : undefined
  }

  // 1階だけなら、入ったその部屋で果たせないように、入口の部屋を除く（REQ-311）
  const { entrance } = connections
  const rooms = placesOf(layouts).filter(
    ({ depth, room }) => depth === bottom && !(entrance.depth === depth && isInside(room, entrance)),
  )
  const closable = rooms.filter((place) => doorsOf(place) !== undefined)
  const goal = dice.pick({ kind: 'GoalRoom' }, closable.length > 0 ? closable : rooms)
  if (count === 0) return { goalRoom: goal.room, gates: [] }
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
    .slice(0, count - 1)
    .toSorted((a, b) => a - b)
    .map((step) => dice.pick({ kind: 'GateKind' }, itemAt(between, step)))
  const gates = [...chosen, last]
  if (gates.length !== count) throw new Error('通行条件を付ける下り階段が足りない')
  return { goalRoom: goal.room, gates }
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

const isInside = ({ x, y, width, height }: Room, cell: { x: number; y: number }): boolean =>
  cell.x >= x && cell.x < x + width && cell.y >= y && cell.y < y + height
/** 部屋を囲む壁のマスか */
const isOnWall = ({ x, y, width, height }: Room, cell: { x: number; y: number }): boolean =>
  isInside({ x: x - 1, y: y - 1, width: width + 2, height: height + 2, wing: 0 }, cell)
