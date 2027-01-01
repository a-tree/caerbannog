import { definitionOf } from '../domain/equipment.ts'
import type { DeepReadonly, Game } from '../domain/game.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import type { Commission } from '../generated/save-data.ts'

// 冒険者ギルドの文。依頼文の部品は T-14

type CommissionView = DeepReadonly<Commission>

/** T-14 の文の {target} と {count} を、依頼の中身で埋める（REQ-283）。中身の決まっていない依頼の文には、印がない */
export const fillIn = (text: string, commission: CommissionView | null, tables: Tables): string => {
  const prey = commission?.target?.formation[0]
  const name = prey && rowOf(tables.monsters.monsters, prey.monsterId).name
  return text
    .replaceAll('{target}', name ?? '{target}')
    .replaceAll('{count}', String(commission?.collection?.count ?? '{count}'))
}

export const floorsText = (count: number): string => (count === 1 ? '地下1階だけ' : `地下${count}階まで`)

/** 依頼の題名。受けているものには、そのことを添える（REQ-281） */
export function commissionTitle(commission: CommissionView, isTaken: boolean, tables: Tables): string {
  const name = fillIn(rowOf(tables.scenarioParts.goals, commission.goalId).name, commission, tables)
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
    `背景: ${fillIn(rowOf(goal.backgrounds, commission.backgroundId).text, commission, tables)}`,
    `目的: ${fillIn(goal.request, commission, tables)}（${floorsText(commission.floorCount)}）`,
    `目安のレベル: ${commission.recommendedLevel}`,
    `報酬: ${rewardText(commission, tables)}`,
  ]
}

/** 報告したときの、感謝の文と報酬（REQ-287） */
export const thanksLines = (commission: CommissionView, tables: Tables): string[] => [
  `${clientName(commission, tables)}「${fillIn(rowOf(tables.scenarioParts.goals, commission.goalId).thanks, commission, tables)}」`,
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
