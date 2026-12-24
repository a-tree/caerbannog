import type { Scenario } from '../generated/save-data.ts'
import type { DeepReadonly } from './game.ts'

/** 手に入れた品（使用済みも）と、起きたイベントA の ID */
export const ownedParts = ({
  keyItems,
  events,
}: Pick<DeepReadonly<Scenario>, 'keyItems' | 'events'>): ReadonlySet<string> =>
  new Set([
    ...keyItems.filter(({ state }) => state !== 'NotFound').map(({ id }) => id),
    ...events.filter(({ occurred }) => occurred).map(({ id }) => id),
  ])

/**
 * 必要なもののうち、まだ手に入れていない「要素」の ID を返す関数を作る。
 * イベントと、それが与える品は同時に手に入るので、イベントの1つにまとめる（docs/design/dungeon-generation.md の「判定の方法」）
 */
export function missingElements({
  keyItems,
  events,
}: DeepReadonly<Scenario>): (requires: readonly string[]) => ReadonlySet<string> {
  const obtained = ownedParts({ keyItems, events })
  const source = new Map(
    events.flatMap(({ id, occurred, grants }) => (occurred ? [] : grants.map((item) => [item, id] as const))),
  )
  return (requires) => new Set(requires.filter((id) => !obtained.has(id)).map((id) => source.get(id) ?? id))
}
