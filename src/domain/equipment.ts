import type { Item } from '../generated/save-data.ts'
import { placeOf, withFloor } from './cells.ts'
import type { DeepReadonly, Game } from './game.ts'
import { ableMembers } from './party.ts'
import { accept, reject, type Accepted, type Context, type Reason, type Rejected } from './result.ts'
import { rowOf, type Tables } from './tables.ts'

/** 持ち物の確認、装備、受け渡し、捨てること。規則は docs/design/town-rules.md の「装備」 */
export type EquipmentCommand =
  | {
      readonly type: 'EquipItem' | 'UnequipItem'
      readonly character: number
      /** アイテムの番号 */
      readonly item: number
    }
  | { readonly type: 'GiveItem'; readonly from: number; readonly to: number; readonly item: number }
  /** confirmed は、品が消える街でだけ要る */
  | {
      readonly type: 'DiscardItem'
      readonly character: number
      readonly item: number
      readonly confirmed: boolean
    }
  /** 持ち物を見る。BISHOP がいれば、呪いが判明する */
  | { readonly type: 'InspectCharacter'; readonly character: number }

/** 移動画面での武器の持ち替え（REQ-266）。item はアイテムの番号で、素手になるなら null */
export interface WieldCommand {
  readonly type: 'WieldWeapon'
  readonly character: number
  readonly item: number | null
}

type Member = Game['roster'][number]
type Inventory = Member['inventory']
type Entry = Inventory[number]
type Definition = Tables['items']['items'][number]

export const definitionOf = (definitionId: string, { items }: Tables): Definition =>
  rowOf(items.items, definitionId)

/** 画面に出す名前。呪いは、判明しているときだけ示す（REQ-120）。塗った毒も示す（REQ-269） */
export function itemName({ definitionId, curseKnown, coated }: DeepReadonly<Item>, tables: Tables): string {
  return definitionOf(definitionId, tables).name + (curseKnown ? '(呪)' : '') + (coated ? '(毒)' : '')
}

/** 呪いで外せないか（REQ-119） */
export const isStuck = ({ equipped, item }: Entry): boolean => equipped && item.curseKnown

export const isMisaligned = ({ alignment }: Definition, wearer: Pick<Member, 'alignment'>): boolean =>
  alignment !== null && alignment !== wearer.alignment

/** 装備すると呪われるか。元から呪われた品か、属性の合わない品 */
export const isCursedFor = (definition: Definition, wearer: Pick<Member, 'alignment'>): boolean =>
  definition.cursed || isMisaligned(definition, wearer)

/** 装備か使用ができるクラスか */
export const fitsClass = (definition: Definition, wearer: Pick<Member, 'class'>): boolean =>
  definition.classes.includes(wearer.class)

/** AC。小さいほど良い（REQ-150） */
export function armorClass(wearer: Member, tables: Tables): number {
  const { classes, limits, misaligned, unarmoredNinja } = tables.classAbilities
  const worn = wearer.inventory
    .filter((e) => e.equipped)
    .map((e) => definitionOf(e.item.definitionId, tables))
  let ac = limits.baseAc - rowOf(classes, wearer.class).acBonus
  for (const definition of worn) {
    ac += isMisaligned(definition, wearer) ? misaligned.acPenalty : -definition.ac
  }
  if (wearer.class === 'Ninja' && worn.length === 0) {
    ac -= unarmoredNinja.base + Math.floor(wearer.level / unarmoredNinja.levelDivisor)
  }
  return ac
}

/** 同じ束にまとめられるか。塗った毒が、混ざって消えたり広がったりしないように、毒の有無も揃える（REQ-269） */
export const stacksWith = (a: DeepReadonly<Item>, b: DeepReadonly<Item>): boolean =>
  a.definitionId === b.definitionId && a.coated === b.coated

