import { actAsSummoned, strikeSummoned } from './summonedTurns.ts'
import { afflict, wardChance } from './afflictions.ts'
import { arrive, type Arrival } from './arrival.ts'
import { expireImmunity } from './barriers.ts'
import { landBlows, landMonsterBlows } from './blows.ts'
import { canStep, monsterAt, placeOf, STEPS } from './cells.ts'
import { openDoor } from './conditions.ts'
import {
  changeParties,
  combatOf,
  creditKill,
  bossTraits,
  engaged,
  frontRow,
  groupsOf,
  identify,
  escapeCombat,
  leaveCombat,
  startCombat,
  withMember,
  withoutFallen,
  type Target,
} from './engagement.ts'
import type { Question } from './dice.ts'
import { memberOf } from './equipment.ts'
import { fleeCells, fleePercent, oddsOf, outmatches } from './flee.ts'
import { advanceGroups, chooseFoeAction, performFoeAction } from './foes.ts'
import type { Game } from './game.ts'
import {
  attackOf,
  charmedAc,
  delayOf,
  jolt,
  memberHitChance,
  monsterHitChance,
  reachChance,
} from './melee.ts'
import { currentArmorClass, currentAttack, currentAttacks, initiativeOf } from './memberEffects.ts'
import type { MovementCommand } from './movement.ts'
import { ableMembers, isDead, isDown, membersInOrder } from './party.ts'
import type { MonstersView } from './pursuit.ts'
import { coatedBlow } from './poison.ts'
import { regenerateGroup } from './recovery.ts'
import { followThrough } from './relocation.ts'
import { giveRewards, remainsOf } from './reward.ts'
import {
  accept,
  reject,
  type Accepted,
  type Context,
  type FleeFailure,
  type Foe,
  type GameEvent,
  type Reason,
  type Rejected,
} from './result.ts'
import { settleQuarry } from './scenario.ts'
import {
  backstabOf,
  coverProblem,
  dispel,
  dispelProblem,
  expose,
  hide,
  hideProblem,
  isHidden,
  revealDown,
  spotHiders,
} from './skills.ts'
import { cast, orderProblem, endAfflictions, type SpellOrder } from './spells.ts'
import { closeSummoned, SUMMONED_PARTY, summonedGroup } from './summoning.ts'
import { rowOf } from './tables.ts'
import { useInCombat, itemOrderProblem, type UseOrder } from './itemUse.ts'
import { loseHp } from './wipe.ts'

// 戦闘のラウンド（契約の ResolveRound、Flee、EndCombat）。接触したかどうかも、ここで調べる。入ることと抜けることは engagement.ts、打撃の計算は melee.ts

export type CombatAction =
  /** Dispel は解呪（REQ-148） */
  | { readonly type: 'Fight' | 'Backstab' | 'Dispel'; readonly target: Target }
  /** 仲間への打撃を、代わりに受ける（REQ-151） */
  | { readonly type: 'Cover'; readonly ally: number }
  | SpellOrder
  | UseOrder
  | { readonly type: 'Hide' }
  | { readonly type: 'Defend' }
export type CombatCommand =
  /** 行動可能な全員の行動（REQ-83） */
  | {
      readonly type: 'ResolveRound'
      readonly actions: readonly { readonly character: number; readonly action: CombatAction }[]
    }
  /** パーティ全体で逃げる（REQ-87） */
  | { readonly type: 'Flee' }
type Actions = Extract<CombatCommand, { type: 'ResolveRound' }>['actions']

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

/** 「戦う」を選べない理由（REQ-195）。groupNumber は、狙うグループが前から何番目か（1 から）。先頭にも届かなければ、どれも狙えない */
export function strikeProblem(
  game: Game,
  member: Game['roster'][number],
  groupNumber: number,
  { tables }: Pick<Context, 'tables'>,
): 'StillHidden' | 'OutOfReachFromBack' | 'NoAmmo' | 'OutOfReach' | null {
  if (isHidden(game, member.id)) return 'StillHidden'
  const { range } = attackOf(member, tables)
  const isFront = frontRow(game, { tables }).some(({ id }) => id === member.id)
  const reach = isFront ? range.front : range.back
  if (reach === 0) return 'OutOfReachFromBack'
  if (lacksAmmo(member, tables)) return 'NoAmmo'
  return groupNumber > reach ? 'OutOfReach' : null
}
function lacksAmmo(member: Game['roster'][number], tables: Context['tables']): boolean {
  const { ammo } = attackOf(member, tables)
  return ammo !== null && !member.inventory.some(({ item }) => item.definitionId === ammo)
}

