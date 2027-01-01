import type { Item } from '../generated/save-data.ts'
import { isSameCell, placeOf, withFloor, type Cell } from './cells.ts'
import { achieveHere } from './conditions.ts'
import { addItem, definitionOf, hasCurseSense, stacksWith, withCharacters } from './equipment.ts'
import type { DeepReadonly, Game } from './game.ts'
import { membersInOrder } from './party.ts'
import { accept, reject, type Accepted, type Context, type GameEvent, type Rejected } from './result.ts'
import { settleCollection } from './scenario.ts'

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

/** 足元のキーアイテムと収集品と、持てるアイテムを全て拾う。持てない物は床に残す（REQ-37, 41）。収集品が揃えば、目的を果たす */
export function takeItems(game: Game, context: Context): Accepted {
  const { dungeon, scenario, position, floor } = placeOf(game)
  const isHere = (cell: Cell) => isSameCell(cell, position)
  const found = floor.keyItems.filter(isHere).map(({ keyItemId }) => keyItemId)
  const collected = floor.collectionItems.filter(isHere).map(({ collectionItemId }) => collectionItemId)
  const collectionItems = scenario.collectionItems.map((row) =>
    collected.includes(row.id) ? { ...row, taken: true } : row,
  )
  const before = scenario.collectionItems.filter(({ taken }) => taken).length
  const events: GameEvent[] = [
    ...found.map((keyItem) => ({ type: 'KeyItemFound' as const, keyItem })),
    ...collectionItems
      .filter(({ id }) => collected.includes(id))
      .map(({ definitionId }, i) => ({
        ...{ type: 'CollectionItemFound' as const, definitionId },
        ...{ taken: before + i + 1, total: collectionItems.length },
      })),
  ]

  const here = floor.items.filter(isHere).map(({ item }) => item)
  const { game: current, events: given, left } = giveItems(game, here, context)
  events.push(...given)
  if (events.length === 0) return accept(game)
  const settled = settleCollection({
    ...current,
    scenario: {
      ...scenario,
      collectionItems,
      keyItems: scenario.keyItems.map((k) => (found.includes(k.id) ? { ...k, state: 'Held' } : k)),
    },
    dungeon: withFloor(dungeon, {
      ...floor,
      items: floor.items.filter((placed) => !isHere(placed) || left.includes(placed.item)),
      keyItems: floor.keyItems.filter((placed) => !isHere(placed)),
      collectionItems: floor.collectionItems.filter((placed) => !isHere(placed)),
    }),
  })
  return accept(settled.game, [...events, ...settled.events])
}

/** 品を1つずつ、持てる者に渡す。left は、誰も持てなかった品 */
export function giveItems(
  game: Game,
  items: readonly DeepReadonly<Item>[],
  context: Context,
): Accepted & { readonly left: readonly DeepReadonly<Item>[] } {
  let current = game
  const events: GameEvent[] = []
  const left: DeepReadonly<Item>[] = []
  for (const item of items) {
    const taken = giveToFirst(current, item, context)
    if (!taken) {
      left.push(item)
      events.push({ type: 'ItemLeft', definitionId: item.definitionId })
      continue
    }
    current = taken.game
    events.push(...taken.events)
  }
  return { ...accept(current, events), left }
}

/** 並び順で、空きのある最初の者に持たせる。同じ品を装備していて、その束に空きのある者がいれば、先に選ぶ。誰も持てなければ null。BISHOP がいれば、呪いが判明する（REQ-118） */
function giveToFirst(game: Game, item: DeepReadonly<Item>, context: Context): Accepted | null {
  const detected =
    hasCurseSense(game) && !item.curseKnown && definitionOf(item.definitionId, context.tables).cursed
  const received = detected ? { ...item, curseKnown: true } : item
  const { definitionId, quantity } = item
  const { maxStack } = definitionOf(definitionId, context.tables)
  const members = membersInOrder(game)
  const isRefilling = ({ inventory }: (typeof members)[number]) =>
    inventory.some((e) => e.equipped && stacksWith(e.item, item) && e.item.quantity < maxStack)
  for (const member of [...members.filter(isRefilling), ...members.filter((c) => !isRefilling(c))]) {
    const { id } = member
    const inventory = addItem(member.inventory, received, context)
    if (!inventory) continue
    return accept(withCharacters(game, { ...member, inventory }), [
      { type: 'ItemPickedUp', character: id, definitionId, quantity },
      ...(detected ? [{ type: 'CurseDetected' as const, character: id, item: item.id }] : []),
    ])
  }
  return null
}
