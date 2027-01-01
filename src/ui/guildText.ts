import { definitionOf } from '../domain/equipment.ts'
import type { DeepReadonly, Game } from '../domain/game.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import type { Commission } from '../generated/save-data.ts'

// 冒険者ギルドの文。依頼文の部品は T-14

type CommissionView = DeepReadonly<Commission>

/** 依頼の題名。受けているものには、そのことを添える（REQ-281） */
export function commissionTitle({ goalId }: CommissionView, isTaken: boolean, tables: Tables): string {
  const { name } = rowOf(tables.scenarioParts.goals, goalId)
  return isTaken ? `${name}（依頼受領中）` : name
}

/** 例: 「5000 G と、聖なる鎧、回復の薬」 */
export function rewardText({ reward: { gold, items } }: CommissionView, tables: Tables): string {
  const names = items.map((id) => definitionOf(id, tables).name).join('、')
  return names ? `${gold} G と、${names}` : `${gold} G`
}

export const clientName = ({ clientId }: CommissionView, { scenarioParts }: Tables): string =>
  rowOf(scenarioParts.clients, clientId).name

/** 依頼文（REQ-282, 283） */
export function commissionLines(commission: CommissionView, tables: Tables): string[] {
  const goal = rowOf(tables.scenarioParts.goals, commission.goalId)
  return [
    `依頼者: ${clientName(commission, tables)}`,
    `背景: ${rowOf(goal.backgrounds, commission.backgroundId).text}`,
    `目的: ${goal.request}（地下${commission.floorCount}階まで）`,
    `報酬: ${rewardText(commission, tables)}`,
  ]
}

/** 報告したときの、感謝の文と報酬（REQ-287） */
export const thanksLines = (commission: CommissionView, tables: Tables): string[] => [
  `${clientName(commission, tables)}「${rowOf(tables.scenarioParts.goals, commission.goalId).thanks}」`,
  `報酬: ${rewardText(commission, tables)}`,
]

/** 報酬を受け取った結果。お金は、端数を受け取った者だけ多い */
export function paidLines(
  before: Game,
  after: Game,
  commission: CommissionView,
  receiver: string | undefined,
  tables: Tables,
): string[] {
  const names = commission.reward.items.map((id) => definitionOf(id, tables).name)
  const gains = after.roster
    .filter(({ id }) => after.party.members.includes(id))
    .map((c) => `${c.name} +${c.gold - (before.roster.find(({ id }) => id === c.id)?.gold ?? 0)} G`)
  return [
    `お金を分けました: ${gains.join('、')}`,
    ...(names.length > 0 && receiver !== undefined
      ? [`${receiver}は、${names.join('、')}を受け取りました`]
      : []),
  ]
}