/** 「バックスタブ」を選べない理由（REQ-135）。射程にはよらない */
export function backstabProblem(
  game: Game,
  member: Game['roster'][number],
  { tables }: Pick<Context, 'tables'>,
): 'NotHidden' | 'NoAmmo' | null {
  if (!isHidden(game, member.id)) return 'NotHidden'
  return lacksAmmo(member, tables) ? 'NoAmmo' : null
}

/** その行動を選べない理由。相手のグループがいるかも調べる */
function actionProblem(
  game: Game,
  member: Game['roster'][number],
  action: CombatAction,
  context: Context,
): Reason | null {
  switch (action.type) {
    case 'Defend':
      return null
    case 'Hide':
      return hideProblem(game, member, context)
    case 'Cover':
      return coverProblem(game, member, action.ally, context)
    case 'Cast':
      return orderProblem(game, member, action, context)
    case 'Use':
      return itemOrderProblem(game, member, action, context)
    case 'Fight':
    case 'Backstab':
    case 'Dispel': {
      const groupNumber = numberOf(groupsOf(game), action.target)
      if (groupNumber === 0) return 'NoTarget'
      if (action.type === 'Fight') return strikeProblem(game, member, groupNumber, context)
      return action.type === 'Backstab'
        ? backstabProblem(game, member, context)
        : dispelProblem(member, context)
    }
  }
}

// --- ラウンド ------------------------------------------------------------------

/** 双方の行動。毒と勝敗の判定（closeRound）は、呼ぶ側が続けて行う。呪文で抜けたら、着いた結果を返す */
export function fightRound(game: Game, actions: Actions, context: Context): Accepted | Arrival | Rejected {
  const able = ableMembers(game).map(({ id }) => id)
  for (const { character, action } of actions) {
    const member = memberOf(game, character)
    if (!member) return reject('NotInParty')
    if (member.status !== 'Ok') return reject('NotOk')
    const problem = actionProblem(game, member, action, context)
    if (problem) return reject(problem)
  }
  const commanded = new Set(actions.map(({ character }) => character))
  if (actions.length !== able.length || commanded.size !== able.length) return reject('CommandMissing')
  return resolve(game, actions, context)
}

/** 1人か1体の行動。order の小さい順に行う */
interface Turn {
  readonly order: number
  readonly act: (game: Game) => Accepted | Arrival
}

function resolve(game: Game, actions: Actions, context: Context): Accepted | Arrival {
  const stances: Stances = {
    defending: new Set(actions.filter(({ action }) => action.type === 'Defend').map((a) => a.character)),
    covers: membersInOrder(game).flatMap(({ id }) => {
      const action = actions.find(({ character }) => character === id)?.action
      return action?.type === 'Cover' ? [{ character: id, ally: action.ally }] : []
    }),
  }
  // 同じ順番なら味方、召喚した者、敵の順になるように並べる
  const turns = [
    ...memberTurns(game, actions, context),
    ...summonedTurns(game, context),
    ...(combatOf(game).surprised ? [] : monsterTurns(game, stances, context)),
  ].toSorted((a, b) => a.order - b.order)

  const events: GameEvent[] = []
  // 前のラウンドで姿を現した者を狙うのは、このラウンドの初めまで（REQ-202）
  let current: Game = { ...game, combat: { ...combatOf(game), exposedCharacters: [], risen: [] } }
  for (const { act } of turns) {
    const result = act(current)
    // 呪文で抜けたので、残りの者は行動しない
    if ('next' in result) return { ...result, events: [...events, ...result.events] }
    const settled = settleQuarry(result.game)
    current = revealDown(settled.game)
    events.push(...result.events, ...settled.events)
  }
  const spotted = spotHiders(current, combatOf(game).hiddenCharacters, context)
  const combat = combatOf(spotted.game)
  return accept({ ...spotted.game, combat: { ...combat, round: combat.round + 1, surprised: false } }, [
    ...events,
    ...spotted.events,
  ])
}

