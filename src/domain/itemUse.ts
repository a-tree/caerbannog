import { unbind, unbindProblem } from './boons.ts'
import type { Direction } from './cells.ts'
import { campDestination } from './destination.ts'
import { coat, coatProblem, withoutCoat } from './poison.ts'
import { definitionOf, fitsClass, isCursedFor, memberOf, spendOne, withCharacters } from './equipment.ts'
import { hurl, spellRange } from './fieldSpells.ts'
import type { Game } from './game.ts'
import { isDead, membersInOrder } from './party.ts'
import {
  accept,
  reject,
  type Accepted,
  type Context,
  type GameEvent,
  type Reason,
  type Rejected,
} from './result.ts'
import { throwVial } from './shooting.ts'
import { spellOf } from './spellEffects.ts'
import { aidMembers, aimProblem, release, type Aim, type Released } from './spells.ts'
import { rowOf, type Tables } from './tables.ts'
import type { WarpTarget } from './warp.ts'

// アイテムを使う（REQ-49, 83, 102, 179, 210〜213）。規則は docs/design/town-rules.md の「使う品」。
// 呪文の品（T-05 の spell）と、特別な力（invoke）がある。沈黙していても、不意を突いたラウンドにも使える

type Member = Game['roster'][number]
type Invoke = NonNullable<Tables['items']['items'][number]['invoke']>

/** 使う場面 */
export type UsePlace = 'Combat' | 'Camp' | 'Exploration' | 'Town'

/** 戦闘で使う指示。item は、アイテムの番号 */
export interface UseOrder extends Aim {
  readonly type: 'Use'
  readonly item: number
}
/** キャンプか街で使う。ally は、味方を選ぶ品でだけ要る */
export interface UseItemCommand {
  readonly type: 'UseItem'
  readonly character: number
  readonly item: number
  readonly ally?: number
  /** 呪いを解く巻物でだけ要る。ally の、外す品の番号（REQ-263） */
  readonly bound?: number
  /** 行き先を選ぶ品でだけ要る。街では使えない */
  readonly destination?: WarpTarget
}

/** 移動画面で、方向を決めて使う（契約の UseItemInField） */
export interface FieldItemCommand {
  readonly type: 'UseItemInField'
  readonly character: number
  readonly item: number
  readonly direction: Direction
}

/** その品を、その場面で使えない理由。相手は調べない */
export function itemProblem(
  { inventory }: Member,
  item: number,
  place: UsePlace,
  { tables }: Pick<Context, 'tables'>,
): 'NoItem' | 'NotUsable' | 'ItemNotUsableHere' | 'NotEquipped' | null {
  const entry = inventory.find((e) => e.item.id === item)
  if (!entry) return 'NoItem'
  const { spell, invoke, slot } = definitionOf(entry.item.definitionId, tables)
  // 特別な力は、ダンジョンではキャンプだけ（REQ-211）
  if (invoke !== null) return place === 'Camp' || place === 'Town' ? null : 'ItemNotUsableHere'
  if (spell === null) return 'NotUsable'
  const row = rowOf(tables.spells.spells, spell)
  if (place === 'Town' || !row.usableIn.includes(place)) return 'ItemNotUsableHere'
  return slot !== null && !entry.equipped ? 'NotEquipped' : null
}

/** 使うと起きる呪文。使えない品か、特別な力の品なら undefined */
export function spellIn({ inventory }: Member, item: number, tables: Tables) {
  const entry = inventory.find((e) => e.item.id === item)
  const spell = entry && definitionOf(entry.item.definitionId, tables).spell
  return spell ? spellOf(spell, tables) : undefined
}

/** 戦闘での指示を選べない理由。相手も調べる */
export function itemOrderProblem(
  game: Game,
  member: Member,
  order: UseOrder,
  context: Pick<Context, 'tables'>,
): Reason | null {
  const problem = itemProblem(member, order.item, 'Combat', context)
  if (problem) return problem
  const row = spellIn(member, order.item, context.tables)
  return row ? aimProblem(game, row, order) : 'ItemNotUsableHere'
}

