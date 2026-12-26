import type { Position } from '../generated/save-data.ts'
import { doorAt, elevatorsAt, isSameCell, placeOf, type Cell, MARK } from './cells.ts'
import { ownedParts } from './elements.ts'
import type { DeepReadonly, Game } from './game.ts'
import { accept, reject, type Accepted, type Rejected } from './result.ts'

// 通行条件（REQ-167）

export function isAchieved({ scenario }: Game, conditionId: string | null): boolean {
  return conditionId === null || scenario?.conditions.find(({ id }) => id === conditionId)?.achieved === true
}

/** 必要なものが揃っている条件を達成済みにし、使ったキーアイテムを使用済みにする（REQ-167） */
export function achieve(game: Game, conditionIds: readonly (string | null)[]): Accepted {
  const { scenario } = game
  if (!scenario) return accept(game)
  const owned = ownedParts(scenario)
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

/** パーティが、今いる階のそのマスにあるドアを通ろうとする。条件が揃っていれば達成する。ドアがなければ、そのまま通れる */
export function openDoor(game: Game, cell: Cell): Accepted | Rejected {
  const door = doorAt(placeOf(game).floor, cell)
  if (!door) return accept(game)
  if (door.locked) return reject('DoorLocked')
  const opened = achieve(game, [door.conditionId])
  return isAchieved(opened.game, door.conditionId) ? opened : reject('ConditionUnmet')
}

/** 今いるマスの階段とエレベーターの条件。エレベーターでは、止まるどの階の条件も達成できる */
export function achieveHere(game: Game): Accepted {
  const { dungeon, position, floor } = placeOf(game)
  const stairs = floor.stairs.filter((cell) => isSameCell(cell, position))
  const stops = elevatorsAt(dungeon, position).flatMap((elevator) => elevator.stops)
  return achieve(
    game,
    [...stairs, ...stops].map(({ conditionId }) => conditionId),
  )
}

/** パーティが見つけた条件の ID。達成したものと、今の形状で見たことのあるドア・階段・エレベーターに付いているもの */
export function knownConditions({ scenario, dungeon }: Game): ReadonlySet<string> {
  const achieved = scenario?.conditions.filter((condition) => condition.achieved).map(({ id }) => id) ?? []
  const floors = dungeon?.floors ?? []
  const isExplored = ({ depth, x, y }: DeepReadonly<Position>) =>
    floors[depth - 1]?.explored[y]?.[x] === MARK.Seen
  const seen = [
    ...floors.flatMap(({ depth, doors, stairs }) =>
      [...doors.filter(({ hidden }) => !hidden), ...stairs].filter(({ x, y }) => isExplored({ depth, x, y })),
    ),
    // どの階のマスでも、止まる全ての階の条件が分かる
    ...(dungeon?.elevators ?? []).flatMap(({ stops }) =>
      stops.some(({ position }) => isExplored(position)) ? stops : [],
    ),
  ]
  return new Set([...achieved, ...seen.flatMap(({ conditionId }) => conditionId ?? [])])
}
