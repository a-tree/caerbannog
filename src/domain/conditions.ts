import { elevatorsAt, isSameCell, placeOf } from './cells.ts'
import type { Game } from './game.ts'
import { accept, type Accepted } from './result.ts'

// 通行条件（REQ-167）

export function isAchieved({ scenario }: Game, conditionId: string | null): boolean {
  return conditionId === null || scenario?.conditions.find(({ id }) => id === conditionId)?.achieved === true
}

/** 必要なものが揃っている条件を達成済みにし、使ったキーアイテムを使用済みにする（REQ-167） */
export function achieve(game: Game, conditionIds: readonly (string | null)[]): Accepted {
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
export function achieveHere(game: Game): Accepted {
  const { dungeon, position, floor } = placeOf(game)
  const stairs = floor.stairs.filter((cell) => isSameCell(cell, position))
  const stops = elevatorsAt(dungeon, position).flatMap((elevator) => elevator.stops)
  return achieve(
    game,
    [...stairs, ...stops].map(({ conditionId }) => conditionId),
  )
}
