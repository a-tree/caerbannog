import { canStep, doorAt, isSameCell, monsterAt, placeOf, type Cell } from './cells.ts'
import { isAchieved } from './conditions.ts'
import { engaged } from './engagement.ts'
import type { Game } from './game.ts'
import { membersOf } from './party.ts'
import type { Context } from './result.ts'
import { around, canPass } from './route.ts'
import { rowOf } from './tables.ts'

// 逃走の確率と、逃げる先（REQ-87, 88）

/** 確率を決めるもの */
export interface Odds {
  readonly depth: number
  readonly floorCount: number
  readonly members: number
  /** 味方の行動可能な者の、レベルの合計 */
  readonly ownLevels: number
  /** 敵の行動可能な者の、レベルの合計 */
  readonly foeLevels: number
}

/** これより少ない人数のパーティは、逃げやすい */
const FULL_ENOUGH = 4

export function fleePercent(odds: Odds, { rules, tables }: Pick<Context, 'rules' | 'tables'>): number {
  const { combat } = rules
  // T-09 の階の行の数（原典の10階）に合わせて伸縮する
  const deepest = tables.monsters.floors.length - 1
  const deeper = odds.floorCount > 1 ? ((odds.depth - 1) / (odds.floorCount - 1)) * deepest : 0
  const percent =
    combat.fleePercent -
    combat.fleePercentPerFloor * Math.round(deeper) +
    combat.fleeFewMembersPercent * Math.max(0, FULL_ENOUGH - odds.members) +
    (odds.ownLevels > odds.foeLevels ? combat.fleeStrongerPercent : 0)
  return Math.min(combat.fleeMaxPercent, Math.max(combat.fleeMinPercent, percent))
}

export function oddsOf(game: Game, { tables }: Pick<Context, 'tables'>): Odds {
  const { position, dungeon } = placeOf(game)
  const members = membersOf(game)
  const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0)
  return {
    depth: position.depth,
    floorCount: dungeon.floors.length,
    members: members.length,
    ownLevels: sum(members.filter(({ status }) => status === 'Ok').map(({ level }) => level)),
    foeLevels: sum(
      engaged(game).flatMap(({ groups }) =>
        groups.map(
          (group) =>
            group.members.filter(({ status }) => status === 'Ok').length *
            rowOf(tables.monsters.monsters, group.monsterId).hp.count,
        ),
      ),
    ),
  }
}

/** 逃げられる隣のマス。参加しているどの敵も、歩いて隣に来ていないマス。トラバサミに挟まれていれば、ない */
export function fleeCells(game: Game): Cell[] {
  if (game.party.heldTurns !== undefined) return []
  const { position, floor } = placeOf(game)
  const foes = engaged(game)
  const isBeside = (foe: Cell, cell: Cell) =>
    around(foe).some((next) => isSameCell(next, cell)) && canPass(floor, foe, cell)
  return around(position).filter((cell) => {
    if (!canStep(floor, position, cell) || monsterAt(floor, cell)) return false
    const door = doorAt(floor, cell)
    if (door && (door.locked || !isAchieved(game, door.conditionId))) return false
    return !foes.some((foe) => isBeside(foe, cell))
  })
}