/** ラウンドの初めから効く構え */
interface Stances {
  readonly defending: ReadonlySet<number>
  /** かばう者と、かばわれる者。並び順 */
  readonly covers: readonly { readonly character: number; readonly ally: number }[]
}

/** このラウンドに一度死亡し、生き返った者か。選んであった行動も、向けられていた行動も、無効になる（REQ-91） */
const hasRisen = (game: Game, id: number): boolean => combatOf(game).risen.includes(id)

/** 行動の順番。delay は、振った値に足す値 */
function rollOrder(
  question: Question,
  { delay, min }: ReturnType<typeof initiativeOf>,
  { dice, tables }: Context,
): number {
  const { memberSides, memberMax } = tables.combat.initiative
  const rolled = dice.roll(question, 0, memberSides - 1)
  return Math.min(memberMax, Math.max(min, rolled + delay))
}

/** ボスの行動の順番。素早さから、キャラクターと同じ式で決める（REQ-248） */
function rollBossOrder(question: Question, agility: number, context: Context): number {
  const { swiftFrom, memberMin } = context.tables.combat.initiative
  if (agility >= swiftFrom) return 0
  return rollOrder(question, { delay: delayOf(agility, context.tables), min: memberMin }, context)
}

function memberTurns(game: Game, actions: Actions, context: Context): Turn[] {
  const groups = groupsOf(game)
  const front = frontRow(game, context).map(({ id }) => id)
  return membersInOrder(game).flatMap((member, place) => {
    const { id } = member
    const action = actions.find(({ character }) => character === id)?.action
    // かばうことは、順番によらず、ラウンドの初めから効く（REQ-152）
    if (!action || action.type === 'Defend' || action.type === 'Cover') return []
    const question = { kind: 'MemberInitiative', character: id } as const
    const order = rollOrder(question, initiativeOf(game, member, context.tables), context)
    const act = (now: Game): Accepted | Arrival => {
      // 順番が来る前に、行動できなくなった（REQ-91）
      if (memberOf(now, id)?.status !== 'Ok' || hasRisen(now, id)) return accept(now)
      if (action.type === 'Hide') return hide(now, id, context)
      if (action.type === 'Cast' || action.type === 'Use') {
        const released =
          action.type === 'Cast'
            ? cast(now, id, place, action, context)
            : useInCombat(now, id, place, action, context)
        return followThrough(released, context)
      }
      const { type, target } = action
      if (type === 'Dispel') return dispel(now, id, target, context)
      const style = type === 'Backstab' ? 'Backstab' : front.includes(id) ? 'Front' : 'Back'
      return strike(now, id, place, target, numberOf(groups, target), style, context)
    }
    return [{ order, act }]
  })
}

/** 召喚した組の行動。途中で来た者は、次のラウンドから行動する（REQ-217） */
function summonedTurns(game: Game, context: Context): Turn[] {
  const { monsterMin, monsterMax } = context.tables.combat.initiative
  const question = { kind: 'MonsterInitiative', monsterParty: SUMMONED_PARTY } as const
  // 打撃は、前列の素手と同じ所まで届く。味方の打撃と同じく、ラウンドの初めの並びで数える
  const inReach = groupsOf(game).slice(0, context.tables.combat.reach.unarmed.front)
  return (summonedGroup(game)?.members ?? []).flatMap(({ status }, index) => {
    if (status !== 'Ok') return []
    const act = (now: Game) => actAsSummoned(now, index, inReach, context)
    return [{ order: context.dice.roll(question, monsterMin, monsterMax), act }]
  })
}

/** 前から何番目のグループか（1 から）。いなければ 0 */
const numberOf = (groups: readonly Target[], { monsterParty, group }: Target): number =>
  1 + groups.findIndex((g) => g.monsterParty === monsterParty && g.group === group)

/** 打撃の仕方。バックスタブか（REQ-134）、ラウンドの初めの列。投げられる武器は、後列からなら投げる（REQ-259） */
type StrikeStyle = 'Front' | 'Back' | 'Backstab'