/** 品を加えた持ち物。同じ品の束の空きから、装備中の束を優先して使い、残りを新しい枠に入れる。入りきらなければ null */
export function addItem(
  inventory: Inventory,
  item: DeepReadonly<Item>,
  { rules, tables }: Pick<Context, 'rules' | 'tables'>,
): Inventory | null {
  const { maxStack } = definitionOf(item.definitionId, tables)
  let left = item.quantity
  const fill = (entry: Entry): Entry => {
    if (!stacksWith(entry.item, item)) return entry
    const added = Math.min(left, maxStack - entry.item.quantity)
    left -= added
    return added === 0 ? entry : { ...entry, item: { ...entry.item, quantity: entry.item.quantity + added } }
  }
  const filled = inventory
    .map((entry) => (entry.equipped ? fill(entry) : entry))
    .map((entry) => (entry.equipped ? entry : fill(entry)))
  if (left === 0) return filled
  if (filled.length >= rules.limits.inventory) return null
  return [...filled, { item: { ...item, quantity: left }, equipped: false }]
}

/** パーティにいる者。いなければ undefined */
export const memberOf = ({ party, roster }: Game, id: number): Member | undefined =>
  party.members.includes(id) ? roster.find((c) => c.id === id) : undefined

/** 名簿の者を、番号が同じ者に置き換える */
export const withCharacters = (game: Game, ...changed: readonly Member[]): Game => ({
  ...game,
  roster: game.roster.map((c) => changed.find(({ id }) => id === c.id) ?? c),
})

/** 束から1つ減らす。なくなれば、持ち物の枠が空く。item は、アイテムの番号 */
export const spendOne = (member: Member, item: number): Member => ({
  ...member,
  inventory: member.inventory.flatMap((entry) => {
    if (entry.item.id !== item) return [entry]
    const quantity = entry.item.quantity - 1
    return quantity === 0 ? [] : [{ ...entry, item: { ...entry.item, quantity } }]
  }),
})

/** 呼ぶ側が、街かキャンプの入力待ちであることを確かめておく */
export function executeEquipment(
  game: Game,
  command: EquipmentCommand,
  context: Context,
): Accepted | Rejected {
  if (command.type === 'GiveItem') return give(game, command, context)
  const wearer = memberOf(game, command.character)
  if (!wearer) return reject('NotInParty')
  if (command.type === 'InspectCharacter') return inspect(game, wearer, context)
  if (command.type === 'EquipItem' && wearer.status !== 'Ok') return reject('NotOk')
  const entry = wearer.inventory.find((e) => e.item.id === command.item)
  if (!entry) return reject('NoItem')
  if (command.type === 'EquipItem') return equip(game, wearer, entry, context)
  if (command.type === 'DiscardItem') return discard(game, wearer, entry, command.confirmed)

  return unequip(game, wearer, entry)
}

/** 武器だけを替える。装備の規則は、キャンプと同じ（REQ-266, 267） */
export function wieldWeapon(
  game: Game,
  { character, item }: WieldCommand,
  context: Context,
): Accepted | Rejected {
  const wielder = memberOf(game, character)
  if (!wielder) return reject('NotInParty')
  if (wielder.status !== 'Ok') return reject('NotOk')
  const entry =
    item === null ? weaponOf(wielder, context.tables) : wielder.inventory.find((e) => e.item.id === item)
  if (!entry) return reject(item === null ? 'NotEquipped' : 'NoItem')
  if (!isWeapon(entry, context.tables)) return reject('NotWeapon')
  const result = item === null ? unequip(game, wielder, entry) : equip(game, wielder, entry, context)
  if (result.type === 'Rejected') return result
  const definitionId = item === null ? null : entry.item.definitionId
  return accept(result.game, [{ type: 'WeaponWielded', character, definitionId }, ...result.events])
}

export const isWeapon = ({ item }: Entry, tables: Tables): boolean =>
  definitionOf(item.definitionId, tables).slot === 'Weapon'
/** 装備している武器。素手なら undefined */
export const weaponOf = ({ inventory }: Member, tables: Tables): Entry | undefined =>
  inventory.find((e) => e.equipped && isWeapon(e, tables))

