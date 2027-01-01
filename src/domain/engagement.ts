import { placeOf, withFloor } from './cells.ts'
import type { CombatState, Decree, Game, LinedGroup } from './game.ts'
import { ableMembers, deadMembers, isDown, membersInOrder, membersOf } from './party.ts'
import {
  calm,
  changeMonsters,
  clearHindrance,
  hasMember,
  provoke,
  pursue,
  strengthen,
  uncharm,
  type MonstersView,
  type MonsterView,
} from './pursuit.ts'
import { uncoat } from './poison.ts'
import { isRepelled } from './repel.ts'
import { giveRewards } from './reward.ts'
import { accept, type Accepted, type Context } from './result.ts'
import { canStepInto } from './route.ts'
import { rowOf, type Tables } from './tables.ts'

// 戦闘に入る、加わる、抜ける（契約の StartCombat、JoinCombat、LeaveCombat）。ラウンドの中は combat.ts

/** 戦闘に入るか、遠隔攻撃をすると消える呪文（REQ-130） */
const BROKEN_BY_ATTACK = 'masopic'
/** MASOPIC の効果を消す。有効だったなら知らせる */
export function dropMasopic(game: Game): Accepted {
  const activeEffects = game.party.activeEffects.filter(({ spell }) => spell !== BROKEN_BY_ATTACK)
  if (activeEffects.length === game.party.activeEffects.length) return accept(game)
  return accept({ ...game, party: { ...game.party, activeEffects } }, [
    { type: 'EffectEnded', spell: BROKEN_BY_ATTACK },
  ])
}

/** 戦闘中の Game から、戦闘の状態を取り出す */
export function combatOf({ combat }: Game): CombatState {
  if (!combat) throw new Error('戦闘中でない')
  return combat
}

export const changeParties = (
  game: Game,
  change: (party: MonstersView) => MonstersView | undefined,
): Game => {
  const { dungeon, floor } = placeOf(game)
  const monsters = floor.monsters.flatMap((party) => change(party) ?? [])
  return { ...game, dungeon: withFloor(dungeon, { ...floor, monsters }) }
}

const isAlive = (party: MonstersView): boolean => hasMember(party, ({ hp }) => hp > 0)

/** 参加しているモンスターパーティのうち、生きている者のいるもの。加わった順 */
export function engaged(game: Game): readonly MonstersView[] {
  const { monsters } = placeOf(game).floor
  return (game.combat?.participants ?? []).flatMap((id) => {
    const party = monsters.find((other) => other.id === id)
    return party && isAlive(party) ? [party] : []
  })
}

/** 狙うグループ。group は、そのモンスターパーティの中の順番（0 から） */
export interface Target {
  readonly monsterParty: number
  readonly group: number
}
export type FoeGroupView = Target & {
  readonly found: MonstersView['groups'][number]
  readonly entry: LinedGroup
}

/** 参加している敵のグループ。前から順に並ぶ。画面の番号と、命中や届く確率の「何番目」は、この順による */
export function groupsOf(game: Game): readonly FoeGroupView[] {
  const parties = engaged(game)
  return (game.combat?.line ?? []).flatMap((entry) => {
    const { monsterParty, group } = entry
    const found = parties.find(({ id }) => id === monsterParty)?.groups[group]
    return found ? [{ monsterParty, group, found, entry }] : []
  })
}

/** 組の全てのグループを、並びの形にする。移動画面でかけた弱体化と場を引き継ぐ（REQ-209, 229） */
const lineOf = ({ id, groups }: MonstersView): LinedGroup[] =>
  groups.map(({ weakened, fizzled }, group) => ({
    ...{ monsterParty: id, group },
    ...(weakened && { acChange: weakened.change }),
    ...(fizzled && { fizzle: fizzled.strength }),
  }))

/** ボス自身か。ボスは種類で見分けるので、同じ種類の手下も含む */
export const isBossKind = (game: Game, monsterParty: number, monsterId: string): boolean =>
  placeOf(game).floor.monsters.some(({ id, boss }) => id === monsterParty && boss) &&
  monsterId === game.scenario?.goal.boss?.monsterId

