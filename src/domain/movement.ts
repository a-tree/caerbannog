import type { Position } from '../generated/save-data.ts'
import { mapAreas } from './areas.ts'
import {
  canStep,
  doorAt,
  elevatorsAt,
  floorAt,
  isSameCell,
  monsterAt,
  placeOf,
  STEPS,
  type Cell,
  type Direction,
  type DungeonView,
} from './cells.ts'
import { achieve, achieveHere, isAchieved } from './conditions.ts'
import type { DeepReadonly, Game } from './game.ts'
import { hasAbleMember } from './party.ts'
import { pickUp, takeItems } from './pickup.ts'
import { accept, reject, type Accepted, type Context, type GameEvent, type Rejected } from './result.ts'
import type { Tables } from './tables.ts'
import { recordSeen, visibleMonsters } from './vision.ts'

// ダンジョンに入る、歩く。
// 着いたマスの罠とイベント、階段は Issue #8、モンスターとの接触は Issue #9 と #10 で足す

export type MovementCommand =
  /** pickUp は、m の移動なら false（REQ-38） */
  | { readonly type: 'Move'; readonly direction: Direction; readonly pickUp: boolean }
  | { readonly type: 'PickUp' }

// --- 入る ----------------------------------------------------------------------

/** 呼ぶ側が、街の入力待ちであることを確かめておく。着いたマスでは、罠もイベントも起きず、拾わない（REQ-166, 173） */
export function enterDungeon(game: Game, { tables }: Context): Accepted | Rejected {
  if (!hasAbleMember(game)) return reject('NoAbleMember')
  if (game.scenario?.status !== 'Active') return reject('NoActiveScenario')
  if (!game.dungeon) throw new Error('進行中のシナリオの形状がない')
  const position = landingAt(game.dungeon, game.dungeon.entrance)
  const entered: Game = {
    ...game,
    mode: 'Exploration',
    consecutiveRests: 0,
    party: { ...game.party, position },
  }
  // 着いたのがエレベーターなら、条件が揃っていれば達成になる（REQ-167）
  const { game: arrived, events } = achieveHere(entered)
  return accept(recordSeen(arrived, tables), events)
}

/**
 * 着くマス。モンスターパーティがいれば、同じ区画の、歩いて最も近い空きマスにする（REQ-158）。
 * 同じ近さなら左、次に上を選ぶ。target は区画（AreaMap の Area）の中のマスに限る。ドアのマスは1マスだけの区画なので、
 * モンスターがいると着く所がない。ドアに置いた目印へ飛ぶときの着き先は Issue #11 で決める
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

// --- 歩く ----------------------------------------------------------------------

/** 呼ぶ側が、Exploration の入力待ちで、行動可能な者がいることを確かめておく。turn は呼ぶ側が進める */
export function executeMovement(game: Game, command: MovementCommand, context: Context): Accepted | Rejected {
  return command.type === 'PickUp' ? pickUp(game, context) : move(game, command, context)
}

function move(
  game: Game,
  { direction, pickUp: picksUp }: Extract<MovementCommand, { type: 'Move' }>,
  context: Context,
): Accepted | Rejected {
  const { position, floor } = placeOf(game)
  const { dx, dy } = STEPS[direction]
  const to = { depth: position.depth, x: position.x + dx, y: position.y + dy }
  if (!canStep(floor, position, to)) return reject('Blocked')
  // 戦闘（REQ-82）と、友好的な相手（REQ-131）は Issue #10 で作る。それまでは、通れないものとして扱う
  if (monsterAt(floor, to)) return reject('Blocked')
  const door = doorAt(floor, to)
  if (door?.locked) return reject('DoorLocked')
  const opened = achieve(game, door ? [door.conditionId] : [])
  if (door && !isAchieved(opened.game, door.conditionId)) return reject('ConditionUnmet')

  const arrived = { ...opened.game, party: { ...opened.game.party, position: to } }
  const taken = picksUp ? takeItems(arrived, context) : accept(arrived)
  const achieved = achieveHere(taken.game)
  return accept(achieved.game, [...opened.events, ...taken.events, ...achieved.events])
}

/** その出来事で、大文字の移動を止めるか。REQ-36 の「罠やイベントが起きたとき」と、拾った物のあるマス */
const STOPS_RUN: Record<GameEvent['type'], boolean> = {
  ItemPickedUp: true,
  ItemLeft: true,
  KeyItemFound: true,
  ConditionAchieved: true,
  CurseDetected: true,
  WokeUp: false,
  // 移動中には起きない
  CursedItemEquipped: false,
  LeveledUp: false,
  SpellLearned: false,
  AttributeChanged: false,
  DiedOfOldAge: false,
}

/** 大文字の移動を、この1歩で止めるか（REQ-36）。before は歩く前、after は次の入力を待つ状態 */
export function stopsRun(
  before: Game,
  { game: after, events }: Pick<Accepted, 'game' | 'events'>,
  tables: Tables,
): boolean {
  const { position } = after.party
  if (after.mode !== 'Exploration' || after.phase.kind !== 'Input' || !position) return true
  if (events.some(({ type }) => STOPS_RUN[type]) || (after.dungeon && hasLandmark(after.dungeon, position))) {
    return true
  }
  const known = visibleMonsters(before, tables)
  return visibleMonsters(after, tables).some((id) => !known.includes(id))
}

/** そのマスに、足を止める物があるか（REQ-36）。見つけていない罠は、教えないように数えない */
function hasLandmark(dungeon: DungeonView, position: DeepReadonly<Position>): boolean {
  const floor = floorAt(dungeon, position.depth)
  const things: readonly Cell[] = [
    ...floor.doors,
    ...floor.stairs,
    ...floor.items,
    ...floor.keyItems,
    ...floor.oneTimeEvents,
    ...floor.repeatableEvents,
    ...floor.chests.filter(({ opened }) => !opened),
    ...floor.traps.filter(({ state }) => state === 'Discovered'),
    ...dungeon.markers.filter(({ depth }) => depth === position.depth),
  ]
  return things.some((thing) => isSameCell(thing, position)) || elevatorsAt(dungeon, position).length > 0
}
