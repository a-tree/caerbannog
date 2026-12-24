import type { Position } from '../generated/save-data.ts'
import { mapAreas } from './areas.ts'
import {
  canStep,
  floorAt,
  isSameCell,
  isSamePlace,
  monsterAt,
  placeOf,
  STEPS,
  withFloor,
  type Cell,
  type DungeonView,
} from './cells.ts'
import { achieveHere } from './conditions.ts'
import type { DeepReadonly, Game } from './game.ts'
import { accept, type Accepted, type GameEvent } from './result.ts'
import { reachGoal } from './scenario.ts'

// 着くマスを決め、着いたマスの罠とイベントを起こす。落とし穴以外の罠は、T-10 ができてから Issue #8 で足す

/** 着いた結果。turn を進めるのと、next の処理は、呼ぶ側が行う */
export interface Arrival extends Accepted {
  /** 着いた後に続くこと。Town は街に戻る。RegisterWarp は、ワープ先 warp を登録する（REQ-139） */
  readonly next: 'Stay' | 'Town' | { readonly kind: 'RegisterWarp'; readonly warp: string }
}

/** 床の罠を避ける呪文（REQ-56） */
const FLOATS = 'litofeit'

/**
 * 着くマス。モンスターパーティがいれば、同じ区画の、歩いて最も近い空きマスにする（REQ-158）。
 * 同じ近さなら左、次に上を選ぶ。target は区画（AreaMap の Area）の中のマスに限る（階段などの着く先は findViolations で調べる）。
 * ドア・落とし穴・街へのワープ地点は1マスだけの区画なので、モンスターがいると着く所がない。ドアに置いた目印へ飛ぶときの着き先は Issue #11 で決める
 */
export function landingAt(dungeon: DungeonView, target: DeepReadonly<Position>): Position {
  const { depth } = target
  const floor = floorAt(dungeon, depth)
  const areas = mapAreas(dungeon)
  const area = areas.at(target)
  let ring: Cell[] = [{ x: target.x, y: target.y }]
  const visited = new Set<string>()
  while (ring.length > 0) {
    const [nearest] = ring.filter((cell) => !monsterAt(floor, cell)).sort((a, b) => a.x - b.x || a.y - b.y)
    if (nearest) return { depth, ...nearest }
    ring = ring.flatMap((cell) =>
      Object.values(STEPS).flatMap(({ dx, dy }) => {
        const next = { x: cell.x + dx, y: cell.y + dy }
        const key = `${next.x},${next.y}`
        if (visited.has(key) || areas.at({ depth, ...next }) !== area || !canStep(floor, cell, next))
          return []
        visited.add(key)
        return [next]
      }),
    )
  }
  throw new Error('区画に空きマスがない')
}

/**
 * 階段・エレベーター・落とし穴で、別の階の target へ移る。
 * 物は拾わず（REQ-173）、元の階の追跡をやめさせる（REQ-125）
 */
export function travel(game: Game, target: DeepReadonly<Position>): Arrival {
  const { dungeon, floor } = placeOf(game)
  const left = withFloor(dungeon, {
    ...floor,
    monsters: floor.monsters.map((party) => ({
      ...party,
      mode: party.mode === 'Hostile' ? 'IdleWandering' : party.mode,
      lostSightTurns: 0,
      dazed: false,
    })),
  })
  return arrive({
    ...game,
    dungeon: left,
    party: { ...game.party, position: landingAt(left, target) },
  })
}

/** 今いるマスに着いたものとして、罠、イベント、通行条件、目的の順に処理する（REQ-166, 167, 187）。拾うのは、その前に済ませておく */
export function arrive(game: Game): Arrival {
  const { dungeon, position, floor } = placeOf(game)
  const pit = game.party.activeEffects.some(({ spell }) => spell === FLOATS)
    ? undefined
    : floor.traps.find((trap) => trap.dropsTo && trap.state !== 'Disarmed' && isSameCell(trap, position))
  if (pit?.dropsTo) {
    const traps = floor.traps.map((trap) => (trap === pit ? { ...trap, state: 'Discovered' as const } : trap))
    // 入力を待たずに離れるので、立ったマスをここで記録する。DarkZone でも、穴の場所が地図に残る（REQ-185）
    const explored = floor.explored.map((row, y) =>
      y === position.y ? `${row.slice(0, position.x)}1${row.slice(position.x + 1)}` : row,
    )
    // 着く先は必ず下の階なので、続けて落ちても終わる
    const fallen = travel(
      { ...game, dungeon: withFloor(dungeon, { ...floor, traps, explored }) },
      pit.dropsTo,
    )
    return { ...fallen, events: [{ type: 'TrapSprung', trapType: pit.trapType }, ...fallen.events] }
  }
  const occurred = triggerOneTimeEvents(game)
  const repeatable = floor.repeatableEvents.filter((event) => isSameCell(event, position))
  const achieved = achieveHere(occurred.game)
  // イベントで揃うこともあるので、最後に調べる
  const reached = isSamePlace(dungeon.goalAt, position) ? reachGoal(achieved.game) : accept(achieved.game)
  return {
    ...reached,
    events: [
      ...occurred.events,
      ...repeatable.map(({ definitionId }) => ({ type: 'RepeatableEventOccurred' as const, definitionId })),
      ...achieved.events,
      ...reached.events,
    ],
    next: nextOf(reached.game, repeatable),
  }
}

function nextOf(
  { scenario }: Game,
  events: DungeonView['floors'][number]['repeatableEvents'],
): Arrival['next'] {
  if (events.some(({ effect }) => effect === 'TownWarp')) return 'Town'
  const warp = scenario?.warpDestinations.find(
    ({ id, registered }) => !registered && events.some(({ warpDestinationId }) => warpDestinationId === id),
  )
  return warp ? { kind: 'RegisterWarp', warp: warp.id } : 'Stay'
}

/** イベントA を起こし、マスから消す。与えるキーアイテムは専用の枠に入る（REQ-104） */
function triggerOneTimeEvents(game: Game): Pick<Accepted, 'game' | 'events'> {
  const { dungeon, scenario, position, floor } = placeOf(game)
  const here = floor.oneTimeEvents
    .filter((event) => isSameCell(event, position))
    .map(({ eventId }) => eventId)
  if (here.length === 0) return { game, events: [] }
  const triggered = scenario.events.filter(({ id }) => here.includes(id))
  const granted = triggered.flatMap(({ grants }) => grants)
  const events: GameEvent[] = triggered.flatMap(({ id, grants }) => [
    { type: 'OneTimeEventOccurred' as const, event: id },
    ...grants.map((keyItem) => ({ type: 'KeyItemFound' as const, keyItem })),
  ])
  return {
    game: {
      ...game,
      scenario: {
        ...scenario,
        events: scenario.events.map((e) => (here.includes(e.id) ? { ...e, occurred: true } : e)),
        keyItems: scenario.keyItems.map((k) => (granted.includes(k.id) ? { ...k, state: 'Held' } : k)),
      },
      dungeon: withFloor(dungeon, {
        ...floor,
        oneTimeEvents: floor.oneTimeEvents.filter(({ eventId }) => !here.includes(eventId)),
      }),
    },
    events,
  }
}
