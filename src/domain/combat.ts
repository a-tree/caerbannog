import { arrive, type Arrival } from './arrival.ts'
import { canStep, monsterAt, placeOf, STEPS } from './cells.ts'
import { rollDice } from './dice.ts'
import { changeParties, engaged, identify, leaveCombat, startCombat } from './engagement.ts'
import { armorClass, memberOf } from './equipment.ts'
import { fleeCells, fleePercent, oddsOf } from './flee.ts'
import type { CombatState, Game } from './game.ts'
import { attackOf, delayOf, memberHitChance, monsterHitChance, reachChance } from './melee.ts'
import type { MovementCommand } from './movement.ts'
import { ableMembers, isDead, isDown } from './party.ts'
import type { MonstersView } from './pursuit.ts'
import {
  accept,
  reject,
  type Accepted,
  type Context,
  type Foe,
  type GameEvent,
  type Rejected,
} from './result.ts'
import { defeatBoss } from './scenario.ts'
import { rowOf } from './tables.ts'
import { membersInOrder } from './traps.ts'
import { loseHp } from './wipe.ts'

// 戦闘のラウンド（契約の ResolveRound、Flee、EndCombat）。入ることと抜けることは engagement.ts、打撃の計算は melee.ts

/** 狙うグループ。group は、そのモンスターパーティの中の順番（0 から） */
export interface Target {
  readonly monsterParty: number
  readonly group: number
}
export type CombatAction = { readonly type: 'Fight'; readonly target: Target } | { readonly type: 'Defend' }
export type CombatCommand =
  /** 行動可能な全員の行動（REQ-83） */
  | {
      readonly type: 'ResolveRound'
      readonly actions: readonly { readonly character: number; readonly action: CombatAction }[]
    }
  /** パーティ全体で逃げる（REQ-87） */
  | { readonly type: 'Flee' }
type Actions = Extract<CombatCommand, { type: 'ResolveRound' }>['actions']

/** 戦闘中の Game から、戦闘の状態を取り出す */
export function combatOf({ combat }: Game): CombatState {
  if (!combat) throw new Error('戦闘中でない')
  return combat
}

/**
 * パーティが、モンスターのいるマスへ入ろうとしたか（REQ-82, 131）。いなければ undefined。
 * turn は進まない。気づいていない相手なら奇襲になる
 */
export function meet(
  game: Game,
  { direction, pickUp }: Extract<MovementCommand, { type: 'Move' }>,
  context: Context,
): Accepted | undefined {
  const { position, floor } = placeOf(game)
  const { dx, dy } = STEPS[direction]
  const to = { x: position.x + dx, y: position.y + dy }
  const met = canStep(floor, position, to) ? monsterAt(floor, to) : undefined
  if (!met) return undefined
  if (met.friendly)
    return accept({ ...game, phase: { kind: 'FriendlyChoice', monsterParty: met.id, pickUp } })
  return startCombat(game, met.id, met.mode !== 'Hostile', context)
}

/** 打撃を行えて、敵に狙われる者。並び順で、戦闘不能でない先頭の3人 */
export const frontRow = (game: Game, { tables }: Pick<Context, 'tables'>): Game['roster'] =>
  membersInOrder(game)
    .filter((c) => !isDown(c))
    .slice(0, tables.combat.reach.frontRow)

// --- ラウンド ------------------------------------------------------------------

/** 双方の行動。毒と勝敗の判定（closeRound）は、呼ぶ側が続けて行う */
export function fightRound(game: Game, actions: Actions, context: Context): Accepted | Rejected {
  const able = ableMembers(game).map(({ id }) => id)
  const front = frontRow(game, context).map(({ id }) => id)
  for (const { character, action } of actions) {
    const member = memberOf(game, character)
    if (!member) return reject('NotInParty')
    if (member.status !== 'Ok') return reject('NotOk')
    if (action.type !== 'Fight') continue
    if (!front.includes(character)) return reject('NotInFrontRow')
    const { monsterParty, group } = action.target
    if (!engaged(game).some(({ id, groups }) => id === monsterParty && groups[group]))
      return reject('NoTarget')
  }
  const commanded = new Set(actions.map(({ character }) => character))
  if (actions.length !== able.length || commanded.size !== able.length) return reject('CommandMissing')
  return resolve(game, actions, context)
}

/** 1人か1体の行動。order の小さい順に行う */
interface Turn {
  readonly order: number
  readonly act: (game: Game) => Accepted
}