/** 標的の種類か（REQ-310）。同じ組の、ほかの種類は含まない */
export const isTargetKind = (game: Game, monsterParty: number, monsterId: string): boolean =>
  placeOf(game).floor.monsters.some(({ id, target }) => id === monsterParty && target) &&
  monsterId === game.scenario?.goal.target?.monsterId

/** 今のシナリオのボスの、T-14 の行。ボスのいない目的なら undefined */
export const bossRowOf = ({ scenario }: Game, { scenarioParts }: Tables) =>
  (scenario && rowOf(scenarioParts.goals, scenario.goal.definitionId).boss) ?? undefined

/** その種類がボス自身なら、T-14 の行。違えば undefined */
export const bossTraits = (game: Game, monsterParty: number, monsterId: string, tables: Tables) =>
  isBossKind(game, monsterParty, monsterId) ? bossRowOf(game, tables) : undefined

/** 1体でも倒したことを、この戦闘の間だけ覚える */
export function markBeaten(game: Game, monsterParty: number): Game {
  const combat = combatOf(game)
  if (combat.beaten.includes(monsterParty)) return game
  return { ...game, combat: { ...combat, beaten: [...combat.beaten, monsterParty] } }
}

/** 倒した分の経験値を加える。倒した者は、ラウンドの終わりまで hp 0 で残す */
export function creditKill(game: Game, monsterParty: number, xp: number): Game {
  const beaten = markBeaten(game, monsterParty)
  const combat = combatOf(beaten)
  return { ...beaten, combat: { ...combat, xp: combat.xp + xp } }
}

/** 前列。武器が遠くまで届き、隠れていなければ敵に狙われる者。並び順で、戦闘不能でない先頭の3人 */
export const frontRow = (game: Game, { tables }: Pick<Context, 'tables'>): Game['roster'] =>
  membersInOrder(game)
    .filter((c) => !isDown(c))
    .slice(0, tables.combat.reach.frontRow)

/** 生きている者のいるグループか。ラウンドの途中では、倒した者を hp 0 で残している */
export const hasAlive = ({ found }: FoeGroupView): boolean => found.members.some(({ hp }) => hp > 0)

/** 1つのグループを差し替える */
export const withGroup = (
  game: Game,
  { monsterParty, group }: Target,
  changed: MonstersView['groups'][number],
): Game =>
  changeParties(game, (party) =>
    party.id === monsterParty
      ? { ...party, groups: party.groups.map((g, i) => (i === group ? changed : g)) }
      : party,
  )

/** 1体の hp だけを変える */
export const withHp = (party: MonstersView, group: number, index: number, hp: number): MonstersView =>
  withMember(party, group, index, { hp })

/** 1体の状態を変える */
export const withMember = (
  party: MonstersView,
  group: number,
  index: number,
  change: Partial<MonsterView>,
): MonstersView => ({
  ...party,
  groups: party.groups.map((g, i) =>
    i === group ? { ...g, members: g.members.map((m, j) => (j === index ? { ...m, ...change } : m)) } : g,
  ),
})

/** Hostile で、パーティのマスへ歩いて入ろうとできる者がいるか（REQ-82, 85）。退魔で近づけない組は除く（REQ-149） */
export function canEngage(game: Game, party: MonstersView, tables: Tables): boolean {
  const { position, floor } = placeOf(game)
  return (
    party.mode === 'Hostile' &&
    hasMember(party, ({ status }) => status === 'Ok') &&
    canStepInto(floor, party, position) &&
    !isRepelled(game, party, tables)
  )
}

