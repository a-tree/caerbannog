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
  MARK,
} from './cells.ts'
import { achieveHere } from './conditions.ts'
import type { DeepReadonly, Game } from './game.ts'
import { isWiped, release } from './party.ts'
import { giveUp } from './pursuit.ts'
import { accept, type Accepted, type Context, type GameEvent } from './result.ts'
import { reachGoal } from './scenario.ts'
import { floorTrapOf, harm, teleportTarget } from './traps.ts'

// 着くマスを決め、着いたマスの罠とイベントを起こす。罠の効果は traps.ts

/** 着いた結果。turn を進めるのと、next の処理は、呼ぶ側が行う */
export interface Arrival extends Accepted {
  /** 着いた後に続くこと。Town は街に戻る。RegisterWarp は、ワープ先 warp を登録する（REQ-139） */
  readonly next: 'Stay' | 'Town' | { readonly kind: 'RegisterWarp'; readonly warp: string }
}

type Trap = DungeonView['floors'][number]['traps'][number]

/** 床の罠を避ける呪文（REQ-56） */
const FLOATS = 'litofeit'

/**
 * 着くマス。モンスターパーティがいれば、同じ区画の、歩いて最も近い空きマスにする（REQ-158）。
 * 同じ近さなら左、次に上を選ぶ。階段などの着く先には必ず空きがある（findViolations で調べる）
 */
export function landingAt(dungeon: DungeonView, target: DeepReadonly<Position>): Position {
  const cell = findLanding(dungeon, target)
  if (!cell) throw new Error('区画に空きマスがない')
  return cell
}

/** landingAt と同じだが、空きがなければ undefined。目印は、狭い区画や落とし穴のマスにもあるので、空かないことがある（REQ-240） */
export function findLanding(dungeon: DungeonView, target: DeepReadonly<Position>): Position | undefined {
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
  return undefined
}

/**
 * 階段・エレベーター・落とし穴・呪文で、別の階の target へ移る。
 * 物は拾わず（REQ-173）、元の階の追跡をやめさせる（REQ-125）
 */
export function travel(game: Game, target: DeepReadonly<Position>, context: Context): Arrival {
  const { dungeon, floor } = placeOf(game)
  const left = withFloor(dungeon, {
    ...floor,
    monsters: floor.monsters.map((party) => ({
      ...giveUp(party),
      dazed: false,
    })),
  })
  return arrive(
    {
      ...game,
      dungeon: left,
      party: { ...game.party, position: landingAt(left, target) },
    },
    context,
  )
}

/** 今いるマスに着いたものとして、罠、イベント、通行条件、目的の順に処理する（REQ-166, 167, 187）。拾うのは、その前に済ませておく */
export function arrive(moved: Game, context: Context): Arrival {
  const game = release(moved)
  const { position, floor } = placeOf(game)
  const trap = floor.traps.find((t) => t.state !== 'Disarmed' && isSameCell(t, position))
  if (!trap || isFloating(game)) return visit(game)
  return spring(reveal(game, trap), trap, context, visit)
}

/** 床の罠を避けているか（REQ-56） */
export const isFloating = ({ party }: Game): boolean =>
  party.activeEffects.some(({ spell }) => spell === FLOATS)

/** 罠のマスに着かずに、罠を作動させる（REQ-58）。ほかへ移らなければ、今いるマスのイベントなどは起きない */
export const springNearby = (game: Game, trap: Trap, context: Context): Arrival =>
  spring(game, trap, context, (stayed) => ({ ...accept(stayed), next: 'Stay' }))

/** 罠を見つけた状態にする。入力を待たずに離れることもあるので、立ったマスも地図に残す（REQ-185） */
function reveal(game: Game, trap: Trap): Game {
  const { dungeon, position, floor } = placeOf(game)
  const traps = floor.traps.map((t) => (t === trap ? { ...t, state: 'Discovered' as const } : t))
  const explored = floor.explored.map((row, y) =>
    y === position.y ? `${row.slice(0, position.x)}${MARK.Seen}${row.slice(position.x + 1)}` : row,
  )
  return { ...game, dungeon: withFloor(dungeon, { ...floor, traps, explored }) }
}

/** 罠の作動と、その後に続くこと。別のマスへ移らなかったときだけ、続けて stay を行う */
function spring(game: Game, trap: Trap, context: Context, stay: (game: Game) => Arrival): Arrival {
  const { events, ...rest } = affect(game, trap, context, stay)
  return { ...rest, events: [{ type: 'TrapSprung', trapType: trap.trapType }, ...events] }
}

function affect(
  game: Game,
  { trapType, dropsTo }: Trap,
  context: Context,
  stay: (game: Game) => Arrival,
): Arrival {
  const trap = floorTrapOf(trapType, context.tables)
  switch (trap.effect) {
    // 着く先は必ず下の階なので、続けて落ちても終わる
    case 'Fall':
      if (!dropsTo) throw new Error('落とし穴に、落ちる先がない')
      return travel(game, dropsTo, context)
    case 'Teleport': {
      const position = teleportTarget(game, context)
      return position ? arrive({ ...game, party: { ...game.party, position } }, context) : stay(game)
    }
    case 'Pit':
    case 'Arrow':
    case 'SleepGas':
    case 'Hold': {
      const harmed = harm(game, trap, context)
      if (isWiped(harmed.game)) return { ...harmed, next: 'Stay' }
      const stayed = stay(harmed.game)
      return { ...stayed, events: [...harmed.events, ...stayed.events] }
    }
  }
}

/** 罠の後に、イベント、通行条件、目的の順に処理する */
function visit(game: Game): Arrival {
  const { dungeon, position, floor } = placeOf(game)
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
