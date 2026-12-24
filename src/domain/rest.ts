import { isDead } from './party.ts'
import type { Game } from './game.ts'
import type { Context } from './result.ts'

type Member = Game['roster'][number]

/**
 * 休憩で、パーティの者の HP を回復する（REQ-46）。turn は呼ぶ側が進める。
 * 現れる敵（REQ-47）は T-09、祈り（REQ-147）は T-16 ができてから Issue #8 で足す
 */
export function rest(game: Game, context: Context): Game {
  const rested = new Map(
    game.party.members.flatMap((id) => {
      const member = game.roster.find((c) => c.id === id)
      return member ? [[id, heal(member, context)] as const] : []
    }),
  )
  return {
    ...game,
    consecutiveRests: game.consecutiveRests + 1,
    roster: game.roster.map((c) => rested.get(c.id) ?? c),
  }
}

/** 死亡していない者が、1人ずつ、生命力に応じた確率で回復する */
function heal(member: Member, { dice, rules: { rest: rule } }: Context): Member {
  const { id, hp, maxHp, level, attributes } = member
  if (isDead(member) || hp >= maxHp) return member
  const probability = Math.min(1, attributes.vitality / rule.vitalityDivisor)
  if (!dice.chance({ kind: 'RestHeals', character: id }, probability)) return member
  const amount = rule.amountBase + Math.floor(level / rule.levelDivisor)
  return { ...member, hp: Math.min(maxHp, hp + amount) }
}