/** 味方の打撃。狙うのは、グループの生きている者のうち、並び順の番号で決まる1体 */
function strike(
  game: Game,
  id: number,
  place: number,
  { monsterParty, group }: Target,
  groupNumber: number,
  style: StrikeStyle,
  { dice, rules, tables }: Context,
): Accepted {
  const member = memberOf(game, id)
  if (!member) return accept(game)
  const party = engaged(game).find((other) => other.id === monsterParty)
  const found = party?.groups[group]
  const alive = found?.members.flatMap((other, index) => (other.hp > 0 ? [{ ...other, index }] : [])) ?? []
  const target = alive[place % alive.length]
  if (!party || !found || !target) return accept(game, [{ type: 'TargetGone', character: id }])

  const row = rowOf(tables.monsters.monsters, found.monsterId)
  const attack = currentAttack(game, member, tables)
  const stabs = style === 'Backstab'
  const backstab = stabs ? backstabOf(member, tables) : { hit: 0, damageMultiplier: 1 }
  const { hit, multiplier } = (style === 'Back' ? attack.thrown : null) ?? { hit: attack.hit, multiplier: 1 }
  const lined = groupsOf(game).find((g) => g.monsterParty === monsterParty && g.group === group)
  const acChange = (lined?.entry.acChange ?? 0) + charmedAc(target, rules)
  const chance = memberHitChance(hit + backstab.hit, row.ac + acChange, groupNumber, tables)
  const times = currentAttacks(game, member, tables)
  const { hits, damage, beheaded, hp } = landBlows(
    member,
    attack,
    { times, chance, multiplier: multiplier * backstab.damageMultiplier },
    target,
    found.monsterId,
    { dice, tables },
  )
  const foe: Foe = { monsterId: found.monsterId, identified: found.identified }
  const { status } = jolt({ ...target, hp }, damage, monsterParty, { dice, rules })
  const freed = status !== target.status
  const envenomed = coatedBlow(
    member,
    { aimed: target, row, monsterParty, foe, damage, hp },
    { dice, rules, tables },
  )
  const struck = accept(
    changeParties(stabs ? expose(game, id) : game, (other) =>
      other === party ? withMember(party, group, target.index, { hp, status, ...envenomed.change }) : other,
    ),
    [
      ...(stabs ? [{ type: 'Backstabbed' as const, character: id }] : []),
      { type: 'MemberAttacked', character: id, foe, hits, damage, killed: hp === 0 && !beheaded },
      ...(beheaded ? [{ type: 'FoeBeheaded' as const, character: id, foe }] : []),
      ...(freed ? [{ type: 'FoesFreed' as const, foe, from: 'Charmed' as const, count: 1 }] : []),
      ...envenomed.events,
    ],
  )
  return hp === 0 ? accept(creditKill(struck.game, party.id, row.xp), struck.events) : struck
}

/** 敵の行動と、狙う相手と順番を、ラウンドの初めに決める。打撃で狙うのは、隠れていない前列と、姿を現した者（REQ-202） */
function monsterTurns(game: Game, stances: Stances, context: Context): Turn[] {
  const { dice, rules, tables } = context
  const { monsterMin, monsterMax } = tables.combat.initiative
  const front = frontRow(game, context)
  const { exposedCharacters } = combatOf(game)
  const targetsOf = (reachesBack: boolean) =>
    membersInOrder(game)
      .filter((c) => front.includes(c) || ((reachesBack || exposedCharacters.includes(c.id)) && !isDown(c)))
      .map(({ id }) => id)
      .filter((id) => !isHidden(game, id))
  const nearTargets = targetsOf(false)
  const hasSummoned = summonedGroup(game) !== undefined
  const outmatched = outmatches(oddsOf(game, context))
  return groupsOf(game).flatMap((entry, i) => {
    const { monsterParty, group, found } = entry
    const boss = bossTraits(game, monsterParty, found.monsterId, tables)
    const targets = boss?.reachesBack ? targetsOf(true) : nearTargets
    const question = { kind: 'MonsterInitiative', monsterParty } as const
    const orderOf = () =>
      boss ? rollBossOrder(question, boss.agility, context) : dice.roll(question, monsterMin, monsterMax)
    return found.members.flatMap(({ status }, index) => {
      if (status !== 'Ok') return []
      const action = chooseFoeAction(game, entry, index, outmatched, context)
      if (action) {
        const act = (now: Game) => performFoeAction(now, { monsterParty, group }, index, action, context)
        return [{ order: orderOf(), act }]
      }
      if (targets.length === 0 && !hasSummoned) return []
      const chance = boss?.reachesBack ? 1 : reachChance(i + 1, index, tables)
      if (chance < 1 && !dice.chance({ kind: 'MonsterReaches', monsterParty }, chance)) return []
      // パーティに狙える者がいなければ、必ず召喚した組を狙う（REQ-218）
      const aimsAtSummoned =
        hasSummoned &&
        (targets.length === 0 ||
          dice.chance({ kind: 'MonsterTargetsSummoned', monsterParty }, rules.summon.targetPercent / 100))
      if (aimsAtSummoned) {
        const act = (now: Game) => strikeSummoned(now, { monsterParty, group }, index, context)
        return [{ order: orderOf(), act }]
      }
      const target = dice.pick({ kind: 'MonsterTarget', monsterParty }, targets)
      return [
        {
          order: orderOf(),
          act: (now: Game) => bite(now, { monsterParty, group }, index, target, stances, context),
        },
      ]
    })
  })
}

