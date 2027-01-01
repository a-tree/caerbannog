import type { Element } from '../generated/t09-monsters.ts'
import { resists } from './afflictions.ts'
import { breathWearOf, testBarrier } from './barriers.ts'
import { castBossWish, wantsBossWish } from './bossWish.ts'
import { rollDice } from './dice.ts'
import {
  changeParties,
  combatOf,
  engaged,
  groupsOf,
  isBossKind,
  isTargetKind,
  withHp,
  type FoeGroupView,
  type Target,
} from './engagement.ts'
import type { Game } from './game.ts'
import { isDead, membersInOrder } from './party.ts'
import type { MonstersView } from './pursuit.ts'
import { resistChance } from './resistance.ts'
import { castByFoe, chooseFoeSpell, type FoeSpellOrder } from './spells.ts'
import { accept, type Accepted, type Context, type Foe, type GameEvent } from './result.ts'
import { rowOf } from './tables.ts'
import { loseHp } from './wipe.ts'

// 打撃のほかの、敵の行動: ブレス、仲間を呼ぶ、逃げ出す、グループの前進（REQ-203〜206）。式は docs/design/combat.md

/** 打撃の代わりに行うこと */
export type FoeAction =
  | FoeSpellOrder
  | { readonly type: 'Breathe'; readonly element: Element }
  | { readonly type: 'BossWish' | 'CallHelp' | 'RunAway' }

const aliveIn = ({ members }: MonstersView['groups'][number]): number =>
  members.filter(({ hp }) => hp > 0).length

/** 1体の行動を、ラウンドの初めに決める。null なら打撃を行う。outmatched は、ラウンドの初めに、味方が強いか */
export function chooseFoeAction(
  game: Game,
  view: FoeGroupView,
  index: number,
  outmatched: boolean,
  context: Context,
): FoeAction | null {
  const { dice, tables } = context
  const { monsterParty, found } = view
  if (wantsBossWish(game, view, index, context)) return { type: 'BossWish' }
  // 気が散っていると、呪文もブレスも仲間を呼ぶこともできない（REQ-225）
  const isDistracted = found.members[index]?.distracted !== undefined
  const spell = isDistracted ? null : chooseFoeSpell(game, view, index, context)
  if (spell) return spell
  const { breath, callsHelp, flees } = rowOf(tables.monsters.monsters, found.monsterId)
  const { combat } = tables
  if (
    breath &&
    !isDistracted &&
    dice.chance({ kind: 'MonsterBreathes', monsterParty }, combat.breath.percent / 100)
  )
    return { type: 'Breathe', element: breath }
  if (
    callsHelp &&
    !isDistracted &&
    aliveIn(found) <= combat.callHelp.maxAlive &&
    dice.chance({ kind: 'MonsterCalls', monsterParty }, combat.callHelp.percent / 100)
  )
    return { type: 'CallHelp' }
  if (
    flees &&
    outmatched &&
    // ボスか標的に逃げられると、目的を果たせない（REQ-309）
    !isBossKind(game, monsterParty, found.monsterId) &&
    !isTargetKind(game, monsterParty, found.monsterId) &&
    dice.chance({ kind: 'MonsterRunsAway', monsterParty }, combat.runAway.percent / 100)
  )
    return { type: 'RunAway' }
  return null
}

/** 決めておいた行動を行う。順番が来る前に、行動できなくなっていれば、何もしない（REQ-91） */
export function performFoeAction(
  game: Game,
  target: Target,
  index: number,
  action: FoeAction,
  context: Context,
): Accepted {
  const party = engaged(game).find(({ id }) => id === target.monsterParty)
  const found = party?.groups[target.group]
  const actor = found?.members[index]
  if (!party || !found || actor?.status !== 'Ok' || actor.hp === 0) return accept(game)
  const foe: Foe = { monsterId: found.monsterId, identified: found.identified }
  if (actor.distracted !== undefined && action.type !== 'RunAway')
    return accept(game, [{ type: 'FoeDistracted', foe }])
  switch (action.type) {
    case 'Cast':
      return castByFoe(game, target, index, action, context)
    case 'BossWish':
      return castBossWish(game, target, index, context)
    case 'Breathe':
      return breathe(game, foe, action.element, actor.hp, context)
    case 'CallHelp':
      return callHelp(game, party, target.group, actor.silenced, foe, context)
    case 'RunAway':
      // 倒した者と同じく、ラウンドの終わりに除く。経験値は入らない
      return accept(
        changeParties(game, (other) => (other === party ? withHp(party, target.group, index, 0) : other)),
        [{ type: 'FoeRanAway', foe }],
      )
  }
}

