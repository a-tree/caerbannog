import { findLanding } from './arrival.ts'
import { placeOf } from './cells.ts'
import type { Game } from './game.ts'
import { safePlaces } from './judgement.ts'
import type { Effect, SpellRow } from './spellEffects.ts'
import { warpPosition, type WarpTarget } from './warp.ts'

// キャンプの MALOR の行き先を選ぶ（REQ-97, 140, 163, 240）

/** 呪文でパーティが移る先。目印かワープ先を選んだなら、それ */
export type RelocationTarget = 'RandomCell' | 'ReturnPoint' | WarpTarget

/** キャンプで、行き先を選ぶ効果か */
export const choosesWarp = (effect: SpellRow['effect']): boolean =>
  effect.type === 'Relocate' && effect.inCamp === 'ChosenWarp'

/** その行き先を選べない理由。選んでいないときも同じ */
export function destinationProblem(
  game: Game,
  target: WarpTarget | undefined,
): 'NoDestination' | 'UnsafeDestination' | 'DestinationBlocked' | null {
  const position = target && warpPosition(game, target)
  if (!position) return 'NoDestination'
  const { dungeon, scenario } = placeOf(game)
  if (!safePlaces(dungeon, scenario)(position)) return 'UnsafeDestination'
  return findLanding(dungeon, position) ? null : 'DestinationBlocked'
}

/** キャンプで使ったときに移る先。選べることは、先に確かめておく */
export function campDestination(
  { inCamp }: Effect<'Relocate'>,
  chosen: WarpTarget | undefined,
): RelocationTarget {
  if (inCamp === 'ReturnPoint') return inCamp
  if (!chosen) throw new Error('行き先を選んでいない')
  return chosen
}
