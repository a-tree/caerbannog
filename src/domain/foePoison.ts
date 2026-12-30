import { placeOf } from './cells.ts'
import { changeParties, combatOf, creditKill, shareXp } from './engagement.ts'
import type { FallenParty, Game } from './game.ts'
import type { MonstersView, MonsterView } from './pursuit.ts'
import { settleParties, survivorsOf } from './ranged.ts'
import { accept, type Accepted, type Context, type GameEvent } from './result.ts'
import { rowOf } from './tables.ts'
import { seesInvisible, visibleMonsters } from './vision.ts'

// 敵の毒が1ターンに起こすこと（REQ-272, 273）

/** 毒の分だけ HP を減らし、期限を短くする。期限が来たら治る */
function suffer(foe: MonsterView): MonsterView {
  const { poison, ...rest } = foe
  if (!poison || foe.hp === 0) return foe
  const hp = Math.max(0, foe.hp - poison.damage)
  const remainingTurns = poison.remainingTurns - 1
  return hp === 0 || remainingTurns === 0
    ? { ...rest, hp }
    : { ...rest, hp, poison: { ...poison, remainingTurns } }
}

/**
 * 今いる階の、毒を受けている敵の HP を減らす。倒れたら、打撃で倒したのと同じ経験値と報酬になる。
 * 戦闘の間は、参加していない組の分も、戦闘の終わりにまとめる。戦っている者は、ほかの打撃と同じく hp 0 で残す
 */
export function sufferPoison(game: Game, context: Context): Accepted {
  const { tables } = context
  const { monsters } = placeOf(game).floor
  const isPoisoned = ({ groups }: MonstersView) =>
    groups.some(({ members }) => members.some(({ poison, hp }) => poison && hp > 0))
  const poisoned = monsters.filter(isPoisoned)
  if (poisoned.length === 0) return accept(game)

  const visible = visibleMonsters(game, tables)
  const events: GameEvent[] = []
  const fallen: MonstersView[] = []
  let current = game
  let fieldXp = 0
  for (const party of poisoned) {
    const isFighting = game.combat?.participants.includes(party.id) ?? false
    const groups = party.groups.map((group) => ({ ...group, members: group.members.map(suffer) }))
    let xp = 0
    groups.forEach(({ monsterId, identified, members }, i) => {
      const count = members.filter(({ hp }, j) => hp === 0 && party.groups[i]?.members[j]?.hp !== 0).length
      if (count === 0) return
      const row = rowOf(tables.monsters.monsters, monsterId)
      // 見えない相手のことは、教えない（REQ-81）
      const isSeen = isFighting || (visible.includes(party.id) && (seesInvisible(game) || !row.invisible))
      events.push({
        type: 'FoesSuccumbed',
        foe: isSeen ? { monsterId, identified } : null,
        count,
        elsewhere: game.combat !== null && !isFighting,
      })
      xp += row.xp * count
    })
    const hurt = { ...party, groups }
    const left = isFighting ? hurt : survivorsOf(hurt)
    current = changeParties(current, (other) => (other.id === party.id ? left : other))
    if (isFighting && xp > 0) current = creditKill(current, party.id, xp)
    else fieldXp += xp
    if (!left) fallen.push(party)
  }
  if (current.combat) {
    const settled = settleParties(postpone(current, fieldXp, fallen), [], context)
    return accept(settled.game, [...events, ...settled.events])
  }
  const shared = shareXp(current, fieldXp)
  const settled = settleParties(shared.game, fallen, context)
  return accept(settled.game, [...events, ...shared.events, ...settled.events])
}

/** 参加していない組の経験値と報酬を、戦闘の終わりまで預ける */
function postpone(game: Game, xp: number, parties: readonly FallenParty[]): Game {
  const combat = combatOf(game)
  const poisonedElsewhere = [
    ...combat.poisonedElsewhere,
    ...parties.map(({ x, y, letter }) => ({ x, y, letter })),
  ]
  return { ...game, combat: { ...combat, xp: combat.xp + xp, poisonedElsewhere } }
}
