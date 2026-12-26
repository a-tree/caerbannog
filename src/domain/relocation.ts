import type { Position } from '../generated/save-data.ts'
import { arrive, landingAt, type Arrival } from './arrival.ts'
import { isSamePlace, placeOf, type Cell } from './cells.ts'
import { leaveCombat } from './engagement.ts'
import type { DeepReadonly, Game } from './game.ts'
import { safePlaces } from './judgement.ts'
import { deadMembers } from './party.ts'
import { accept, type Accepted, type Context } from './result.ts'
import type { Released } from './spells.ts'
import type { Effect } from './spellEffects.ts'
import { teleportTarget } from './traps.ts'

// 呪文でパーティを移す（契約の CastLoktofeit と、戦闘中の CastMalor。REQ-98, 138, 163）

/** 移った結果。turn を進めるかと、next の処理は、呼ぶ側が決める */
export interface Relocation extends Arrival {
  /** 移る前に死亡していた者。着いたマスで全滅しても、死亡したままにする */
  readonly deadBefore: readonly number[]
}

/** 呪文を唱えた結果に、パーティを移すことが残っていれば、続けて行う。移せる所がなければ、何も起きない */
export function followThrough(
  { game, events, relocates }: Released,
  context: Context,
): Accepted | Relocation {
  if (!relocates) return accept(game, events)
  const moved = relocate(game, relocates, context)
  if (!moved) return accept(game, [...events, { type: 'SpellFailed' }])
  return { ...moved, events: [...events, ...moved.events] }
}

function relocate(game: Game, to: Effect<'Relocate'>['to'], context: Context): Relocation | undefined {
  // 倒した組のいたマスも空く
  const left = game.combat ? leaveCombat(game) : accept({ ...game, mode: 'Exploration' })
  const target = to === 'RandomCell' ? teleportTarget(left.game, context) : nearestReturnPoint(left.game)
  if (!target) return undefined
  const deadBefore = deadMembers(game)
  const events = [{ type: 'Relocated' as const, to }, ...left.events]
  const moveTo = (position: Position): Game => ({
    ...left.game,
    party: { ...left.game.party, position },
  })
  // モンスターがいても、そのまま街に戻る（REQ-158）
  if (to === 'ReturnPoint' && isTownWarp(left.game, target))
    return { ...accept(moveTo(target), events), next: 'Town', deadBefore }
  const position = to === 'ReturnPoint' ? landingAt(placeOf(left.game).dungeon, target) : target
  const arrived = arrive(moveTo(position), context)
  return { ...arrived, events: [...events, ...arrived.events], deadBefore }
}

/** 今いる階の、生きて街に戻れる帰還手段のうち、最も近いもの（REQ-98）。壁を無視したマスの数で比べ、同じなら左、次に上を選ぶ */
function nearestReturnPoint(game: Game): Position | undefined {
  const { dungeon, scenario, position, floor } = placeOf(game)
  const { depth } = position
  const isSafe = safePlaces(dungeon, scenario)
  const at = ({ x, y }: Cell): Position => ({ depth, x, y })
  const stairs = floor.stairs.filter(({ direction }) => direction === 'Up').map(at)
  const warps = floor.repeatableEvents.filter(({ effect }) => effect === 'TownWarp').map(at)
  const distance = ({ x, y }: Cell) => Math.max(Math.abs(x - position.x), Math.abs(y - position.y))
  const [nearest] = [...stairs.filter(isSafe), ...warps].toSorted(
    (a, b) => distance(a) - distance(b) || a.x - b.x || a.y - b.y,
  )
  return nearest
}

const isTownWarp = (game: Game, position: DeepReadonly<Position>): boolean => {
  const { floor } = placeOf(game)
  return floor.repeatableEvents.some(
    ({ effect, x, y }) => effect === 'TownWarp' && isSamePlace({ depth: floor.depth, x, y }, position),
  )
}