/** 戦闘に入る。turn は進まない。surprised なら、最初のラウンドは敵が行動しない */
export function startCombat(game: Game, id: number, surprised: boolean, context: Context): Accepted {
  const { position, floor } = placeOf(game)
  // KATU で友好的にした組は、戦いを仕掛けたら戻さない（REQ-159）
  const wasFriendly = floor.monsters.some((party) => party.id === id && party.friendly && !party.charmed)
  const met = changeParties(game, (party) =>
    party.id === id ? { ...provoke(pursue(uncharm(strengthen(party)), position)), friendly: false } : party,
  )
  const revealed = dropMasopic(met)
  const started: Game = {
    ...revealed.game,
    mode: 'Combat',
    phase: { kind: 'Input' },
    combat: {
      round: 0,
      participants: [id],
      line: floor.monsters.filter((party) => party.id === id).flatMap(lineOf),
      wasFriendly: wasFriendly ? [id] : [],
      summoned: [],
      hiddenCharacters: [],
      exposedCharacters: [],
      deadAtStart: deadMembers(game),
      effects: [],
      acChanges: [],
      hasted: [],
      quickened: [],
      sharpened: [],
      risen: [],
      decrees: [],
      barriers: { partyScreen: 0, partyFizzle: 0, foeScreen: 0 },
      drained: [],
      surprised,
      xp: 0,
      beaten: [],
      fallen: [],
      poisonedElsewhere: [],
      bossWishes: 0,
      immuneUntil: null,
    },
  }
  return accept(identify(started, context), [{ type: 'CombatStarted', surprised }, ...revealed.events])
}

/** 行動可能な者が1人ずつ、敵の正体を見破ろうとする（T-12） */
export function identify(game: Game, { dice, tables }: Context): Game {
  const { die, groups } = tables.combat.identification
  const places = Array.from({ length: groups }, (_, i) => i)
  return ableMembers(game).reduce((current, { id, level, attributes: { iq, piety } }) => {
    const probability = Math.min(1, (iq + piety + level) / die)
    if (!dice.chance({ kind: 'Identifies', character: id }, probability)) return current
    const number = dice.pick({ kind: 'IdentifiedGroup', character: id }, places)
    const target = groupsOf(current)[number]?.found
    return changeParties(current, (party) => ({
      ...party,
      groups: party.groups.map((group) => (group === target ? { ...group, identified: true } : group)),
    }))
  }, game)
}

/** 隣まで来た組を1つ加える。4グループを超える組は待たせ、加わる組がなければ入力を待つ（REQ-85, 90） */
export function joinCombat(game: Game, { rules, tables }: Context): Accepted {
  const combat = combatOf(game)
  const groupCount = groupsOf(game).length
  const joining = besieging(game, tables).find(
    (party) => groupCount + party.groups.length <= rules.limits.enemyGroups,
  )
  if (!joining) return accept({ ...game, phase: { kind: 'Input' } })
  const entered: Game = {
    ...changeParties(game, (party) => (party === joining ? provoke(strengthen(party)) : party)),
    combat: {
      ...combat,
      participants: [...combat.participants, joining.id],
      line: [...combat.line, ...lineOf(joining)],
    },
  }
  const isNew = ({ monsterParty }: Target) => monsterParty === joining.id
  const decreed = enactAll(entered, isNew, tables)
  const joined = accept(decreed.game, [{ type: 'Reinforced' }, ...decreed.events])
  const kind = besieging(joined.game, tables).length > 0 ? 'JoinPhase' : 'Input'
  return accept({ ...joined.game, phase: { kind } }, joined.events)
}

/** 味方がかけてある願いを、後から加わったグループに及ぼす（REQ-236） */
export const enactAll = (game: Game, isNew: (view: FoeGroupView) => boolean, tables: Tables): Accepted =>
  combatOf(game).decrees.reduce<Accepted>(({ game: now, events }, decree) => {
    const decreed = enactOn(now, groupsOf(now).filter(isNew), decree, tables)
    return accept(decreed.game, [...events, ...decreed.events])
  }, accept(game))

const DECREE_EVENTS = { stripped: 'FoesStripped', felled: 'FoesFelled', hushed: 'FoesHushed' } as const
/** 呪文無効化を持ち、まだ願いでなくしていないか */
export const isImmune = ({ found, entry }: FoeGroupView, { monsters }: Tables): boolean =>
  !entry.stripped && rowOf(monsters.monsters, found.monsterId).spellImmunity > 0

/**
 * 敵の全体にかける願いを、グループに及ぼす（REQ-236）。もう同じ状態の者がいても、解けなくなるので知らせる。
 * 呪文無効化をなくしたことは、持っていたグループだけを知らせる
 */
