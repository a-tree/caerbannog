import type { Game } from './game.ts'
import { returnToTown } from './homecoming.ts'
import { isDead, isWiped } from './party.ts'
import { accept, type Accepted, type Context, type GameEvent } from './result.ts'

// HP が減ること、毒、全滅。処理の順は docs/models/quint/spec.qnt の settle と同じ

type Member = Game['roster'][number]

/** HP を減らす。なくなれば死亡する。死亡している者は変わらない */
export function loseHp(member: Member, amount: number): Member {
  if (isDead(member)) return member
  const hp = Math.max(0, member.hp - amount)
  return hp === 0 ? { ...member, hp, status: 'Dead' } : { ...member, hp }
}

/** 毒を受けているパーティの者の HP を減らす（REQ-174） */
export function sufferPoison(game: Game, { rules }: Pick<Context, 'rules'>): Accepted {
  const events: GameEvent[] = []
  const roster = game.roster.map((c) => {
    if (!c.poisoned || !game.party.members.includes(c.id)) return c
    const hurt = loseHp(c, rules.combat.poisonDamage)
    if (isDead(hurt) && !isDead(c)) events.push({ type: 'Died', character: c.id })
    return hurt
  })
  return accept({ ...game, roster }, events)
}

/**
 * 全滅していれば、街に戻す（契約の PartyWipe）。していなければ undefined。
 * deadBefore は、ターンの開始時（戦闘なら戦闘の開始時）の deadMembers
 */
export function wipeOut(game: Game, deadBefore: readonly number[], context: Context): Accepted | undefined {
  if (!isWiped(game)) return undefined
  const roster = game.roster.map((c): Member => {
    if (!game.party.members.includes(c.id)) return c
    const robbed = { ...c, gold: Math.floor(c.gold / 2) }
    return deadBefore.includes(c.id) ? robbed : { ...robbed, status: 'Ok', hp: 1 }
  })
  // 毒は、街に戻るときに治る
  const home = returnToTown({ ...game, roster }, context)
  return accept(home.game, [{ type: 'PartyWiped' }, ...home.events])
}