/** 死亡していない全員に当たる。隠れていても、かばわれていても、防御していても変わらない（REQ-203） */
function breathe(game: Game, foe: Foe, element: Element, hp: number, context: Context): Accepted {
  const { dice, tables } = context
  const level = rowOf(tables.monsters.monsters, foe.monsterId).hp.count
  const wall = testBarrier(game, 'partyScreen', { level, wear: breathWearOf(level, context) }, context)
  if (wall.held) return accept(wall.game, [{ type: 'Breathed', foe, element, damages: [] }, ...wall.events])
  const full = Math.floor(hp / tables.combat.breath.hpDivisor)
  const halve = (damage: number) => Math.ceil(damage / 2)
  const damages = membersInOrder(game)
    .filter((member) => !isDead(member))
    .map((member) => {
      const chance = resistChance(member, 'Breath', tables)
      const eased = dice.chance({ kind: 'Resist', character: member.id }, chance) ? halve(full) : full
      return {
        character: member.id,
        amount: resists(member, element, tables) ? halve(eased) : eased,
      }
    })
    .filter(({ amount }) => amount > 0)
  const amountOf = new Map(damages.map(({ character, amount }) => [character, amount]))
  const roster = game.roster.map((member) => {
    const amount = amountOf.get(member.id)
    return amount === undefined ? member : loseHp(member, amount)
  })
  const died = damages.filter(({ character }) => roster.some((c) => c.id === character && isDead(c)))
  return accept({ ...wall.game, roster }, [
    { type: 'Breathed', foe, element, damages },
    ...wall.events,
    ...died.map(({ character }) => ({ type: 'Died' as const, character })),
  ])
}

/** 同じモンスターを1体、グループの後ろに加える（REQ-204）。来た者は、次のラウンドから行動する */
function callHelp(
  game: Game,
  party: MonstersView,
  group: number,
  silenced: boolean,
  foe: Foe,
  { dice, tables }: Context,
): Accepted {
  const { heardPercentPerLevel, maxCount } = tables.combat.callHelp
  const { hp } = rowOf(tables.monsters.monsters, foe.monsterId)
  const found = party.groups[group]
  const isFull = !found || aliveIn(found) >= maxCount
  const chance = Math.min(1, (heardPercentPerLevel * hp.count) / 100)
  if (isFull || !dice.chance({ kind: 'HelpComes', monsterParty: party.id }, chance))
    return accept(game, [{ type: 'CalledHelp', foe, came: false }])
  const helper = { hp: rollDice(dice, { kind: 'MonsterHp' }, hp), status: 'Ok' as const, silenced }
  const groups = party.groups.map((g) => (g === found ? { ...g, members: [...g.members, helper] } : g))
  return accept(
    changeParties(game, (other) => (other === party ? { ...party, groups } : other)),
    [{ type: 'CalledHelp', foe, came: true }],
  )
}

/** 後ろのグループから順に、1つ前と入れ替わろうとする（REQ-206）。続けて前へ出ることもある。別の組とも入れ替わる */
export function advanceGroups(game: Game, { dice, tables }: Context): Accepted {
  const { basePercent, strengthPercent } = tables.combat.advance
  const line = groupsOf(game).map((view) => ({ view, strength: strengthOf(view, tables) }))
  const advanced = new Set<FoeGroupView>()
  for (let i = line.length - 1; i > 0; i--) {
    const [front, back] = [line[i - 1], line[i]]
    // 行動できる者のいないグループは、前へ出ない
    if (!front || !back?.view.found.members.some(({ status }) => status === 'Ok')) continue
    const percent = basePercent + Math.floor((strengthPercent * back.strength) / front.strength)
    const { monsterParty } = back.view
    if (!dice.chance({ kind: 'GroupAdvances', monsterParty }, Math.min(100, percent) / 100)) continue
    line.splice(i - 1, 2, back, front)
    advanced.add(back.view)
  }
  // 続けて前へ出ても、知らせは、着いた所で1つにする
  const events = line.flatMap(({ view }, i): GameEvent[] => {
    const { monsterId, identified } = view.found
    return advanced.has(view)
      ? [{ type: 'GroupAdvanced', foe: { monsterId, identified }, groupNumber: i + 1 }]
      : []
  })
  const order = line.map(({ view }) => view.entry)
  return accept({ ...game, combat: { ...combatOf(game), line: order } }, events)
}

/** 前へ出る力。唱える者は、打たれ弱いので後ろに残りやすい */
function strengthOf({ found }: FoeGroupView, { combat, monsters }: Context['tables']): number {
  const { hpPerSpellLevel, minStrength, maxStrength } = combat.advance
  const { mageSpells, priestSpells } = rowOf(monsters.monsters, found.monsterId)
  const sum = found.members
    .filter(({ status }) => status === 'Ok')
    .reduce((total, { hp }) => total + hp - hpPerSpellLevel * (mageSpells + priestSpells), 0)
  return Math.min(maxStrength, Math.max(minStrength, sum))
}
