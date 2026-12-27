import { isSameCell, isSamePlace, placeOf, type Direction } from '../domain/cells.ts'
import { chestHere, isTrapKnown, type ChestCommand } from '../domain/chest.ts'
import type { DeepReadonly, Game } from '../domain/game.ts'
import { trapToward, type TrapTarget } from '../domain/disarm.ts'
import { lockedDoorToward } from '../domain/unlock.ts'
import type { Position } from '../generated/save-data.ts'
import type { Command, Reason } from '../domain/turn.ts'
import type { MenuItem } from './menu.ts'
import { disabledBy } from './messages.ts'
import type { Tables } from '../domain/tables.ts'
import { trapTextOf } from '../domain/traps.ts'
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
  game: Game,
  direction: Direction,
  check: (command: Command) => Reason | null,
): CommandItem[] {
  return memberItems(game, check, (character) => ({ type: 'UnlockDoor', character, direction }))
}

export const NO_DESTO = 'DESTO を唱えられる者がいません'
/** 施錠ドアを DESTO で開ける者の選択肢（REQ-177） */
export const destoItems = (
  game: Game,
  direction: Direction,
  check: (command: Command) => Reason | null,
): CommandItem[] =>
  memberItems(game, check, (character) => ({ type: 'CastInField', character, spell: 'desto', direction }))

/** 解除しようとした場所と、罠の場所 */
export interface TrapAttempt {
  readonly position: DeepReadonly<Position>
  readonly target: TrapTarget
}
/** 解除しようとした罠が残っていて、まだその前にいるか（REQ-57） */
export function isAtTrap(game: Game, attempt: TrapAttempt | null): attempt is TrapAttempt {
  const { position } = game.party
  if (!attempt || !position || !isSamePlace(position, attempt.position)) return false
  return trapToward(game, attempt.target) !== undefined
}

/** 罠を解除する者の選択肢（REQ-57） */
export const disarmerItems = (
  game: Game,
  target: TrapTarget,
  check: (command: Command) => Reason | null,
): CommandItem[] => memberItems(game, check, (character) => ({ type: 'DisarmTrap', character, target }))

/** 撃つ者の選択肢（REQ-63, 72）。撃てるかどうかは、方向によらない */
export const shooterItems = (game: Game, check: (command: Command) => Reason | null): CommandItem[] =>
  memberItems(game, check, (character) => ({ type: 'Shoot', character, direction: 'Up' }))

/** 宝箱にすること（REQ-176）と、担当者への聞き方 */
export const CHEST_ACTIONS = [
  { id: 'InspectChest', key: 'i', label: '調べる', prompt: '誰が宝箱を調べますか？' },
  { id: 'OpenChest', key: 'o', label: '開ける', prompt: '誰が宝箱を開けますか？' },
  { id: 'DisarmChest', key: 'd', label: '罠を外す', prompt: '誰が宝箱の罠を外しますか？' },
  { id: 'Calfo', key: 'c', label: 'CALFO を唱える', prompt: '誰が CALFO を唱えますか？' },
] as const
export type ChestAction = ChestCommand['type'] | 'Calfo'
export const NO_CALFO = 'CALFO を唱えられる者がいません'

/** 宝箱を担当する者の選択肢（REQ-176）。CALFO なら、唱える者 */
export const chestWorkerItems = (
  game: Game,
  type: ChestAction,
  check: (command: Command) => Reason | null,
): CommandItem[] =>
  memberItems(game, check, (character) =>
    // 足元の宝箱には、方向によらず効く
    type === 'Calfo'
      ? { type: 'CastInField', character, spell: 'calfo', direction: 'Up' }
      : { type, character },
  )

/** 宝箱について分かっていること。見破った罠を、メニューの見出しに示す（REQ-192） */
export function chestTitle(game: Game, tables: Tables): string {
  const chest = chestHere(game)
  if (!chest || !isTrapKnown(chest)) return '宝箱: どうしますか？'
  const trap = chest.trap ? trapTextOf(chest.trap.trapType, tables).name : 'なし'
  return `宝箱（罠: ${trap}）: どうしますか？`
}

/** パーティの者を並び順に並べる。その操作ができない者は、選ぶと理由を示す */
function memberItems(
  { party, roster }: Game,
  check: (command: Command) => Reason | null,
  commandOf: (character: number) => Command,
): CommandItem[] {
  return party.members.map((character, i) => {
    const command = commandOf(character)
    const label = roster.find(({ id }) => id === character)?.name ?? ''
    return { id: String(character), key: String(i + 1), label, command, disabled: disabledBy(check(command)) }
  })
}