function resolve(game: Game, actions: Actions, context: Context): Accepted {
  const defending = new Set(actions.filter(({ action }) => action.type === 'Defend').map((a) => a.character))
  // 同じ順番なら味方が先になるように、先に並べる
  const turns = [
    ...memberTurns(game, actions, context),
    ...(combatOf(game).surprised ? [] : monsterTurns(game, defending, context)),
  ].toSorted((a, b) => a.order - b.order)

  const events: GameEvent[] = []
  let current = game
  for (const { act } of turns) {
    const result = act(current)
    current = result.game
    events.push(...result.events)
  }
  const combat = combatOf(current)
  return accept({ ...current, combat: { ...combat, round: combat.round + 1, surprised: false } }, events)
}

function memberTurns(game: Game, actions: Actions, context: Context): Turn[] {
  const { dice, tables } = context
  const { memberSides, memberMin, memberMax } = tables.combat.initiative
  const groups = groupsOf(game)
  return membersInOrder(game).flatMap(({ id, attributes }, place) => {
    const action = actions.find(({ character }) => character === id)?.action
    if (action?.type !== 'Fight') return []
    const { monsterParty, group } = action.target
    const number = 1 + groups.findIndex((g) => g.monsterParty === monsterParty && g.group === group)
    const rolled = dice.roll({ kind: 'MemberInitiative', character: id }, 0, memberSides - 1)
    const order = Math.min(memberMax, Math.max(memberMin, rolled + delayOf(attributes.agility, tables)))
    return [{ order, act: (now) => strike(now, id, place, action.target, number, context) }]
  })
}

/** 参加している敵のグループ。前から順に並ぶ */
export const groupsOf = (game: Game): readonly Target[] =>
  engaged(game).flatMap(({ id, groups }) => groups.map((_, group) => ({ monsterParty: id, group })))

/** 味方の打撃。狙うのは、グループの生きている者のうち、並び順の番号で決まる1体 */
function strike(
  game: Game,
  id: number,
  place: number,
  { monsterParty, group }: Target,
  groupNumber: number,
  { dice, tables }: Context,
): Accepted {
  const member = memberOf(game, id)
  const party = engaged(game).find((other) => other.id === monsterParty)
  const members = party?.groups[group]?.members ?? []
  const alive = members.flatMap(({ hp }, i) => (hp > 0 ? [i] : []))
  const index = alive[place % alive.length]
  const target = index === undefined ? undefined : members[index]
  const found = party?.groups[group]
  // 順番が来る前に、行動できなくなったか、狙ったグループが全滅した（REQ-91）
  if (member?.status !== 'Ok' || !party || !found || !target) return accept(game)

  const { asleepMultiplier, slayMultiplier } = tables.combat.damage
  const row = rowOf(tables.monsters.monsters, found.monsterId)
  const attack = attackOf(member, tables)
  const chance = memberHitChance(attack.hit, row.ac, groupNumber, tables)
  let hits = 0
  let sum = 0
  for (let i = 0; i < attack.attacks; i++) {
    if (!dice.chance({ kind: 'MemberHits', character: id }, chance)) continue
    hits++
    sum += rollDice(dice, { kind: 'MemberDamage', character: id }, attack.dice)
  }
  const damage =
    sum *
    (target.status === 'Asleep' ? asleepMultiplier : 1) *
    (attack.slays.includes(row.kind) ? slayMultiplier : 1)
  const hp = Math.max(0, target.hp - damage)
  const foe: Foe = { monsterId: found.monsterId, identified: found.identified }
  const struck = accept(
    changeParties(game, (other) => (other === party ? withHp(party, group, index, hp) : other)),
    [{ type: 'MemberAttacked', character: id, foe, hits, damage, killed: hp === 0 }],
  )
  return hp === 0 ? afterKill(struck, party, row.xp) : struck
}

const withHp = (party: MonstersView, group: number, index: number | undefined, hp: number): MonstersView => ({
  ...party,
  groups: party.groups.map((g, i) =>
    i === group ? { ...g, members: g.members.map((m, j) => (j === index ? { ...m, hp } : m)) } : g,
  ),
})

/** 倒した者は、ラウンドの終わりまで hp 0 で残す。ボスなら、その時点で目的を果たす（REQ-143） */
function afterKill({ game, events }: Accepted, party: MonstersView, xp: number): Accepted {
  const combat = combatOf(game)
  const counted: Game = { ...game, combat: { ...combat, xp: combat.xp + xp } }
  if (!party.boss || engaged(counted).some(({ id }) => id === party.id)) return accept(counted, events)
  const defeated = defeatBoss(counted)
  return accept(defeated.game, [...events, ...defeated.events])
}

