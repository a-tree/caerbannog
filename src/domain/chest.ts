import { arrive, type Arrival } from './arrival.ts'
import { isGround, isSameCell, placeOf, STEPS, withFloor, type Direction, type FloorView } from './cells.ts'
import { chestTrapOf, harmFromChest } from './chestTraps.ts'
import { attemptDisarm, slips } from './disarm.ts'
import { memberOf } from './equipment.ts'
import type { Game } from './game.ts'
import { reveal } from './mimic.ts'
import { isWiped } from './party.ts'
import { giveItems } from './pickup.ts'
import { accept, reject, type Accepted, type Context, type GameEvent, type Rejected } from './result.ts'
import { rowOf } from './tables.ts'
import { teleportTarget } from './traps.ts'
import { divideGold } from './treasure.ts'

/** 足元の宝箱を、調べる・開ける・罠を外す（REQ-61, 62, 192） */
export interface ChestCommand {
  readonly type: 'InspectChest' | 'OpenChest' | 'DisarmChest'
  readonly character: number
}
type Chest = FloorView['chests'][number]
type Member = Game['roster'][number]
/** 宝箱に化けたモンスターに、不意を突かれた（REQ-276）。戦闘に入れるのは、呼ぶ側が行う */
export interface Ambush {
  readonly type: 'Ambushed'
  readonly game: Game
  readonly events: readonly GameEvent[]
  readonly monsterParty: number
}

/** 足元の、未開封の宝箱 */
export function chestHere(game: Game): Chest | undefined {
  const { position, floor } = placeOf(game)
  return floor.chests.find((chest) => !chest.opened && isSameCell(chest, position))
}

/** 罠の種類か、罠がないことを、見破ってあるか（REQ-192） */
export const isTrapKnown = ({ trap, foundSafe }: Chest): boolean =>
  trap?.state === 'Discovered' || foundSafe === true

/** 失敗しても turn は進む。turn は呼ぶ側が進める */
export function executeChest(
  game: Game,
  { type, character }: ChestCommand,
  context: Context,
): Arrival | Ambush | Rejected {
  const member = memberOf(game, character)
  if (!member) return reject('NotInParty')
  if (member.status !== 'Ok') return reject('NotOk')
  const chest = chestHere(game)
  if (!chest) return reject('NoChest')
  switch (type) {
    case 'InspectChest':
      return inspect(game, chest, member, context)
    case 'OpenChest':
      return chest.mimic ? ambush(game, chest, chest.mimic, context) : open(game, chest, member, context)
    case 'DisarmChest':
      return chest.mimic ? ambush(game, chest, chest.mimic, context) : disarm(game, chest, member, context)
  }
}

function ambush(
  game: Game,
  chest: Chest,
  mimic: string,
  context: Context,
  told: readonly GameEvent[] = [],
): Ambush {
  const { game: revealed, events, monsterParty } = reveal(game, chest, mimic, context)
  return { type: 'Ambushed', game: revealed, events: [...told, ...events], monsterParty }
}

/** 罠の種類を見破る（REQ-192）。罠のない宝箱や、化けたモンスターで失敗しても、それと分からないように、同じ知らせにする */
function inspect(game: Game, chest: Chest, member: Member, context: Context): Arrival | Ambush | Rejected {
  const { dice, rules, tables } = context
  const { id: character } = member
  const { trap, mimic } = chest
  if (isTrapKnown(chest)) return reject('TrapKnown')
  const percent = member.attributes.agility * rowOf(tables.exploration.classes, member.class).inspect
  const isFound = dice.chance(
    { kind: 'InspectSucceeds', character },
    Math.min(rules.exploration.maxPercent, percent) / 100,
  )
  if (isFound) return stay(discover(game, chest, character, context))
  const failed = { type: 'InspectFailed', character } as const
  if ((!trap && !mimic) || !slips(member, 'InspectSlips', context)) return stay(accept(game, [failed]))
  if (mimic) return ambush(game, chest, mimic, context, [failed])
  return after([failed], open(game, chest, member, context))
}

function discover(game: Game, chest: Chest, character: number, context: Context): Accepted {
  const { trap, mimic } = chest
  if (mimic) return reveal(game, chest, mimic, context)
  const change: Partial<Chest> = trap ? { trap: { ...trap, state: 'Discovered' } } : { foundSafe: true }
  const told = { type: 'ChestInspected', character, trapType: trap?.trapType ?? null } as const
  return accept(replaceChest(game, chest, change), [told])
}

