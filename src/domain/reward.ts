import { isGround, isSameCell, placeOf, withFloor, type Cell } from './cells.ts'
import type { FallenParty, Game } from './game.ts'
import { accept, type Accepted, type Context, type GameEvent } from './result.ts'
import { keyOf, stepsTo } from './route.ts'
import { strengthAt } from './strength.ts'
import { createChest, rollGold, divideGold, tierAt, type ChestTier } from './treasure.ts'
import { occupiedCells } from './vacancy.ts'

// 戦闘に勝ったときの報酬（REQ-89）。中身とお金の段階は、階に置く宝箱と同じ（T-13）。強い徘徊者と、宝箱に化けていた組なら、少し深い段階

/** 倒した組について、報酬を出すまで覚えておくこと */
export const remainsOf = ({ x, y, letter, mimic }: FallenParty): FallenParty => ({
  ...{ x, y, letter },
  ...(mimic && { mimic }),
})

/** 倒した組ごとに、宝箱を残す。置けるマスがなければ、お金を分ける */
export function giveRewards(game: Game, fallen: readonly FallenParty[], context: Context): Accepted {
  let current = game
  let gold = 0
  let count = 0
  for (const party of fallen) {
    const tier = tierFor(current, party, context)
    const left = leaveChest(current, party, tier, context)
    if (left) {
      current = left
      count++
    } else {
      gold += rollGold(tier, context.dice)
    }
  }
  const events: GameEvent[] = [
    ...(gold > 0 ? [{ type: 'GoldFound' as const, amount: gold }] : []),
    ...(count > 0 ? [{ type: 'ChestLeft' as const, count }] : []),
  ]
  return accept(gold > 0 ? divideGold(current, gold) : current, events)
}

function tierFor(game: Game, { letter, mimic }: FallenParty, { rules, tables }: Context) {
  const { position, scenario } = placeOf(game)
  const isStrong = scenario.letterMap.some(
    (row) => row.depth === position.depth && row.letter === letter && row.strongWanderer,
  )
  const deeper = mimic ? rules.mimic.treasureDeeper : isStrong ? rules.strongWanderer.treasureDeeper : 0
  return tierAt(strengthAt(scenario, position.depth, deeper), tables)
}

/** 宝箱を置く。置けるマスがなければ undefined（報酬はお金になる） */
function leaveChest(game: Game, at: Cell, tier: ChestTier, context: Context): Game | undefined {
  const cell = chestCell(game, at)
  if (!cell) return undefined
  const { dungeon, floor } = placeOf(game)
  const { chest, nextId } = createChest(cell, tier, { ...context, nextId: game.nextId })
  return { ...game, nextId, dungeon: withFloor(dungeon, { ...floor, chests: [...floor.chests, chest] }) }
}

/**
 * 宝箱を置くマス。いたマスがドアか、ほかの物があれば、歩いて最も近い、何もない床か道にする（REQ-176）。
 * 同じ近さなら左、次に上を選ぶ。パーティのいるマスには置かない
 */
function chestCell(game: Game, at: Cell): Cell | undefined {
  const { dungeon, floor, position } = placeOf(game)
  const occupied = occupiedCells(dungeon, floor)
  const isFree = (cell: Cell) =>
    isGround(floor, cell) && !occupied.has(keyOf(cell)) && !isSameCell(cell, position)
  const cells = floor.terrain
    .flatMap((row, y) => Array.from(row, (_, x) => ({ x, y })))
    .filter(isFree)
    .sort((a, b) => a.x - b.x || a.y - b.y)
  // 見つかった所で広げるのをやめるので、含まれる候補はどれも同じ近さ
  const steps = stepsTo(floor, at, (_, found) => cells.some((cell) => found.has(keyOf(cell))))
  return cells.find((cell) => steps.has(keyOf(cell)))
}