/** 狙う相手と順番を、ラウンドの初めに決める */
function monsterTurns(game: Game, defending: ReadonlySet<number>, context: Context): Turn[] {
  const { dice, tables } = context
  const { monsterMin, monsterMax } = tables.combat.initiative
  const front = frontRow(game, context).map(({ id }) => id)
  return groupsOf(game).flatMap(({ monsterParty, group }, i) => {
    const members = engaged(game).find(({ id }) => id === monsterParty)?.groups[group]?.members ?? []
    return members.flatMap(({ status }, index) => {
      if (status !== 'Ok') return []
      const chance = reachChance(i + 1, index, tables)
      if (chance < 1 && !dice.chance({ kind: 'MonsterReaches', monsterParty }, chance)) return []
      const target = dice.pick({ kind: 'MonsterTarget', monsterParty }, front)
      const order = dice.roll({ kind: 'MonsterInitiative', monsterParty }, monsterMin, monsterMax)
      return [
        {
          order,
          act: (now: Game) =>
            bite(now, { monsterParty, group }, index, target, defending.has(target), context),
        },
      ]
    })
  })
}

/** 敵の打撃 */
function bite(
  game: Game,
  { monsterParty, group }: Target,
  index: number,
  targetId: number,
  defends: boolean,
  { dice, tables }: Context,
): Accepted {
  const found = engaged(game).find(({ id }) => id === monsterParty)?.groups[group]
  const attacker = found?.members[index]
  const target = memberOf(game, targetId)
  // 順番が来る前に、行動できなくなったか、狙った相手が死亡した（REQ-91）
  if (!found || attacker?.status !== 'Ok' || attacker.hp === 0 || !target || isDead(target))
    return accept(game)

  const row = rowOf(tables.monsters.monsters, found.monsterId)
  // 防御していても、行動できなくなっていれば効かない
  const chance = monsterHitChance(
    row.hp.count,
    armorClass(target, tables),
    defends && target.status === 'Ok',
    tables,
  )
  let hits = 0
  let sum = 0
  for (const attack of row.attacks) {
    if (!dice.chance({ kind: 'MonsterHits', monsterParty }, chance)) continue
    hits++
    sum += rollDice(dice, { kind: 'MonsterDamage', monsterParty }, attack)
  }
  const damage = sum * (target.status === 'Asleep' ? tables.combat.damage.asleepMultiplier : 1)
  const hurt = loseHp(target, damage)
  const roster = game.roster.map((c) => (c === target ? hurt : c))
  const foe: Foe = { monsterId: found.monsterId, identified: found.identified }
  return accept({ ...game, roster }, [
    { type: 'MonsterAttacked', foe, character: targetId, hits, damage },
    ...(isDead(hurt) ? [{ type: 'Died' as const, character: targetId }] : []),
  ])
}

/** 倒した者を除き、敵が残っていなければ勝利にする（REQ-89）。全滅していないことを、呼ぶ側が確かめておく */
export function closeRound(game: Game, context: Context): Accepted {
  const swept = sweep(game)
  if (engaged(swept).length > 0) return accept(identify(swept, context))
  const left = leaveCombat(swept)
  return accept(left.game, [{ type: 'CombatWon' }, ...left.events])
}

/** 倒した者と、全員を倒したグループを除く。グループのなくなった組は、戦闘を抜けるまで残す（モデルと同じ） */
function sweep(game: Game): Game {
  const participants = new Set(combatOf(game).participants)
  return changeParties(game, (party) => {
    if (!participants.has(party.id)) return party
    const groups = party.groups
      .map((group) => ({ ...group, members: group.members.filter(({ hp }) => hp > 0) }))
      .filter(({ members }) => members.length > 0)
    return { ...party, groups }
  })
}

// --- 逃走 ----------------------------------------------------------------------

/** 逃げようとする。逃げられなければ undefined（REQ-87, 88） */
export function tryFlee(game: Game, context: Context): Arrival | undefined {
  const cells = fleeCells(game)
  if (cells.length === 0) return undefined
  const percent = fleePercent(oddsOf(game, context), context)
  if (!context.dice.chance({ kind: 'FleeSucceeds' }, percent / 100)) return undefined
  const to = context.dice.pick({ kind: 'FleeCell' }, cells)

  const participants = new Set(combatOf(game).participants)
  const left = leaveCombat(
    changeParties(game, (party) => (participants.has(party.id) ? { ...party, dazed: true } : party)),
  )
  const { depth } = placeOf(game).position
  const arrived = arrive(
    { ...left.game, party: { ...left.game.party, position: { depth, x: to.x, y: to.y } } },
    context,
  )
  return { ...arrived, events: [{ type: 'Fled' }, ...left.events, ...arrived.events] }
}

/** 逃げられなかったラウンド。味方は行動できない */
export function failToFlee(game: Game, context: Context): Accepted {
  const { game: after, events } = resolve(game, [], context)
  return accept(after, [{ type: 'FleeFailed' }, ...events])
}
