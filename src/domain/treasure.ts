import type { Dungeon, Floor } from '../generated/save-data.ts'
import { itemAt } from './arrays.ts'
import type { Cell } from './cells.ts'
import { rollDice, type Dice } from './dice.ts'
import type { Game } from './game.ts'
import { isDown, membersInOrder } from './party.ts'
import type { DungeonContext } from './result.ts'
import { strengthAt, type Graded } from './strength.ts'
import { rowOf, type Tables } from './tables.ts'
import { freeCells } from './vacancy.ts'

// 階に置く宝箱と、その罠と中身（T-13）。戦闘の報酬（reward.ts）でも使う

export type ChestTier = Tables['treasures']['chests'][number]
interface ChestContents {
  /** 罠なしなら null */
  readonly trapType: string | null
  readonly gold: number
  /** T-05 の ID */
  readonly items: readonly string[]
}

/** 合否判定に合格した形状に、宝箱を置く（REQ-121）。通り道をふさがないので、合否に影響しない */
export function placeChests(dungeon: Dungeon, graded: Graded, context: DungeonContext): Dungeon {
  const { rules, tables, dice } = context
  let { nextId } = context
  const floors = dungeon.floors.map((floor): Floor => {
    const tier = tierAt(strengthAt(graded, floor.depth), tables)
    let free = freeCells(dungeon, floor)
    const count = dice.roll({ kind: 'ChestCount' }, 0, rules.placement.maxChests)
    const chests: Floor['chests'] = []
    while (chests.length < count && free.length > 0) {
      const cell = dice.pick({ kind: 'ChestCell' }, free)
      free = free.filter((other) => other !== cell)
      if (tier.mimic !== null && dice.chance({ kind: 'ChestIsMimic' }, rules.mimic.percent / 100)) {
        chests.push(disguise(cell, tier.mimic))
        continue
      }
      const created = createChest(cell, tier, { ...context, nextId })
      nextId = created.nextId
      chests.push(created.chest)
    }
    return { ...floor, chests }
  })
  return { ...dungeon, floors }
}

/** 宝箱に化けたモンスター（REQ-274）。罠も中身もない */
const disguise = ({ x, y }: Cell, mimic: string): Floor['chests'][number] => ({
  ...{ x, y, mimic, trap: null, opened: false, gold: 0, items: [] },
})

/** 未開封の宝箱を作る。中の品には nextId から番号を付け、次に使う番号も返す */
export function createChest(
  { x, y }: Cell,
  tier: ChestTier,
  context: Pick<DungeonContext, 'tables' | 'dice' | 'nextId'>,
): { readonly chest: Floor['chests'][number]; readonly nextId: number } {
  const { trapType, gold, items } = rollContents(tier, context)
  const chest: Floor['chests'][number] = {
    ...{ x, y, gold, opened: false },
    trap: trapType === null ? null : { trapType, state: 'Hidden' },
    items: items.map((definitionId, i) => ({
      id: context.nextId + i,
      definitionId,
      quantity: 1,
      curseKnown: false,
    })),
  }
  return { chest, nextId: context.nextId + items.length }
}

/** その強さ（strength.ts）の宝箱の段階 */
export const tierAt = (strength: number, { treasures }: Tables): ChestTier =>
  itemAt(treasures.chests, strength - 1)

/** 罠と中身を抽選する */
export function rollContents(
  tier: ChestTier,
  { tables, dice }: { readonly tables: Tables; readonly dice: Dice },
): ChestContents {
  const { treasures } = tables
  const { trapKinds, items } = tier
  const kind = dice.pick(
    { kind: 'ChestTrapKind' },
    trapKinds.map((id) => rowOf(treasures.trapKinds, id)),
  )
  const trapType = kind.traps.length > 0 ? dice.pick({ kind: 'ChestTrap' }, kind.traps) : null
  const gold = rollGold(tier, dice)
  const won = items.filter(({ percent }) => dice.chance({ kind: 'ChestHasItem' }, percent / 100))
  return {
    trapType,
    gold,
    items: won.map(({ group }) => dice.pick({ kind: 'ChestItem' }, rowOf(treasures.itemGroups, group).items)),
  }
}

/** 宝箱か、戦闘の報酬のお金を抽選する */
export function rollGold({ gold }: ChestTier, dice: Dice): number {
  const sum = rollDice(dice, { kind: 'ChestGold' }, { ...gold, bonus: 0 })
  return sum * dice.roll({ kind: 'ChestGoldMultiplier' }, 1, gold.multiplierSides) * gold.unit
}

/** 戦闘不能でない者で等しく分ける。余りは、並び順で前の者から 1 ずつ受け取る */
export function divideGold(game: Game, amount: number): Game {
  const heirs = membersInOrder(game).filter((c) => !isDown(c))
  const shareOf = (id: number): number => {
    const index = heirs.findIndex((c) => c.id === id)
    if (index < 0) return 0
    return Math.floor(amount / heirs.length) + (index < amount % heirs.length ? 1 : 0)
  }
  return { ...game, roster: game.roster.map((c) => ({ ...c, gold: c.gold + shareOf(c.id) })) }
}
