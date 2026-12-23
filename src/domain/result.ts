import type { Rules } from '../generated/rules.ts'
import type { Dice } from './dice.ts'
import type { DeepReadonly, Game } from './game.ts'
import type { Tables } from './tables.ts'

/** 拒否の理由。モデルにもある理由は、名前を docs/models/quint/types.qnt の Reason に揃える */
export type Reason =
  | 'WrongMode'
  | 'Busy'
  | 'NoAbleMember'
  | 'NeedsConfirmation'
  | 'BrokenFile'
  | 'DownloadFailed'
  | 'PartyFull'
  | 'AlreadyInParty'
  | 'NotOk'
  // ここから下は、モデルが扱わないもの
  | 'NoCharacter'
  | 'NotInParty'
  | 'InParty'
  | 'AlignmentConflict'
  | 'InvalidName'
  | 'NameTaken'
  | 'RosterFull'
  | 'InvalidAllocation'
  | 'ClassUnavailable'
  | 'SameClass'

/** 画面の表示に使う記録。読み飛ばしても状態は変わらない */
export type GameEvent = { readonly type: 'WokeUp'; readonly character: number }

export interface Accepted {
  readonly type: 'Accepted'
  readonly game: Game
  readonly events: readonly GameEvent[]
}
export interface Rejected {
  readonly type: 'Rejected'
  readonly reason: Reason
}

export interface Context {
  readonly dice: Dice
  readonly rules: DeepReadonly<Rules>
  readonly tables: Tables
}

export const reject = (reason: Reason): Rejected => ({ type: 'Rejected', reason })
export const accept = (game: Game, events: readonly GameEvent[] = []): Accepted => ({
  type: 'Accepted',
  game,
  events,
})