function unequip(game: Game, wearer: Member, entry: Entry): Accepted | Rejected {
  if (!entry.equipped) return reject('NotEquipped')
  if (isStuck(entry)) return reject('Stuck')
  const inventory = wearer.inventory.map((e) => (e === entry ? { ...e, equipped: false } : e))
  return accept(withCharacters(game, { ...wearer, inventory }))
}

function equip(game: Game, wearer: Member, entry: Entry, { tables }: Context): Accepted | Rejected {
  const definition = definitionOf(entry.item.definitionId, tables)
  const sameSlot = (e: Entry) =>
    e.equipped && definitionOf(e.item.definitionId, tables).slot === definition.slot
  const refusal = (): Reason | null => {
    if (entry.equipped) return 'AlreadyEquipped'
    if (definition.slot === null) return 'NotEquippable'
    if (!fitsClass(definition, wearer)) return 'WrongClass'
    return wearer.inventory.some((e) => sameSlot(e) && isStuck(e)) ? 'Stuck' : null
  }
  const reason = refusal()
  if (reason) return reject(reason)

  const cursed = isCursedFor(definition, wearer)
  const inventory = wearer.inventory.map((e) => {
    if (e === entry) return { item: { ...e.item, curseKnown: e.item.curseKnown || cursed }, equipped: true }
    return sameSlot(e) ? { ...e, equipped: false } : e
  })
  return accept(
    withCharacters(game, { ...wearer, inventory }),
    cursed ? [{ type: 'CursedItemEquipped', character: wearer.id, item: entry.item.id }] : [],
  )
}

function give(
  game: Game,
  command: Extract<EquipmentCommand, { type: 'GiveItem' }>,
  context: Context,
): Accepted | Rejected {
  const from = memberOf(game, command.from)
  const to = memberOf(game, command.to)
  if (!from || !to) return reject('NotInParty')
  if (from === to) return reject('SameCharacter')
  const entry = from.inventory.find((e) => e.item.id === command.item)
  if (!entry) return reject('NoItem')
  if (entry.equipped) return reject(isStuck(entry) ? 'Stuck' : 'Equipped')
  const received = addItem(to.inventory, entry.item, context)
  if (!received) return reject('NoRoom')
  const inventory = from.inventory.filter((e) => e !== entry)
  return accept(withCharacters(game, { ...from, inventory }, { ...to, inventory: received }))
}

/** 行動可能な BISHOP がパーティにいて、呪われた品を見分けられるか（REQ-118） */
export const hasCurseSense = (game: Game): boolean => ableMembers(game).some((c) => c.class === 'Bishop')

/** 見分けられるなら、元から呪われた品を全て判明させる */
function inspect(game: Game, owner: Member, { tables }: Context): Accepted {
  const sensed = hasCurseSense(game)
  const found = owner.inventory.filter(
    ({ item }) => sensed && !item.curseKnown && definitionOf(item.definitionId, tables).cursed,
  )
  if (found.length === 0) return accept(game)
  const inventory = owner.inventory.map((e) =>
    found.includes(e) ? { ...e, item: { ...e.item, curseKnown: true } } : e,
  )
  return accept(
    withCharacters(game, { ...owner, inventory }),
    found.map(({ item }) => ({ type: 'CurseDetected', character: owner.id, item: item.id })),
  )
}

/** キャンプでは足元の床に落とし、街では消す（REQ-184） */
function discard(game: Game, owner: Member, entry: Entry, confirmed: boolean): Accepted | Rejected {
  if (entry.equipped) return reject(isStuck(entry) ? 'Stuck' : 'Equipped')
  const inventory = owner.inventory.filter((e) => e !== entry)
  const removed = withCharacters(game, { ...owner, inventory })
  if (game.mode === 'Town') return confirmed ? accept(removed) : reject('NeedsConfirmation')

  const { dungeon, floor, position } = placeOf(game)
  const items = [...floor.items, { x: position.x, y: position.y, item: entry.item }]
  return accept({ ...removed, dungeon: withFloor(dungeon, { ...floor, items }) })
}
