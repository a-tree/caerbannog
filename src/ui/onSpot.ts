import { isSameCell, isSamePlace, placeOf, type Direction } from '../domain/cells.ts'
import type { DeepReadonly, Game } from '../domain/game.ts'
import { lockedDoorToward } from '../domain/unlock.ts'
import type { Position } from '../generated/save-data.ts'
import type { Command, Reason } from '../domain/turn.ts'
import type { MenuItem } from './menu.ts'
import { disabledBy } from './messages.ts'
import type { Tables } from '../domain/tables.ts'
import { warpName } from './scenarioText.ts'

// マスに着いて、その場で開くメニュー（docs/design/ui.md の「開く画面と選ぶ順」）

/** 別のマスに着いたか。ダンジョンを出たときは false */
export function hasArrived({ party: before }: Game, { party: after }: Game): boolean {
  const [from, to] = [before.position, after.position]
  return from !== null && to !== null && (from.depth !== to.depth || !isSameCell(from, to))
}

export const DECLINE_WARP: Command = { type: 'DeclineWarp' }
interface CommandItem extends MenuItem {
  readonly command: Command
}
/** ワープ先の枠が一杯のときの選択肢（REQ-161）。押し間違いで失わないように、「見送る」を先頭に置く */
export function warpItems(game: Game, tables: Tables): CommandItem[] {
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
    { id: 'decline', key: 'q', label: '登録を見送る', command: DECLINE_WARP, goesBack: true },
    ...removals.map((item, i) => ({ id: String(i), key: String(i + 1), ...item })),
  ]
}

/** 施錠ドアを通ろうとした場所と方向 */
export interface DoorAttempt {
  readonly position: DeepReadonly<Position>
  readonly direction: Direction
}
/** 通ろうとした施錠ドアの前に、まだいるか（REQ-177）。開けるか、離れれば false */
export function isAtLockedDoor(game: Game, attempt: DoorAttempt | null): attempt is DoorAttempt {
  const { position } = game.party
  if (!attempt || !position || !isSamePlace(position, attempt.position)) return false
  return lockedDoorToward(game, attempt.direction) !== undefined
}

export const NO_UNLOCKER = '鍵を開けられる THIEF か NINJA がいません'
/** 施錠ドアを技能で開ける者の選択肢（REQ-177）。開けられない者は、選ぶと理由を示す */
export function unlockerItems(
  { party, roster }: Game,
  direction: Direction,
  check: (command: Command) => Reason | null,
): CommandItem[] {
  return party.members.map((character, i) => {
    const command: Command = { type: 'UnlockDoor', character, direction }
    const label = roster.find(({ id }) => id === character)?.name ?? ''
    return { id: String(character), key: String(i + 1), label, command, disabled: disabledBy(check(command)) }
  })
}
