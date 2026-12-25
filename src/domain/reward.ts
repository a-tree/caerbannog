import { isGround, isSameCell, placeOf, withFloor, type Cell } from './cells.ts'
import type { FallenParty, Game } from './game.ts'
import type { MonstersView } from './pursuit.ts'
import { accept, type Accepted, type Context, type GameEvent } from './result.ts'
import { keyOf, stepsTo } from './route.ts'
import { createChest, rollGold, divideGold, tierAt } from './treasure.ts'
import { occupiedCells } from './vacancy.ts'

// 戦闘に勝ったときの報酬（REQ-89）。中身とお金の段階は、階に置く宝箱と同じ（T-13）

/** 倒した組を、報酬を決めるために覚えておく。階から消えるので、いたマスも残す */
export function recordFallen(game: Game, { x, y, letter }: MonstersView): FallenParty {
  const { scenario, position } = placeOf(game)
  const row = scenario.letterMap.find((other) => other.depth === position.depth && other.letter === letter)
  // ボスの文字は、割り当てにない
  return { x, y, fromRest: row?.fromRest ?? false }
}

/** 倒した組ごとに、宝箱を残すか、お金を分ける。後から現れた組は、休み続けて稼げないように、お金だけにする */
export function giveRewards(game: Game, fallen: readonly FallenParty[], context: Context): Accepted {
  let current = game
  let gold = 0
  let count = 0
  for (const party of fallen) {
    const left = party.fromRest ? undefined : leaveChest(current, party, context)
    if (left) {
      current = left
      count++
    } else {
      gold += rollGold(tierHere(current, context), context.dice)
    }
  }
  const events: GameEvent[] = [
    ...(gold > 0 ? [{ type: 'GoldFound' as const, amount: gold }] : []),
    ...(count > 0 ? [{ type: 'ChestLeft' as const, count }] : []),
  ]
  return accept(gold > 0 ? divideGold(current, gold) : current, events)
}

const tierHere = (game: Game, { tables }: Context) => {
  const { dungeon, position } = placeOf(game)
  return tierAt(position.depth, dungeon.floors.length, tables)
}

/** 宝箱を置く。置けるマスがなければ undefined（報酬はお金になる） */
function leaveChest(game: Game, at: Cell, context: Context): Game | undefined {
  const cell = chestCell(game, at)
  if (!cell) return undefined
  const { dungeon, floor } = placeOf(game)
  const { chest, nextId } = createChest(cell, tierHere(game, context), { ...context, nextId: game.nextId })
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