/** 呪文で、足元かまっすぐ先の、まだ見破っていない最初の宝箱の罠か、化けたモンスターを、必ず見破る（REQ-71, 215, 275）。壁とドアで止まり、モンスターには遮られない */
export function inspectFrom(
  game: Game,
  character: number,
  direction: Direction,
  range: number,
  context: Context,
): Accepted {
  const { position, floor } = placeOf(game)
  const { dx, dy } = STEPS[direction]
  for (let i = 0; i <= range; i++) {
    const cell = { x: position.x + dx * i, y: position.y + dy * i }
    if (i > 0 && !isGround(floor, cell)) break
    const chest = floor.chests.find((c) => !c.opened && !isTrapKnown(c) && isSameCell(c, cell))
    if (chest) return discover(game, chest, character, context)
  }
  return accept(game, [{ type: 'SpellMissed' }])
}

/** 罠を外す（REQ-194）。成功したら、そのまま開ける */
function disarm(game: Game, chest: Chest, member: Member, context: Context): Arrival {
  const { id: character } = member
  const { trap } = chest
  if (!trap) {
    const absent = { type: 'ChestInspected', character, trapType: null } as const
    return after([absent], stay(empty(game, chest, context)))
  }
  if (attemptDisarm(member, placeOf(game).position.depth, context)) {
    const state = 'Disarmed' as const
    const opened = empty(game, chest, context, { trap: { ...trap, state } })
    return after([{ type: 'TrapDisarmed', character, trapType: trap.trapType }], stay(opened))
  }
  const failed = { type: 'DisarmFailed', character } as const
  if (!slips(member, 'DisarmSlips', context)) return stay(accept(game, [failed]))
  return after([failed], open(game, chest, member, context))
}

/** 罠があれば作動させ、中身を渡す（REQ-61）。全滅したら渡さない */
function open(game: Game, chest: Chest, opener: Member, context: Context): Arrival {
  if (!chest.trap) return stay(empty(game, chest, context))
  const { trapType } = chest.trap
  const trap = chestTrapOf(trapType, context.tables)
  const sprung = { type: 'TrapSprung', trapType } as const
  const harmed = trap.effect === 'Teleport' ? accept(game) : harmFromChest(game, trap, opener.id, context)
  if (isWiped(harmed.game)) return after([sprung], stay(harmed))
  const opened = empty(harmed.game, chest, context)
  const events = [sprung, ...harmed.events, ...opened.events]
  // 中身は、宝箱のマスで受け取ってから移る（REQ-175）
  const position = trap.effect === 'Teleport' ? teleportTarget(opened.game, context) : undefined
  if (!position) return stay(accept(opened.game, events))
  return after(events, arrive({ ...opened.game, party: { ...opened.game.party, position } }, context))
}

const stay = (result: Accepted): Arrival => ({ ...result, next: 'Stay' })
const after = (events: readonly GameEvent[], result: Arrival): Arrival => ({
  ...result,
  events: [...events, ...result.events],
})

function replaceChest(game: Game, chest: Chest, change: Partial<Chest>): Game {
  const { dungeon, floor } = placeOf(game)
  const chests = floor.chests.map((c) => (c === chest ? { ...chest, ...change } : c))
  return { ...game, dungeon: withFloor(dungeon, { ...floor, chests }) }
}

/** 中身を渡し、開封済みにする。持てない品は、足元の床に残す（REQ-41） */
function empty(game: Game, chest: Chest, context: Context, change: Partial<Chest> = {}): Accepted {
  const { gold, items } = chest
  const opened = replaceChest(game, chest, { ...change, opened: true, gold: 0, items: [] })
  if (gold === 0 && items.length === 0) return accept(opened, [{ type: 'ChestEmpty' }])
  const given = giveItems(divideGold(opened, gold), items, context)
  const { dungeon, position, floor } = placeOf(given.game)
  const { x, y } = position
  const left = given.left.map((item) => ({ x, y, item }))
  return accept(
    { ...given.game, dungeon: withFloor(dungeon, { ...floor, items: [...floor.items, ...left] }) },
    [...(gold > 0 ? [{ type: 'GoldFound' as const, amount: gold }] : []), ...given.events],
  )
}
