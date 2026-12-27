import type { MonstersView } from './pursuit.ts'
import type { Context } from './result.ts'
import { rowOf, type Tables } from './tables.ts'

// モンスターの1グループの回復。階のモンスターにも、召喚した組にも使う

type Group = MonstersView['groups'][number]

/** 麻痺が、レベルに応じた確率で解ける。ROKDO のものは解けにくい（REQ-208） */
export function unfreezeGroup<G extends Group>(
  group: G,
  monsterParty: number,
  { dice, rules: { wakePercent }, tables }: Context,
): G {
  const { hp } = rowOf(tables.monsters.monsters, group.monsterId)
  const percent = Math.min(wakePercent.paralyzedMax, wakePercent.paralyzedPerLevel * hp.count)
  const members = group.members.map((member) => {
    if (member.status !== 'Paralyzed') return member
    const { stunned, ...rest } = member
    const chance = (percent / 100) * (stunned ? wakePercent.stunnedMultiplier : 1)
    return dice.chance({ kind: 'ParalysisEnds', monsterParty }, chance)
      ? { ...rest, status: 'Ok' as const }
      : member
  })
  return { ...group, members }
}

/** T-09 のダイスの最大 */
export const fullHpOf = ({ count, sides, bonus }: Tables['monsters']['monsters'][number]['hp']): number =>
  count * sides + bonus

/** 回復する種類の HP を増やす。T-09 のダイスの最大を超えない（REQ-201） */
export function regenerateGroup<G extends Group>(group: G, { tables }: Pick<Context, 'tables'>): G {
  const { regeneration, hp } = rowOf(tables.monsters.monsters, group.monsterId)
  if (regeneration === 0) return group
  const most = fullHpOf(hp)
  const members = group.members.map((m) => ({
    ...m,
    hp: Math.max(m.hp, Math.min(most, m.hp + regeneration)),
  }))
  return { ...group, members }
}