export function enactOn(
  game: Game,
  views: readonly FoeGroupView[],
  decree: Decree,
  tables: Tables,
): Accepted {
  const change = (member: MonsterView): MonsterView => {
    if (member.hp === 0 || decree === 'stripped') return member
    return decree === 'felled' ? { ...member, status: 'Paralyzed' } : { ...member, silenced: true }
  }
  const isAimed = (entry: Target) =>
    views.some((view) => view.monsterParty === entry.monsterParty && view.group === entry.group)
  const changed = views.reduce(
    (now, view) => withGroup(now, view, { ...view.found, members: view.found.members.map(change) }),
    game,
  )
  const combat = combatOf(changed)
  const line = combat.line.map((entry) => (isAimed(entry) ? { ...entry, [decree]: true } : entry))
  const told = decree === 'stripped' ? views.filter((view) => isImmune(view, tables)) : views
  return accept(
    { ...changed, combat: { ...combat, line } },
    told.map(({ found: { monsterId, identified } }) => ({
      ...{ type: DECREE_EVENTS[decree], foe: { monsterId, identified } },
    })),
  )
}

/** 加われる所にいる、まだ参加していない組。動けない組は除く（REQ-275） */
export function besieging(game: Game, tables: Tables): readonly MonstersView[] {
  return placeOf(game).floor.monsters.filter(
    (party) =>
      !party.dazed && !game.combat?.participants.includes(party.id) && canEngage(game, party, tables),
  )
}

/** 倒した者と、全員を倒したグループを除く。ラウンドの途中では、倒した者を hp 0 で残している */
export const withoutFallen = (party: MonstersView): MonstersView => ({
  ...party,
  groups: party.groups
    .map((group) => ({ ...group, members: group.members.filter(({ hp }) => hp > 0) }))
    .filter(({ members }) => members.length > 0),
})

/** 逃走か呪文で戦闘を抜ける。参加していた敵は、続く MonsterTurn で動けない（REQ-87, 214）。参加しないまま毒で倒れた組の報酬は出す（REQ-273） */
export function escapeCombat(game: Game, context: Context): Accepted {
  const { participants, poisonedElsewhere } = combatOf(game)
  const left = leaveCombat(
    changeParties(game, (party) => (participants.includes(party.id) ? { ...party, dazed: true } : party)),
  )
  const rewarded = giveRewards(left.game, poisonedElsewhere, context)
  return accept(rewarded.game, [...left.events, ...rewarded.events])
}

/** 戦闘を抜ける。倒した敵を階から除き、経験値を分ける（REQ-89, 159, 160, 170, 171, 229） */
export function leaveCombat(game: Game): Accepted {
  const combat = combatOf(game)
  const left = changeParties(game, (found) => {
    if (!combat.participants.includes(found.id)) return found
    // 呪文では、ラウンドの途中で抜ける
    const party = changeMonsters(withoutFallen(found), clearHindrance)
    if (party.groups.length === 0) return undefined
    const isAsleep = !hasMember(party, ({ status }) => status !== 'Asleep')
    const friendly = combat.wasFriendly.includes(party.id)
    if (!isAsleep && !friendly) return party
    const mode = isAsleep ? ('IdleAsleep' as const) : ('IdleWandering' as const)
    return { ...calm(party), mode, friendly, lostSightTurns: 0 }
  })
  return shareXp({ ...uncoatAll(regroup(left)), mode: 'Exploration', combat: null }, combat.xp)
}

/** キャンプを襲われて乱れた並びを、元に戻す（REQ-279） */
export const regroup = (game: Game): Game =>
  game.combat?.formation ? { ...game, party: { ...game.party, members: game.combat.formation } } : game

/** 装備中の武器に塗った毒を、全員から落とす。1回の戦闘で落ちる（REQ-270） */
export const uncoatAll = (game: Game): Game => ({
  ...game,
  roster: game.roster.map((c) => (game.party.members.includes(c.id) ? uncoat(c) : c)),
})

/** 経験値を、戦闘不能でない者で分ける（REQ-89, 170）。端数は捨てる */
export function shareXp(game: Game, xp: number): Accepted {
  const survivors = membersOf(game).filter((c) => !isDown(c))
  const share = survivors.length > 0 ? Math.floor(xp / survivors.length) : 0
  if (share === 0) return accept(game)
  const roster = game.roster.map((c) => (survivors.includes(c) ? { ...c, xp: c.xp + share } : c))
  return accept({ ...game, roster }, [{ type: 'XpGained', amount: share }])
}
