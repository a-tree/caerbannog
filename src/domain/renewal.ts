import type { Scenario } from '../generated/save-data.ts'
import type { DungeonView } from './cells.ts'
import type { DeepReadonly, Game } from './game.ts'
import type { Context } from './result.ts'

/** 形状を作り直す（REQ-26, 121）。中に置いた品とモンスターの分だけ、次に使う番号を進める */
export function renewDungeon(
  { nextId }: Game,
  scenario: DeepReadonly<Scenario>,
  { createDungeon, rules, tables, dice }: Context,
): Pick<Game, 'dungeon' | 'nextId'> {
  const dungeon = createDungeon(scenario, { rules, tables, dice, nextId })
  return { dungeon, nextId: nextIdAfter(dungeon, nextId) }
}

/** 作った形状の中の品とモンスターが使った番号の、次の番号 */
export function nextIdAfter({ floors }: DungeonView, nextId: number): number {
  const used = floors.flatMap(({ chests, items, monsters }) => [
    ...chests.flatMap((chest) => chest.items.map(({ id }) => id)),
    ...items.map(({ item }) => item.id),
    ...monsters.map(({ id }) => id),
  ])
  return Math.max(nextId, ...used.map((id) => id + 1))
}