/** 敵の打撃。かばう者がいれば、その者が受ける（REQ-151）。防ぐ品があれば、当たるかより先に、防げるかを判定する（REQ-199） */
function bite(
  game: Game,
  { monsterParty, group }: Target,
  index: number,
  aimedId: number,
  { defending, covers }: Stances,
  context: Context,
): Accepted {
  const { dice, rules, tables } = context
  const found = engaged(game).find(({ id }) => id === monsterParty)?.groups[group]
  const attacker = found?.members[index]
  const aimed = memberOf(game, aimedId)
  // 順番が来る前に、行動できなくなったか、狙った相手が死亡した（REQ-91）
  if (!found || attacker?.status !== 'Ok' || attacker.hp === 0 || !aimed || isDead(aimed)) return accept(game)
  if (hasRisen(game, aimedId)) return accept(game)

  const row = rowOf(tables.monsters.monsters, found.monsterId)
  const foe: Foe = { monsterId: found.monsterId, identified: found.identified }
  if (isHidden(game, aimedId)) return accept(game, [{ type: 'TargetLost', foe, character: aimedId }])
  // 行動できなくなった者は、もうかばえない（REQ-153）
  const cover = covers.find(
    ({ character, ally }) =>
      ally === aimedId && memberOf(game, character)?.status === 'Ok' && !hasRisen(game, character),
  )
  const target = (cover && memberOf(game, cover.character)) ?? aimed
  const targetId = target.id
  const covered = cover ? [{ type: 'Covered' as const, ...cover }] : []
  const ward = wardChance(target, row.kind, tables)
  if (ward > 0 && dice.chance({ kind: 'WardHolds', character: targetId }, ward))
    return accept(game, [...covered, { type: 'AttackWarded', foe, character: targetId }])

  // 防御していても、行動できなくなっていれば効かない
  const chance = monsterHitChance(
    row.hp.count,
    currentArmorClass(game, target, tables),
    defending.has(targetId) && target.status === 'Ok',
    tables,
  )
  const { hits, damage: sum } = landMonsterBlows(row, monsterParty, chance, context)
  const damage = Math.floor(
    sum *
      (target.status === 'Asleep' ? tables.combat.damage.asleepMultiplier : 1) *
      (cover ? rules.combat.coverDamageMultiplier : 1),
  )
  const combat = combatOf(game)
  const hurt = loseHp(target, damage)
  const { member, drained, events } =
    damage > 0
      ? afflict(hurt, row, !combat.drained.includes(targetId), context)
      : { member: hurt, drained: false, events: [] }
  const next: Game = {
    ...game,
    roster: game.roster.map((c) => (c === target ? member : c)),
    combat: drained ? { ...combat, drained: [...combat.drained, targetId] } : combat,
  }
  return accept(next, [
    ...covered,
    { type: 'MonsterAttacked', foe, character: targetId, hits, damage },
    ...events,
    ...(isDead(member) ? [{ type: 'Died' as const, character: targetId }] : []),
  ])
}

