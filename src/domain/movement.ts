import type { Item, Position } from '../generated/save-data.ts'
import { mapAreas } from './areas.ts'
import {
  doorAt,
  elevatorsAt,
  floorAt,
  isGround,
  isSameCell,
  monsterAt,
  withFloor,
  type Cell,
  type DungeonView,
  type FloorView,
} from './cells.ts'
import { addItem, definitionOf, hasCurseSense, withCharacters } from './equipment.ts'
import type { DeepReadonly, Game } from './game.ts'
import { accept, reject, type Accepted, type Context, type GameEvent, type Rejected } from './result.ts'
import type { Tables } from './tables.ts'
import { hasLandmark, recordSeen, visibleMonsters } from './vision.ts'

// ダンジョンに入る、歩く、拾う。
// 着いたマスの罠とイベント、階段は Issue #8、モンスターとの接触は Issue #9 と #10 で足す

const STEPS = {
  Left: { dx: -1, dy: 0 },
  Down: { dx: 0, dy: 1 },
  Up: { dx: 0, dy: -1 },
  Right: { dx: 1, dy: 0 },
  UpLeft: { dx: -1, dy: -1 },
  UpRight: { dx: 1, dy: -1 },
  DownLeft: { dx: -1, dy: 1 },
  DownRight: { dx: 1, dy: 1 },
} as const
export type Direction = keyof typeof STEPS

export type MovementCommand =
  /** pickUp は、m の移動なら false（REQ-38） */
  | { readonly type: 'Move'; readonly direction: Direction; readonly pickUp: boolean }
  | { readonly type: 'PickUp' }

/** ダンジョンの中の Game から、位置と形状とシナリオを取り出す */
function placeOf({ dungeon, scenario, party: { position } }: Game) {
  if (!dungeon || !scenario || !position) throw new Error('ダンジョンの中にいない')
  return { dungeon, scenario, position, floor: floorAt(dungeon, position.depth) }
}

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
  return accept(recordSeen(entered, tables))
}

/** 行動可能な者がパーティにいるか */
export function hasAbleMember({ party, roster }: Game): boolean {
  return roster.some((c) => party.members.includes(c.id) && c.status === 'Ok')
}

/**
 * 着くマス。モンスターパーティがいれば、同じ区画の、歩いて最も近い空きマスにする（REQ-158）。
 * 同じ近さなら左、次に上を選ぶ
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

/** 地形として隣のマスへ動けるか。角とドアは斜めに通れない。施錠と条件は見ない */
function canStep(floor: FloorView, from: Cell, to: Cell): boolean {
  const isDoor = (cell: Cell) => doorAt(floor, cell)?.hidden === false
  if (!isGround(floor, to) && !isDoor(to)) return false
  if (from.x === to.x || from.y === to.y) return true
  const corners = [
    { x: from.x, y: to.y },
    { x: to.x, y: from.y },
  ]
  return [from, to, ...corners].every((cell) => isGround(floor, cell))
}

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

  // 前のターンの間に見えるようになった所も、離れる前に記録する
  const left = recordSeen(opened.game, context.tables)
  const arrived = recordSeen({ ...left, party: { ...left.party, position: to } }, context.tables)
  const taken = picksUp ? takeItems(arrived, context) : accept(arrived)
  const achieved = achieveHere(taken.game)
  return accept(achieved.game, [...opened.events, ...taken.events, ...achieved.events])
}

/** 大文字の移動を、この1歩で止めるか（REQ-36）。before は歩く前、after は次の入力を待つ状態 */
export function stopsRun(
  before: Game,
  { game: after, events }: Pick<Accepted, 'game' | 'events'>,
  tables: Tables,
): boolean {
  const { position } = after.party
  if (after.mode !== 'Exploration' || after.phase.kind !== 'Input' || !position) return true
  if (events.length > 0 || hasLandmark(after.dungeon, position)) return true
  const known = visibleMonsters(before, tables)
  return visibleMonsters(after, tables).some((id) => !known.includes(id))
}

// --- 拾う ----------------------------------------------------------------------

function pickUp(game: Game, context: Context): Accepted | Rejected {
  const taken = takeItems(game, context)
  if (taken.events.every(({ type }) => type === 'ItemLeft')) {
    return reject(taken.events.length > 0 ? 'NoRoom' : 'NothingToPick')
  }
  const achieved = achieveHere(taken.game)
  return accept(achieved.game, [...taken.events, ...achieved.events])
}

