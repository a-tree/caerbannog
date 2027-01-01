import { canStep, monsterAt, placeOf, type Cell } from './cells.ts'
import { openDoor } from './conditions.ts'
import { engaged } from './engagement.ts'
import type { Game } from './game.ts'
import { membersOf } from './party.ts'
import type { Context } from './result.ts'
import { around, canStepInto } from './route.ts'
import { strengthAt } from './strength.ts'
import { rowOf } from './tables.ts'

// 逃走の確率と、逃げる先（REQ-87, 88）

/** 確率を決めるもの */
export interface Odds {
  /** 階の強さ（strength.ts） */
  readonly strength: number
  readonly members: number
  /** 味方の行動可能な者の、レベルの合計 */
  readonly ownLevels: number
  /** 敵の行動可能な者の、レベルの合計 */
  readonly foeLevels: number
}

/** 味方が強いか。敵が逃げ出す条件（REQ-205）にも使う */
export const outmatches = ({ ownLevels, foeLevels }: Pick<Odds, 'ownLevels' | 'foeLevels'>): boolean =>
  ownLevels > foeLevels

/** これより少ない人数のパーティは、逃げやすい */
const FULL_ENOUGH = 4

export function fleePercent(odds: Odds, { rules }: Pick<Context, 'rules'>): number {
  const { combat } = rules
  const percent =
    combat.fleePercent -
    combat.fleePercentPerFloor * (odds.strength - 1) +
    combat.fleeFewMembersPercent * Math.max(0, FULL_ENOUGH - odds.members) +
    (outmatches(odds) ? combat.fleeStrongerPercent : 0)
  return Math.min(combat.fleeMaxPercent, Math.max(combat.fleeMinPercent, percent))
}

export function oddsOf(game: Game, { tables }: Pick<Context, 'tables'>): Odds {
  const { position, scenario } = placeOf(game)
  const members = membersOf(game)
  const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0)
  return {
    strength: strengthAt(scenario, position.depth),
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

/** 逃げられる隣のマス。パーティが歩いて入れて、参加しているどの敵も1歩では入れないマス */
export function fleeCells(game: Game): Cell[] {
  const { position, floor } = placeOf(game)
  const foes = engaged(game)
  return around(position).filter((cell) => {
    if (!canStep(floor, position, cell) || monsterAt(floor, cell)) return false
    if (openDoor(game, cell).type === 'Rejected') return false
    return !foes.some((foe) => canStepInto(floor, foe, cell))
  })
}
