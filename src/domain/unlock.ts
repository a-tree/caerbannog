import {
  canStep,
  doorAt,
  isGround,
  placeOf,
  STEPS,
  withFloor,
  type Direction,
  type FloorView,
} from './cells.ts'
import type { Game } from './game.ts'
import { accept, reject, type Accepted, type Context, type Rejected } from './result.ts'
import { rowOf } from './tables.ts'

/** 技能で鍵を開ける。DESTO は fieldSpells.ts の castInField から、unlockFrom を使う */
export interface UnlockCommand {
  readonly type: 'UnlockDoor'
  readonly character: number
  /** パーティから見た、ドアの方向 */
  readonly direction: Direction
}

type Door = FloorView['doors'][number]

/** その方向の隣にある、発見済みの施錠ドア。斜めには出入りできないので、縦と横だけになる */
export function lockedDoorToward(game: Game, direction: Direction): Door | undefined {
  const { position, floor } = placeOf(game)
  const { dx, dy } = STEPS[direction]
  const to = { x: position.x + dx, y: position.y + dy }
  const door = canStep(floor, position, to) ? doorAt(floor, to) : undefined
  return door?.locked ? door : undefined
}

/** 施錠ドアを開けてみる（REQ-59, 60）。失敗しても turn は進む。turn は呼ぶ側が進める */
export function unlockDoor(
  game: Game,
  { character, direction }: UnlockCommand,
  { dice, rules, tables }: Context,
): Accepted | Rejected {
  const member = game.roster.find(({ id }) => id === character)
  if (!member || !game.party.members.includes(character)) return reject('NotInParty')
  if (member.status !== 'Ok') return reject('NotOk')
  const skill = rowOf(tables.exploration.classes, member.class).unlock
  if (!skill) return reject('CannotUnlock')
  const door = lockedDoorToward(game, direction)
  if (!door) return reject('NotLocked')

  const percent = Math.min(rules.exploration.maxPercent, skill.percent + skill.perLevel * member.level)
  if (!dice.chance({ kind: 'UnlockSucceeds', character }, percent / 100)) {
    return accept(game, [{ type: 'UnlockFailed', character }])
  }
  return open(game, door, character)
}

/** 呪文で、まっすぐ先の施錠ドアを必ず開ける（REQ-59, 71）。最初の壁かドアで止まり、モンスターには遮られない。見つけていない隠しドアは、壁と区別しない */
export function unlockFrom(game: Game, character: number, direction: Direction, range: number): Accepted {
  const { position, floor } = placeOf(game)
  const { dx, dy } = STEPS[direction]
  for (let i = 1; i <= range; i++) {
    const cell = { x: position.x + dx * i, y: position.y + dy * i }
    if (isGround(floor, cell)) continue
    const door = doorAt(floor, cell)
    if (door?.locked && !door.hidden) return open(game, door, character)
    break
  }
  return accept(game, [{ type: 'SpellMissed' }])
}

function open(game: Game, door: Door, character: number): Accepted {
  const { dungeon, floor } = placeOf(game)
  const doors = floor.doors.map((d) => (d === door ? { ...d, locked: false } : d))
  return accept({ ...game, dungeon: withFloor(dungeon, { ...floor, doors }) }, [
    { type: 'DoorUnlocked', character },
  ])
}
