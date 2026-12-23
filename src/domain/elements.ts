import type { Scenario } from '../generated/save-data.ts'
import type { DeepReadonly } from './game.ts'

/**
 * 必要なもののうち、まだ手に入れていない「要素」の ID を返す関数を作る。
 * イベントと、それが与える品は同時に手に入るので、イベントの1つにまとめる（docs/design/dungeon-generation.md の「判定の方法」）
 */
export function missingElements({
  keyItems,
  events,
}: DeepReadonly<Scenario>): (requires: readonly string[]) => ReadonlySet<string> {
  const obtained = new Set([
    ...keyItems.filter((item) => item.state !== 'NotFound').map((item) => item.id),
    ...events.filter((event) => event.occurred).map((event) => event.id),
  ])
  const source = new Map(
    events.flatMap(({ id, occurred, grants }) => (occurred ? [] : grants.map((item) => [item, id] as const))),
  )
  return (requires) => new Set(requires.filter((id) => !obtained.has(id)).map((id) => source.get(id) ?? id))
}