/** 沈黙と妨害が解ける判定をして、倒した者を除き、敵が残っていなければ勝利に、残っていれば敵の HP を回復し、グループを前進させる（REQ-89, 201, 206）。before は、ラウンドの初めの状態。全滅していないことを、呼ぶ側が確かめておく */
export function closeRound(game: Game, before: Game, context: Context): Accepted {
  // 毒で倒れた者も、姿を現す（REQ-160）
  const revealed = revealDown(game)
  const goesOn = groupsOf(revealed).some(({ found }) => hasAlive(found))
  // 勝ったなら、続く MonsterTurn で判定する
  const heard = goesOn ? endAfflictions(revealed, before, context) : accept(revealed)
  const lasted = goesOn ? expireImmunity(heard.game) : accept(heard.game)
  const swept = sweep(lasted.game)
  if (engaged(swept).length > 0) {
    const kept = closeSummoned(swept, context)
    const advanced = advanceGroups(regenerate(kept.game, context), context)
    return accept(identify(advanced.game, context), [
      ...heard.events,
      ...lasted.events,
      ...kept.events,
      ...advanced.events,
    ])
  }
  const left = leaveCombat(swept)
  const { fallen, poisonedElsewhere } = combatOf(swept)
  const summoned = summonedGroup(swept)
  const rewarded = giveRewards(left.game, [...fallen, ...poisonedElsewhere], context)
  const isBeaten = fallen.length > 0
  return accept(rewarded.game, [
    { type: isBeaten ? 'CombatWon' : 'AllFoesFled' },
    ...(summoned ? [{ type: 'SummonedLeft' as const, monsterId: summoned.monsterId }] : []),
    ...left.events,
    ...rewarded.events,
  ])
}

/** 参加している敵の HP の回復（REQ-201） */
function regenerate(game: Game, context: Context): Game {
  const participants = new Set(combatOf(game).participants)
  return changeParties(game, (party) =>
    participants.has(party.id)
      ? { ...party, groups: party.groups.map((group) => regenerateGroup(group, context)) }
      : party,
  )
}

const hasAlive = ({ members }: MonstersView['groups'][number]): boolean => members.some(({ hp }) => hp > 0)

/** 倒した者と、全員を倒したグループを除く。全滅した組は、逃げ道や増援の通り道をふさがないように、階からも除く */
function sweep(game: Game): Game {
  const combat = combatOf(game)
  const participants = new Set(combat.participants)
  const fallen = [...combat.fallen]
  // グループが減ると、組の中の順番が変わる
  const line = groupsOf(game).flatMap(({ monsterParty, group, found, entry }) => {
    if (!hasAlive(found)) return []
    const groups = engaged(game).find(({ id }) => id === monsterParty)?.groups ?? []
    return [{ ...entry, group: groups.slice(0, group).filter(hasAlive).length }]
  })
  const swept = changeParties(game, (party) => {
    if (!participants.has(party.id)) return party
    const rest = withoutFallen(party)
    if (rest.groups.length > 0) return rest
    if (combat.beaten.includes(party.id)) fallen.push(remainsOf(party))
    return undefined
  })
  const left = engaged(swept).map(({ id }) => id)
  return { ...swept, combat: { ...combat, participants: left, line, fallen } }
}

// --- 逃走 ----------------------------------------------------------------------

/** 逃げようとする。逃げられなければ、その理由（REQ-87, 88） */
export function tryFlee(game: Game, context: Context): Arrival | FleeFailure {
  if (game.party.heldTurns !== undefined) return 'Held'
  const cells = fleeCells(game)
  if (cells.length === 0) return 'NoCell'
  const percent = fleePercent(oddsOf(game, context), context)
  if (!context.dice.chance({ kind: 'FleeSucceeds' }, percent / 100)) return 'Unlucky'
  const to = context.dice.pick({ kind: 'FleeCell' }, cells)

  const left = escapeCombat(game, context)
  const opened = openDoor(left.game, to)
  if (opened.type === 'Rejected') throw new Error('通れないドアへ逃げようとした')
  const { depth } = placeOf(game).position
  const arrived = arrive(
    { ...opened.game, party: { ...opened.game.party, position: { depth, x: to.x, y: to.y } } },
    context,
  )
  return { ...arrived, events: [{ type: 'Fled' }, ...left.events, ...opened.events, ...arrived.events] }
}

/** 逃げられなかったラウンド。味方は行動できない */
export function failToFlee(game: Game, cause: FleeFailure, context: Context): Accepted {
  const { game: after, events } = sufferRound(game, context)
  return accept(after, [{ type: 'FleeFailed', cause }, ...events])
}

/** 味方が行動できないラウンド。逃げられなかったときと、不意を突かれたとき（REQ-88, 276） */
export const sufferRound = (game: Game, context: Context): Accepted => resolve(game, [], context)
