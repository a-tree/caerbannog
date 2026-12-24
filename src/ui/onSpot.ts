import { isSameCell, placeOf } from '../domain/cells.ts'
import type { Game } from '../domain/game.ts'
import type { Command } from '../domain/turn.ts'
import type { MenuItem } from './menu.ts'
import type { Tables } from '../domain/tables.ts'
import { warpName } from './scenarioText.ts'

// マスに着いて、その場で開くメニュー（docs/design/ui.md の「開く画面と選ぶ順」）

/** 別のマスに着いたか。ダンジョンを出たときは false */
export function hasArrived({ party: before }: Game, { party: after }: Game): boolean {
  const [from, to] = [before.position, after.position]
  return from !== null && to !== null && (from.depth !== to.depth || !isSameCell(from, to))
}

export const DECLINE_WARP: Command = { type: 'DeclineWarp' }
interface WarpItem extends MenuItem {
  readonly command: Command
}
/** ワープ先の枠が一杯のときの選択肢（REQ-161）。押し間違いで失わないように、「見送る」を先頭に置く */
export function warpItems(game: Game, tables: Tables): WarpItem[] {
  const { dungeon, scenario } = placeOf(game)
  const removals: { label: string; command: Command }[] = [
    ...dungeon.markers.map((position) => ({
      label: `目印（地下${position.depth}階の ${position.x}, ${position.y}）を消す`,
      command: { type: 'RegisterWarp' as const, replace: { kind: 'Marker' as const, position } },
    })),
    ...scenario.warpDestinations
      .filter(({ registered }) => registered)
      .map(({ id }) => ({
        label: `${warpName(id, game, tables)}を消す`,
        command: { type: 'RegisterWarp' as const, replace: { kind: 'Warp' as const, id } },
      })),
  ]
  return [
    { id: 'decline', key: 'q', label: '登録を見送る', command: DECLINE_WARP },
    ...removals.map((item, i) => ({ id: String(i), key: String(i + 1), ...item })),
  ]
}
