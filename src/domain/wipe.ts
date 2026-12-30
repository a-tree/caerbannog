import type { Game } from './game.ts'
import { regenerationOf } from './afflictions.ts'
import { regroup, uncoatAll } from './engagement.ts'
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

/** 毒と、持っている品による、1ターンの HP の増減（REQ-174, 200）。2つを合わせてから、増減させる */
export function changeHpOverTurn(game: Game, { rules, tables }: Pick<Context, 'rules' | 'tables'>): Accepted {
  const events: GameEvent[] = []
  const roster = game.roster.map((c) => {
    if (isDead(c) || !game.party.members.includes(c.id)) return c
    const change = regenerationOf(c, tables) - (c.poisoned ? rules.combat.poisonDamage : 0)
    if (change === 0) return c
    if (change > 0) return { ...c, hp: Math.min(c.maxHp, c.hp + change) }
    const hurt = loseHp(c, -change)
    if (isDead(hurt)) events.push({ type: 'Died', character: c.id })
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
    const poorer = { ...c, gold: Math.floor(c.gold / 2) }
    return deadBefore.includes(c.id) ? poorer : { ...poorer, status: 'Ok', hp: 1 }
  })
  // 毒は、街に戻るときに治る
  const robbed: Game = { ...game, roster }
  const home = returnToTown(game.combat ? uncoatAll(regroup(robbed)) : robbed, context)
  return accept(home.game, [{ type: 'PartyWiped' }, ...home.events])
}