/** 足元のキーアイテムと、持てるアイテムを全て拾う。持てない物は床に残す（REQ-37, 41） */
function takeItems(game: Game, context: Context): Accepted {
  const { dungeon, scenario, position, floor } = placeOf(game)
  const isHere = (cell: Cell) => isSameCell(cell, position)
  const found = floor.keyItems.filter(isHere).map(({ keyItemId }) => keyItemId)
  const events: GameEvent[] = found.map((keyItem) => ({ type: 'KeyItemFound', keyItem }))

  let current = game
  const left = floor.items.filter((placed) => {
    if (!isHere(placed)) return true
    const taken = giveToFirst(current, placed.item, context)
    if (!taken) events.push({ type: 'ItemLeft', definitionId: placed.item.definitionId })
    else {
      current = taken.game
      events.push(...taken.events)
    }
    return !taken
  })
  if (events.length === 0) return accept(game)
  return accept(
    {
      ...current,
      scenario: {
        ...scenario,
        keyItems: scenario.keyItems.map((k) => (found.includes(k.id) ? { ...k, state: 'Held' } : k)),
      },
      dungeon: withFloor(dungeon, {
        ...floor,
        items: left,
        keyItems: floor.keyItems.filter((placed) => !isHere(placed)),
      }),
    },
    events,
  )
}

/** 並び順で、空きのある最初の者に持たせる。誰も持てなければ null。BISHOP がいれば、呪いが判明する（REQ-118） */
function giveToFirst(game: Game, item: DeepReadonly<Item>, context: Context): Accepted | null {
  const detected =
    hasCurseSense(game) && !item.curseKnown && definitionOf(item.definitionId, context.tables).cursed
  const received = detected ? { ...item, curseKnown: true } : item
  for (const id of game.party.members) {
    const member = game.roster.find((c) => c.id === id)
    const inventory = member && addItem(member.inventory, received, context)
    if (!inventory) continue
    const { definitionId, quantity } = item
    return accept(withCharacters(game, { ...member, inventory }), [
      { type: 'ItemPickedUp', character: id, definitionId, quantity },
      ...(detected ? [{ type: 'CurseDetected' as const, character: id, item: item.id }] : []),
    ])
  }
  return null
}

// --- 通行条件 ------------------------------------------------------------------

function isAchieved({ scenario }: Game, conditionId: string | null): boolean {
  return conditionId === null || scenario?.conditions.find(({ id }) => id === conditionId)?.achieved === true
}

/** 必要なものが揃っている条件を達成済みにし、使ったキーアイテムを使用済みにする（REQ-167） */
function achieve(game: Game, conditionIds: readonly (string | null)[]): Accepted {
  const { scenario } = game
  if (!scenario) return accept(game)
  const owned = new Set([
    ...scenario.keyItems.filter(({ state }) => state !== 'NotFound').map(({ id }) => id),
    ...scenario.events.filter(({ occurred }) => occurred).map(({ id }) => id),
  ])
  const met = scenario.conditions.filter(
    ({ id, achieved, requires }) =>
      !achieved && conditionIds.includes(id) && requires.every((required) => owned.has(required)),
  )
  if (met.length === 0) return accept(game)
  const used = new Set(met.flatMap(({ requires }) => requires))
  return accept(
    {
      ...game,
      scenario: {
        ...scenario,
        keyItems: scenario.keyItems.map((k) => (used.has(k.id) ? { ...k, state: 'Used' } : k)),
        conditions: scenario.conditions.map((c) => (met.includes(c) ? { ...c, achieved: true } : c)),
      },
    },
    met.map(({ id }) => ({ type: 'ConditionAchieved', condition: id })),
  )
}

/** 今いるマスの階段とエレベーターの条件。エレベーターでは、止まるどの階の条件も達成できる */
function achieveHere(game: Game): Accepted {
  const { dungeon, position, floor } = placeOf(game)
  const stairs = floor.stairs.filter((cell) => isSameCell(cell, position))
  const stops = elevatorsAt(dungeon, position).flatMap((elevator) => elevator.stops)
  return achieve(
    game,
    [...stairs, ...stops].map(({ conditionId }) => conditionId),
  )
}
