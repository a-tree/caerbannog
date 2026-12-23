import type { Item } from '../generated/save-data.ts'
import { isSameCell, placeOf, withFloor, type Cell, type FloorView } from './cells.ts'
import { achieveHere } from './conditions.ts'
import { addItem, definitionOf, hasCurseSense, withCharacters } from './equipment.ts'
import type { DeepReadonly, Game } from './game.ts'
import { accept, reject, type Accepted, type Context, type GameEvent, type Rejected } from './result.ts'

// 床の物を拾う

/** 足元の物を拾う（REQ-39） */
export function pickUp(game: Game, context: Context): Accepted | Rejected {
  const taken = takeItems(game, context)
  if (taken.events.every(({ type }) => type === 'ItemLeft')) {
    return reject(taken.events.length > 0 ? 'NoRoom' : 'NothingToPick')
  }
  const achieved = achieveHere(taken.game)
  return accept(achieved.game, [...taken.events, ...achieved.events])
}

/** 足元のキーアイテムと、持てるアイテムを全て拾う。持てない物は床に残す（REQ-37, 41） */
export function takeItems(game: Game, context: Context): Accepted {
  const { dungeon, scenario, position, floor } = placeOf(game)
  const isHere = (cell: Cell) => isSameCell(cell, position)
  const found = floor.keyItems.filter(isHere).map(({ keyItemId }) => keyItemId)
  const events: GameEvent[] = found.map((keyItem) => ({ type: 'KeyItemFound', keyItem }))

  let current = game
  const remaining: FloorView['items'][number][] = []
  for (const placed of floor.items) {
    const taken = isHere(placed) ? giveToFirst(current, placed.item, context) : null
    if (!taken) {
      remaining.push(placed)
      if (isHere(placed)) events.push({ type: 'ItemLeft', definitionId: placed.item.definitionId })
      continue
    }
    current = taken.game
    events.push(...taken.events)
  }
  if (events.length === 0) return accept(game)
  return accept(
    {
      ...current,
      scenario: {
        ...scenario,
        keyItems: scenario.keyItems.map((k) => (found.includes(k.id) ? { ...k, state: 'Held' } : k)),
      },
      dungeon: withFloor(dungeon, {
        ...floor,
        items: remaining,
        keyItems: floor.keyItems.filter((placed) => !isHere(placed)),
      }),
    },
    events,
  )
}

/** 並び順で、空きのある最初の者に持たせる。誰も持てなければ null。BISHOP がいれば、呪いが判明する（REQ-118） */
function giveToFirst(game: Game, item: DeepReadonly<Item>, context: Context): Accepted | null {
  const detected =
    hasCurseSense(game) && !item.curseKnown && definitionOf(item.definitionId, context.tables).cursed
  const received = detected ? { ...item, curseKnown: true } : item
  for (const id of game.party.members) {
    const member = game.roster.find((c) => c.id === id)
    const inventory = member && addItem(member.inventory, received, context)
    if (!inventory) continue
    const { definitionId, quantity } = item
    return accept(withCharacters(game, { ...member, inventory }), [
      { type: 'ItemPickedUp', character: id, definitionId, quantity },
      ...(detected ? [{ type: 'CurseDetected' as const, character: id, item: item.id }] : []),
    ])
  }
  return null
}
