import type { Scenario } from '../generated/save-data.ts'
import type { DeepReadonly, Game } from './game.ts'
import type { Context } from './result.ts'

/** 形状を作り直す（REQ-26, 121）。中に置いた品の分だけ、次に使う番号を進める */
export function renewDungeon(
  { nextId }: Game,
  scenario: DeepReadonly<Scenario>,
  { createDungeon, rules, tables, dice }: Context,
): Pick<Game, 'dungeon' | 'nextId'> {
  const dungeon = createDungeon(scenario, { rules, tables, dice, nextId })
  const used = dungeon.floors.flatMap(({ chests }) =>
    chests.flatMap(({ items }) => items.map(({ id }) => id)),
  )
  return { dungeon, nextId: Math.max(nextId, ...used.map((id) => id + 1)) }
}
