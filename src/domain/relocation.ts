import type { Position } from '../generated/save-data.ts'
import { arrive, landingAt, travel, type Arrival } from './arrival.ts'
import { placeOf, type Cell } from './cells.ts'
import { escapeCombat } from './engagement.ts'
import type { Game } from './game.ts'
import type { RelocationTarget } from './destination.ts'
import { safePlaces } from './judgement.ts'
import { accept, type Accepted, type Context, type GameEvent } from './result.ts'
import type { Released } from './spells.ts'
import { teleportTarget } from './traps.ts'
import { warpPosition } from './warp.ts'

// 呪文でパーティを移す（契約の CastLoktofeit と CastMalor。REQ-97, 98, 138, 163）

/** 呪文を唱えた結果に、パーティを移すことが残っていれば、続けて行う。移せる所がなければ、何も起きない */
export function followThrough(released: Released, context: Context): Accepted | Arrival {
  if (released.type === 'Accepted') return released
  const { paid, to } = released
  const moved = relocate(paid.game, to, context)
  if (!moved) return accept(paid.game, [...paid.events, { type: 'SpellFailed' }])
  return { ...moved, events: [...paid.events, ...moved.events] }
}

interface Destination {
  readonly position: Position
  readonly isTownWarp: boolean
}

function relocate(game: Game, to: RelocationTarget, context: Context): Arrival | undefined {
  // 倒した組のいたマスも空く
  const left = game.combat ? escapeCombat(game, context) : accept({ ...game, mode: 'Exploration' })
  const target = findTarget(left.game, to, context)
  if (!target) return undefined
  const kind = typeof to === 'string' ? to : 'ChosenWarp'
  const events: GameEvent[] = [{ type: 'Relocated', to: kind }, ...left.events]
  const moveTo = (position: Position): Game => ({
    ...left.game,
    party: { ...left.game.party, position },
  })
  // モンスターがいても、そのまま街に戻る（REQ-158）
  if (target.isTownWarp) return { ...accept(moveTo(target.position), events), next: 'Town' }
  const { dungeon, position: from } = placeOf(left.game)
  const arrived =
    target.position.depth === from.depth
      ? arrive(moveTo(landingAt(dungeon, target.position)), context)
      : travel(left.game, target.position, context)
  return { ...arrived, events: [...events, ...arrived.events] }
}

function findTarget(game: Game, to: RelocationTarget, context: Context): Destination | undefined {
  if (to === 'RandomCell') return randomCell(game, context)
  if (to === 'ReturnPoint') return nearestReturnPoint(game)
  const position = warpPosition(game, to)
  return position && { position, isTownWarp: false }
}

function randomCell(game: Game, context: Context): Destination | undefined {
  const position = teleportTarget(game, context)
  // 街へのワープ地点なら、着いたときのイベントで街に戻る
  return position && { position, isTownWarp: false }
}

/** 今いる階の、生きて街に戻れる帰還手段のうち、最も近いもの（REQ-98）。壁を無視したマスの数で比べ、同じなら左、次に上を選ぶ */
function nearestReturnPoint(game: Game): Destination | undefined {
  const { dungeon, scenario, position, floor } = placeOf(game)
  const { depth } = position
  const isSafe = safePlaces(dungeon, scenario)
  const at = ({ x, y }: Cell): Position => ({ depth, x, y })
  const stairs = floor.stairs
    .filter(({ direction }) => direction === 'Up')
    .map(at)
    .filter(isSafe)
  const warps = floor.repeatableEvents.filter(({ effect }) => effect === 'TownWarp').map(at)
  const distance = ({ x, y }: Cell) => Math.max(Math.abs(x - position.x), Math.abs(y - position.y))
  const [nearest] = [
    ...stairs.map((cell) => ({ position: cell, isTownWarp: false })),
    ...warps.map((cell) => ({ position: cell, isTownWarp: true })),
  ].toSorted(({ position: a }, { position: b }) => distance(a) - distance(b) || a.x - b.x || a.y - b.y)
  return nearest
}