/** 戦闘で使う。place は並び順の番号 */
export function useInCombat(
  game: Game,
  id: number,
  place: number,
  order: UseOrder,
  context: Context,
): Released {
  const member = memberOf(game, id)
  const row = member && spellIn(member, order.item, context.tables)
  if (!row) return accept(game)
  const pay = () => ({ ...wearOut(game, member, order.item, context), fizzled: false })
  return release(game, id, { place, casterAttribute: null }, row, order, pay, context)
}

/** キャンプか街で使う。呼ぶ側が、入力待ちであることを確かめ、パーティを移す品なら続けて移し、キャンプなら turn を進める（REQ-277） */
export function useItem(
  game: Game,
  command: UseItemCommand,
  place: 'Camp' | 'Town',
  context: Context,
): Released | Rejected {
  const { character, item, ally, bound } = command
  const { tables } = context
  const member = memberOf(game, character)
  if (!member) return reject('NotInParty')
  if (member.status !== 'Ok') return reject('NotOk')
  const problem = itemProblem(member, item, place, context)
  if (problem) return reject(problem)
  const row = spellIn(member, item, tables)
  const unfit = row ? aimProblem(game, row, command) : null
  if (unfit) return reject(unfit)
  const isUnbinding = row?.effect.type === 'Unbind'
  const wearer = ally === undefined ? undefined : memberOf(game, ally)
  const useless = isUnbinding && wearer ? unbindProblem(wearer, bound) : null
  if (useless) return reject(useless)
  if (row?.effect.type === 'Envenom') {
    const unready = wearer && coatProblem(wearer, tables)
    if (unready) return reject(unready)
    // 塗ると、瓶はなくなる。自分の武器に塗ることもあるので、減らした後の値を使う
    const { definitionId } = heldBy(member, item, tables).entry.item
    const spent = withCharacters(game, spendOne(member, item))
    const coated = ally === undefined ? accept(spent) : coat(spent, ally, tables)
    return accept(coated.game, [{ type: 'ItemUsed', character, definitionId }, ...coated.events])
  }
  const { invoke } = heldBy(member, item, tables).definition
  const worn = wearOut(game, member, item, context)
  if (row?.effect.type === 'Relocate')
    return { type: 'Relocating', paid: worn, to: campDestination(row.effect, command.destination) }
  // 使った者自身の品を外すこともあるので、巻物が壊れた後の値を使う
  const freed = isUnbinding && ally !== undefined ? memberOf(worn.game, ally) : undefined
  if (freed && bound !== undefined) {
    const loosened = unbind(worn.game, freed, bound, tables)
    return accept(loosened.game, [...worn.events, ...loosened.events])
  }
  const result = row
    ? aidMembers(worn.game, row, { chosen: ally, casterLevel: member.level }, context)
    : invoke
      ? invokePower(worn.game, character, invoke, tables)
      : accept(worn.game)
  return accept(result.game, [...worn.events, ...result.events])
}

/** 移動画面で、離れた敵に使う（REQ-213）。turn は呼ぶ側が進める */
export function useInField(
  game: Game,
  { character, item, direction }: FieldItemCommand,
  context: Context,
): Accepted | Rejected {
  const member = memberOf(game, character)
  if (!member) return reject('NotInParty')
  if (member.status !== 'Ok') return reject('NotOk')
  const problem = itemProblem(member, item, 'Exploration', context)
  if (problem) return reject(problem)
  const row = spellIn(member, item, context.tables)
  if (!row) throw new Error(`${item} に呪文がない`)
  if (row.effect.type === 'Envenom') return throwVial(game, member, item, direction, context)
  return hurl(
    game,
    wearOut(game, member, item, context),
    { member, casterAttribute: null, row, direction },
    context,
  )
}

