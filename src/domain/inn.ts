import type { TownServices } from '../generated/t11-town-services.ts'
import { memberOf, withCharacters } from './equipment.ts'
import type { Game } from './game.ts'
import { gainLevel, xpForNextLevel } from './level.ts'
import { maxPoints } from './magic.ts'
import { accept, reject, type Accepted, type Context, type Rejected } from './result.ts'
import { rowOf, type Tables } from './tables.ts'

export type RoomId = TownServices['rooms'][number]['id']

/** 宿泊。規則は docs/design/town-rules.md の「宿屋」 */
export interface InnCommand {
  readonly type: 'RestAtInn'
  readonly character: number
  readonly room: RoomId
  readonly weeks: number
}

type Member = Game['roster'][number]

const roomOf = (id: RoomId, { townServices }: Tables) => rowOf(townServices.rooms, id)

/** HP が上限になるまでの週数。HP が上限か、回復しない部屋（馬小屋）なら 0 */
export function weeksToHeal(guest: Member, room: RoomId, tables: Tables): number {
  const { hp } = roomOf(room, tables)
  return hp === 0 ? 0 : Math.ceil((guest.maxHp - guest.hp) / hp)
}

/** 最初に示す週数。原作と同じく、HP が上限になるかお金がなくなるまで。1週も払えなくても、料金を示すために 1 にする */
export function suggestedWeeks(guest: Member, room: RoomId, tables: Tables): number {
  const weeks = weeksToHeal(guest, room, tables)
  const { cost } = roomOf(room, tables)
  return cost === 0 ? weeks : Math.min(weeks, Math.max(1, Math.floor(guest.gold / cost)))
}

/** 泊まる週の分の、料金、回復した後の HP、年齢 */
export function stayResult(guest: Member, room: RoomId, weeks: number, tables: Tables) {
  const { cost, hp, ageWeeks } = roomOf(room, tables)
  return {
    cost: cost * weeks,
    hp: Math.min(guest.maxHp, guest.hp + hp * weeks),
    age: guest.age + ageWeeks * weeks,
  }
}

/** 呼ぶ側が、街の入力待ちであることを確かめておく */
export function executeInn(game: Game, command: InnCommand, context: Context): Accepted | Rejected {
  const { tables } = context
  const { room, weeks } = command
  const guest = memberOf(game, command.character)
  if (!guest) return reject('NotInParty')
  if (guest.status !== 'Ok') return reject('NotOk')
  const full = weeksToHeal(guest, room, tables)
  if (!Number.isInteger(weeks) || weeks < Math.min(1, full) || weeks > full) return reject('InvalidWeeks')
  const { cost, hp, age } = stayResult(guest, room, weeks, tables)
  if (guest.gold < cost) return reject('NoGold')

  const rested: Member = { ...guest, gold: guest.gold - cost, hp, age }
  if (rested.xp < xpForNextLevel(rested, context)) {
    return accept(withCharacters(game, withFullPoints(rested, tables)))
  }
  const { character, events } = gainLevel(rested, context)
  const after = character.status === 'Lost' ? character : withFullPoints(character, tables)
  return accept(withCharacters(game, after), events)
}

function withFullPoints(guest: Member, tables: Tables): Member {
  const points = maxPoints(guest, tables)
  return { ...guest, mp: points, maxMp: points }
}
