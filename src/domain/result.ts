import type { Rules } from '../generated/rules.ts'
import type { Attributes } from '../generated/save-data.ts'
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
  | 'NoGold'
  | 'NoRoom'
  | 'NotTreatable'
  | 'Blocked'
  | 'ConditionUnmet'
  | 'NoActiveScenario'
  | 'NothingToPick'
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
  | 'NoItem'
  | 'NotSold'
  | 'OutOfStock'
  | 'InvalidQuantity'
  | 'Stuck'
  | 'CurseNotKnown'
  | 'AlreadyEquipped'
  | 'NotEquipped'
  | 'NotEquippable'
  | 'WrongClass'
  | 'Equipped'
  | 'SameCharacter'
  | 'InvalidWeeks'
  | 'DoorLocked'

/** 画面の表示に使う記録。読み飛ばしても状態は変わらない */
export type GameEvent =
  | { readonly type: 'WokeUp'; readonly character: number }
  /** 呪われて外せなくなった（REQ-119） */
  | { readonly type: 'CursedItemEquipped'; readonly character: number; readonly item: number }
  /** BISHOP が、確認した者か拾った者（character）の品の呪いを見分けた（REQ-118） */
  | { readonly type: 'CurseDetected'; readonly character: number; readonly item: number }
  // 宿屋で起きた順に並ぶ
  | { readonly type: 'LeveledUp'; readonly character: number; readonly level: number }
  | { readonly type: 'SpellLearned'; readonly character: number; readonly spell: string }
  | {
      readonly type: 'AttributeChanged'
      readonly character: number
      readonly attribute: keyof Attributes
      readonly change: 1 | -1
    }
  | { readonly type: 'DiedOfOldAge'; readonly character: number }
  // 歩いて着いたマスで起きた順に並ぶ
  | {
      readonly type: 'ItemPickedUp'
      readonly character: number
      readonly definitionId: string
      readonly quantity: number
    }
  /** 全員の持ち物が一杯で、床に残した（REQ-41） */
  | { readonly type: 'ItemLeft'; readonly definitionId: string }
  | { readonly type: 'KeyItemFound'; readonly keyItem: string }
  /** 通行条件が達成になった（REQ-167） */
  | { readonly type: 'ConditionAchieved'; readonly condition: string }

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