/** 移動画面で使う品の、届くマスの数。毒の瓶は、武器と同じく投げる（REQ-71, 271） */
export const itemRange = (
  member: Member,
  item: number,
  { rules, tables }: Pick<Context, 'rules' | 'tables'>,
): number =>
  spellIn(member, item, tables)?.effect.type === 'Envenom' ? rules.range.throwing : spellRange(member, rules)

function heldBy({ id, inventory }: Member, item: number, tables: Tables) {
  const entry = inventory.find((e) => e.item.id === item)
  if (!entry) throw new Error(`${id} が ${item} を持っていない`)
  return { entry, definition: definitionOf(entry.item.definitionId, tables) }
}

/** 使った品が壊れるかを判定する。壊れて変わった品を装備できなければ、外れて持ち物に残る */
function wearOut(game: Game, member: Member, item: number, { dice, tables }: Context): Accepted {
  const { entry, definition } = heldBy(member, item, tables)
  const { id: definitionId, breaks, slot } = definition
  const used: GameEvent = { type: 'ItemUsed', character: member.id, definitionId }
  if (!breaks || !dice.chance({ kind: 'ItemBreaks', character: member.id }, breaks.chance / 100))
    return accept(game, [used])

  const { becomes } = breaks
  const changed = definitionOf(becomes, tables)
  const equipped = entry.equipped && changed.slot === slot && fitsClass(changed, member)
  const curseKnown = equipped && isCursedFor(changed, member)
  const inventory = member.inventory.map((e) =>
    e === entry ? { item: { ...withoutCoat(e.item), definitionId: becomes, curseKnown }, equipped } : e,
  )
  return accept(withCharacters(game, { ...member, inventory }), [
    used,
    { type: 'ItemBroke', character: member.id, definitionId, becomes },
  ])
}

/** 特別な力を使うと、何かが変わるか */
export function hasEffect(game: Game, user: Member, invoke: Invoke, tables: Tables): boolean {
  switch (invoke) {
    case 'BecomeNinja':
      return user.class !== 'Ninja'
    case 'GainStrength':
      return user.attributes.strength < tables.races.creation.attributeMax
    case 'GainMaxHp':
      return true
    case 'HealPartyFully':
      return woundedIn(game).length > 0
  }
}
const woundedIn = (game: Game): readonly Member[] =>
  membersInOrder(game).filter((c) => !isDead(c) && c.hp < c.maxHp)

/** 特別な力（REQ-179）。変わるものがなくても使える */
function invokePower(game: Game, id: number, invoke: Invoke, tables: Tables): Accepted {
  const member = memberOf(game, id)
  if (!member) throw new Error(`${id} がパーティにいない`)
  if (!hasEffect(game, member, invoke, tables)) return accept(game, [{ type: 'SpellFailed' }])
  switch (invoke) {
    case 'BecomeNinja': {
      // 転職と違い、クラスだけが変わる。呪いで外せない品は残る（REQ-119）
      const inventory = member.inventory.map((e) => ({
        ...e,
        equipped:
          e.equipped &&
          (e.item.curseKnown || fitsClass(definitionOf(e.item.definitionId, tables), { class: 'Ninja' })),
      }))
      return accept(withCharacters(game, { ...member, class: 'Ninja', inventory }), [
        { type: 'BecameNinja', character: id },
      ])
    }
    case 'GainStrength': {
      const { attributes } = member
      const stronger = { ...attributes, strength: attributes.strength + 1 }
      return accept(withCharacters(game, { ...member, attributes: stronger }), [
        { type: 'AttributeChanged', character: id, attribute: 'strength', change: 1 },
      ])
    }
    case 'GainMaxHp':
      return accept(withCharacters(game, { ...member, maxHp: member.maxHp + 1 }), [
        { type: 'MaxHpGained', character: id },
      ])
    case 'HealPartyFully': {
      const hurt = woundedIn(game)
      return accept(
        withCharacters(game, ...hurt.map((c) => ({ ...c, hp: c.maxHp }))),
        hurt.map((c) => ({ type: 'Healed', character: c.id, amount: c.maxHp - c.hp })),
      )
    }
  }
}
