import type { Position } from '../generated/save-data.ts'
import { arrive, landingAt, type Arrival } from './arrival.ts'
import { placeOf, type Cell } from './cells.ts'
import { escapeCombat } from './engagement.ts'
import type { Game } from './game.ts'
import { safePlaces } from './judgement.ts'
import { accept, type Accepted, type Context } from './result.ts'
import type { Released } from './spells.ts'
import type { Effect } from './spellEffects.ts'
import { teleportTarget } from './traps.ts'

// 呪文でパーティを移す（契約の CastLoktofeit と、戦闘中の CastMalor。REQ-98, 138, 163）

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

function relocate(game: Game, to: Effect<'Relocate'>['to'], context: Context): Arrival | undefined {
  // 倒した組のいたマスも空く
  const left = game.combat ? escapeCombat(game) : accept({ ...game, mode: 'Exploration' })
  const target = to === 'RandomCell' ? randomCell(left.game, context) : nearestReturnPoint(left.game)
  if (!target) return undefined
  const events = [{ type: 'Relocated' as const, to }, ...left.events]
  const moveTo = (position: Position): Game => ({
    ...left.game,
    party: { ...left.game.party, position },
  })
  // モンスターがいても、そのまま街に戻る（REQ-158）
  if (target.isTownWarp) return { ...accept(moveTo(target.position), events), next: 'Town' }
  const arrived = arrive(moveTo(landingAt(placeOf(left.game).dungeon, target.position)), context)
  return { ...arrived, events: [...events, ...arrived.events] }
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
