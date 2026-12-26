import type { School } from '../generated/t07-spell-learning.ts'
import { resists } from './afflictions.ts'
import { rollDice } from './dice.ts'
import {
  changeParties,
  combatOf,
  creditKill,
  engaged,
  groupsOf,
  isBossKind,
  type FoeGroupView,
  type Target,
} from './engagement.ts'
import { armorClass, memberOf, withCharacters } from './equipment.ts'
import type { Game, LinedGroup } from './game.ts'
import { isDead, membersInOrder } from './party.ts'
import type { MonstersView } from './pursuit.ts'
import { resistChance, spellResistChance } from './resistance.ts'
import {
  accept,
  reject,
  type Accepted,
  type Context,
  type Foe,
  type GameEvent,
  type Reason,
  type Rejected,
  type SpellStatus,
} from './result.ts'
import { expose, isHidden } from './skills.ts'
import { rowOf, type Tables } from './tables.ts'
import { loseHp } from './wipe.ts'

// 戦闘とキャンプで唱える呪文（REQ-49, 93, 101, 146）。効果は T-08、式は docs/design/combat.md

type Member = Game['roster'][number]
type Monster = MonstersView['groups'][number]['members'][number]
type SpellRow = Tables['spells']['spells'][number]
type Effect<Type extends SpellRow['effect']['type']> = Extract<SpellRow['effect'], { type: Type }>

/** 呪文を唱える場面 */
export type SpellPlace = 'Combat' | 'Camp'

/** 戦闘で唱える指示。target は敵を、ally は味方を選ぶ呪文でだけ要る */
export interface SpellOrder {
  readonly type: 'Cast'
  readonly spell: string
  readonly target?: Target
  readonly ally?: number
}

// --- 唱えられるか ---------------------------------------------------------------

const spellOf = (spell: string, { spells }: Tables): SpellRow | undefined =>
  spells.spells.find(({ id }) => id === spell)

/** 残りの MP */
export function pointsFor({ mp }: Member, spell: string, { spellLearning }: Tables): number {
  const { school, level } = rowOf(spellLearning.spells, spell)
  return mp[school][level - 1] ?? 0
}

/** 覚えていて、その場面で使える呪文。T-07 の順 */
export const spellsFor = ({ knownSpells }: Member, place: SpellPlace, tables: Tables): readonly SpellRow[] =>
  tables.spellLearning.spells.flatMap(({ id }) => {
    const row = knownSpells.includes(id) ? spellOf(id, tables) : undefined
    return row?.usableIn.includes(place) ? [row] : []
  })

/** その呪文を唱えられない理由（REQ-101）。相手は調べない */
export function castProblem(
  member: Member,
  spell: string,
  place: SpellPlace,
  { tables }: Pick<Context, 'tables'>,
): 'SpellUnknown' | 'NotUsableHere' | 'Silenced' | 'NoPoints' | null {
  if (!member.knownSpells.includes(spell)) return 'SpellUnknown'
  if (!spellsFor(member, place, tables).some(({ id }) => id === spell)) return 'NotUsableHere'
  if (member.silenced) return 'Silenced'
  return pointsFor(member, spell, tables) === 0 ? 'NoPoints' : null
}

/** 声に出せない理由。不意を突いたラウンドには、唱えられない */
export const voiceProblem = (game: Game, { silenced }: Member): 'TooSudden' | 'Silenced' | null =>
  game.combat?.surprised ? 'TooSudden' : silenced ? 'Silenced' : null

/** 戦闘での指示を選べない理由。相手も調べる */
export function orderProblem(
  game: Game,
  member: Member,
  { spell, target, ally }: SpellOrder,
  context: Pick<Context, 'tables'>,
): Reason | null {
  const problem = castProblem(member, spell, 'Combat', context) ?? voiceProblem(game, member)
  if (problem) return problem
  const scope = spellOf(spell, context.tables)?.target
  if (scope === 'Foe' || scope === 'FoeGroup') return target && groupAt(game, target) ? null : 'NoTarget'
  return scope === 'Ally' ? allyProblem(game, ally) : null
}

/** 呪文をかける仲間に選べない理由 */
function allyProblem(game: Game, ally: number | undefined): 'NotInParty' | 'AllyDead' | null {
  const chosen = ally === undefined ? undefined : memberOf(game, ally)
  if (!chosen) return 'NotInParty'
  return isDead(chosen) ? 'AllyDead' : null
}

const groupAt = (game: Game, { monsterParty, group }: Target): FoeGroupView | undefined =>
  groupsOf(game).find((other) => other.monsterParty === monsterParty && other.group === group)

// --- AC ------------------------------------------------------------------------

/** 呪文も含めた、今の AC */
export function currentArmorClass(game: Game, member: Member, tables: Tables): number {
  const inCombat = (game.combat?.acChanges ?? [])
    .filter(({ character }) => character === member.id)
    .reduce((sum, { change }) => sum + change, 0)
  // 冒険の間の効果は、パーティの全員に効く
  const lasting = !game.party.members.includes(member.id)
    ? 0
    : game.party.activeEffects.reduce((sum, { spell }) => {
        const effect = spellOf(spell, tables)?.effect
        return sum + (effect?.type === 'Lasting' ? effect.armorClass : 0)
      }, 0)
  return armorClass(member, tables) + inCombat + lasting
}

/** 戦闘の間、効いている呪文を覚える */
function withEffect(game: Game, spell: string): Game {
  const combat = combatOf(game)
  if (combat.effects.includes(spell)) return game
  return { ...game, combat: { ...combat, effects: [...combat.effects, spell] } }
}

/** 戦闘の間の AC の増減を加える */
function changeMembersAc(game: Game, members: readonly Member[], spell: string, change: number): Accepted {
  const combat = combatOf(game)
  const characters = members.map(({ id }) => id)
  const acChanges = [...combat.acChanges, ...characters.map((character) => ({ character, change }))]
  return accept(withEffect({ ...game, combat: { ...combat, acChanges } }, spell), [
    { type: 'MembersAcChanged', characters, change },
  ])
}

const changeLine = (
  game: Game,
  { monsterParty, group }: Target,
  change: (entry: LinedGroup) => LinedGroup,
): Game => {
  const combat = combatOf(game)
  const line = combat.line.map((entry) =>
    entry.monsterParty === monsterParty && entry.group === group ? change(entry) : entry,
  )
  return { ...game, combat: { ...combat, line } }
}

// --- 味方が唱える ----------------------------------------------------------------

/** place は並び順の番号。敵の1体を狙う呪文は、打撃と同じ決め方で相手を選ぶ */
export function cast(game: Game, id: number, place: number, order: SpellOrder, context: Context): Accepted {
  const { tables } = context
  const member = memberOf(game, id)
  const row = spellOf(order.spell, tables)
  if (!member || !row) return accept(game)
  // 相手がいなくなっていれば、行動しない。MP も減らない（REQ-91）
  const ally = order.ally === undefined ? undefined : memberOf(game, order.ally)
  if (row.target === 'Ally' && (!ally || isDead(ally)))
    return accept(game, [{ type: 'AllyGone', character: id }])
  const foes = foesAimedAt(game, row, order.target)
  const isAimedAtFoes = row.target === 'Foe' || row.target === 'FoeGroup' || row.target === 'AllFoes'
  if (isAimedAtFoes && foes.length === 0) return accept(game, [{ type: 'TargetGone', character: id }])

  const told: GameEvent = { type: 'SpellCast', character: id, spell: row.id }
  const spent = spendPoint(game, member, row.id, tables)
  // 順番が来る前に黙らされた。原典と同じく、MP は減る
  if (member.silenced) return accept(spent, [told, { type: 'SpellInaudible' }])
  // 敵にかけると、姿を現す（REQ-202）
  const seen = isAimedAtFoes && isHidden(spent, id) ? expose(spent, id) : spent
  const result = isAimedAtFoes
    ? affectFoes(seen, foes, row, place, context)
    : aidMembers(spent, row, row.target === 'Ally' ? order.ally : id, context)
  return accept(result.game, [told, ...result.events])
}

function spendPoint(game: Game, member: Member, spell: string, { spellLearning }: Tables): Game {
  const { school, level } = rowOf(spellLearning.spells, spell)
  const points = member.mp[school].map((left, i) => (i === level - 1 ? left - 1 : left))
  return withCharacters(game, { ...member, mp: { ...member.mp, [school]: points } })
}

const hasAlive = ({ found }: FoeGroupView): boolean => found.members.some(({ hp }) => hp > 0)
function foesAimedAt(game: Game, { target }: SpellRow, aimed: Target | undefined): readonly FoeGroupView[] {
  if (target === 'AllFoes') return groupsOf(game).filter(hasAlive)
  const view = aimed && groupAt(game, aimed)
  return view && hasAlive(view) ? [view] : []
}

/** 味方にかける。target が1人なら chosen、Party なら全員 */
function aidMembers(
  game: Game,
  { id: spell, target, effect, duration }: SpellRow,
  chosen: number | undefined,
  { dice }: Context,
): Accepted {
  const members = membersInOrder(game).filter(({ id }) => target === 'Party' || id === chosen)
  if (effect.type === 'ArmorClass') return changeMembersAc(game, members, spell, effect.change)
  if (effect.type === 'Lasting' && duration === 'WholeExpedition') {
    const others = game.party.activeEffects.filter((active) => active.spell !== spell)
    const activeEffects = [...others, { spell, duration, remainingTurns: null }]
    return accept({ ...game, party: { ...game.party, activeEffects } }, [{ type: 'SpellLasts', spell }])
  }
  if (effect.type !== 'Heal') throw new Error(`${spell} は、味方にかけられない`)
  const events: GameEvent[] = []
  const treated = members.map((member) => {
    const healed = effect.dice ? rollDice(dice, { kind: 'SpellAmount' }, effect.dice) : 0
    const hp = effect.full ? member.maxHp : Math.min(member.maxHp, member.hp + healed)
    const isCured = effect.cures.some((status) => status === member.status)
    const isCleansed = member.poisoned && effect.cures.includes('Poisoned')
    if (hp > member.hp) events.push({ type: 'Healed', character: member.id, amount: hp - member.hp })
    if (isCured || isCleansed) events.push({ type: 'Cured', character: member.id })
    return {
      ...member,
      hp,
      status: isCured ? ('Ok' as const) : member.status,
      poisoned: member.poisoned && !isCleansed,
    }
  })
  if (events.length === 0) events.push({ type: 'SpellFailed' })
  return accept(withCharacters(game, ...treated), events)
}

/** 敵のグループごとに効果を及ぼす */
function affectFoes(
  game: Game,
  views: readonly FoeGroupView[],
  spell: SpellRow,
  place: number,
  context: Context,
): Accepted {
  const events: GameEvent[] = []
  let current = game
  for (const view of views) {
    const { found, monsterParty, group } = view
    const foe: Foe = { monsterId: found.monsterId, identified: found.identified }
    const { effect } = spell
    if (effect.type === 'ArmorClass') {
      const { change } = effect
      current = changeLine(current, view, (entry) => ({ ...entry, acChange: (entry.acChange ?? 0) + change }))
      current = withEffect(current, spell.id)
      events.push({ type: 'FoesExposed', foe, change })
      continue
    }
    const row = rowOf(context.tables.monsters.monsters, found.monsterId)
    const alive = found.members.flatMap(({ hp }, index) => (hp > 0 ? [index] : []))
    const aimed = spell.target === 'Foe' ? alive.slice(place % alive.length).slice(0, 1) : alive
    const isBoss = isBossKind(current, monsterParty, found.monsterId)
    const after = found.members.map((member, index) =>
      aimed.includes(index) ? affectFoe(member, row, effect, isBoss, monsterParty, context) : member,
    )
    const killed = aimed.filter((index) => after[index]?.hp === 0).length
    current = changeParties(current, (party) =>
      party.id === monsterParty
        ? { ...party, groups: party.groups.map((g, i) => (i === group ? { ...g, members: after } : g)) }
        : party,
    )
    if (killed > 0) current = creditKill(current, monsterParty, killed * row.xp)
    const status = effect.type === 'Inflict' ? effect.status : effect.type === 'Perish' ? 'Dead' : null
    if (status) {
      const count = aimed.filter((index) => after[index] !== found.members[index]).length
      events.push({ type: 'FoesAfflicted', foe, status, count })
    } else {
      const amounts = aimed.map((index) => (found.members[index]?.hp ?? 0) - (after[index]?.hp ?? 0))
      events.push({ type: 'FoesHurt', foe, amounts, killed })
    }
  }
  return accept(current, events)
}

type MonsterRow = Tables['monsters']['monsters'][number]
/** 効かなければ、元のままの値を返す */
function affectFoe(
  member: Monster,
  row: MonsterRow,
  effect: SpellRow['effect'],
  isBoss: boolean,
  monsterParty: number,
  { dice }: Context,
): Monster {
  switch (effect.type) {
    case 'Damage': {
      if (effect.onlyKind !== null && effect.onlyKind !== row.kind) return member
      if (
        row.spellImmunity > 0 &&
        dice.chance({ kind: 'FoeUnaffected', monsterParty }, row.spellImmunity / 100)
      )
        return member
      const full = rollDice(dice, { kind: 'SpellAmount' }, effect.dice)
      const isEased = row.resists.some((element) => element === effect.element)
      return { ...member, hp: Math.max(0, member.hp - (isEased ? halve(full) : full)) }
    }
    case 'LeaveHp':
      if (isBoss) return member
      return { ...member, hp: Math.min(member.hp, rollDice(dice, { kind: 'SpellAmount' }, effect.dice)) }
    case 'Perish': {
      // 必ず倒す呪文は、解呪と同じく、ボス自身には効かない
      const survives = isBoss || row.hp.count > effect.maxLevel || effect.immuneKinds.includes(row.kind)
      return survives ? member : { ...member, hp: 0 }
    }
    case 'Inflict':
      return inflictFoe(member, row, effect, isBoss, monsterParty, dice)
    case 'Heal':
    case 'ArmorClass':
    case 'Lasting':
      throw new Error(`${effect.type} は、敵にかけられない`)
  }
}

function inflictFoe(
  member: Monster,
  row: MonsterRow,
  { status, foeResist, immuneKinds, needsSleepable }: Effect<'Inflict'>,
  isBoss: boolean,
  monsterParty: number,
  dice: Context['dice'],
): Monster {
  const isSame = status === 'Silenced' ? member.silenced : member.status === status
  // 麻痺している者は、もう眠らない
  const isDeeper = status === 'Asleep' && member.status === 'Paralyzed'
  const isImmune =
    (needsSleepable && !row.sleepable) || immuneKinds.includes(row.kind) || (status === 'Dead' && isBoss)
  if (isSame || isDeeper || isImmune) return member
  const percent = foeResist.basePercent + foeResist.percentPerLevel * row.hp.count
  if (dice.chance({ kind: 'FoeWithstands', monsterParty }, Math.min(100, percent) / 100)) return member
  if (status === 'Silenced') return { ...member, silenced: true }
  return status === 'Dead' ? { ...member, hp: 0 } : { ...member, status }
}

/** 端数は切り上げる。ブレスと同じ */
const halve = (damage: number): number => Math.ceil(damage / 2)

// --- 敵が唱える -----------------------------------------------------------------

/** 敵が唱える指示。aimed は、1人を狙う呪文の相手 */
export interface FoeSpellOrder {
  readonly type: 'Cast'
  readonly spell: string
  readonly school: School
  readonly aimed?: number
}

/** ラウンドの初めに、唱える呪文と狙う者を決める。唱えないか、狙える者がいなければ null。沈黙していても唱えようとする */
export function chooseFoeSpell(
  game: Game,
  { monsterParty, found, entry }: FoeGroupView,
  { dice, tables }: Context,
): FoeSpellOrder | null {
  const aim = (spell: string, school: School): FoeSpellOrder | null => {
    const order = { type: 'Cast', spell, school } as const
    if (rowOf(tables.spells.spells, spell).target !== 'Foe') return order
    const seen = membersInOrder(game).filter((member) => !isDead(member) && !isHidden(game, member.id))
    if (seen.length === 0) return null
    return { ...order, aimed: dice.pick({ kind: 'FoeSpellTarget', monsterParty }, seen).id }
  }
  const { mageSpells, priestSpells } = rowOf(tables.monsters.monsters, found.monsterId)
  const { foeSpells } = tables.combat
  const casts = (level: number): boolean =>
    level > 0 && dice.chance({ kind: 'FoeCasts', monsterParty }, foeSpells.percent / 100)
  const choose = (rows: typeof foeSpells.mage, level: number): string => {
    const row = rows[level - 1]
    if (!row) throw new Error(`T-12 に、レベル ${level} の呪文がない`)
    if (row.favored === row.other) return row.favored
    const favors = dice.chance({ kind: 'FoeSpellFavored', monsterParty }, foeSpells.favoredPercent / 100)
    return favors ? row.favored : row.other
  }
  let mage = mageSpells - (entry.tired?.Mage ?? 0)
  if (casts(mage)) {
    const lower = { kind: 'FoeSpellLower', monsterParty } as const
    while (mage > 1 && dice.chance(lower, foeSpells.mageLowerPercent / 100)) mage--
    return aim(choose(foeSpells.mage, mage), 'Mage')
  }
  const priest = priestSpells - (entry.tired?.Priest ?? 0)
  return casts(priest) ? aim(choose(foeSpells.priest, priest), 'Priest') : null
}

/** 唱える。行動できることは、呼ぶ側が確かめておく */
export function castByFoe(
  game: Game,
  caster: Target,
  index: number,
  { spell, school, aimed }: FoeSpellOrder,
  context: Context,
): Accepted {
  const { dice, tables } = context
  const view = groupAt(game, caster)
  const row = rowOf(tables.spells.spells, spell)
  if (!view) return accept(game)
  const { monsterParty, found } = view
  const foe: Foe = { monsterId: found.monsterId, identified: found.identified }
  const target = aimed === undefined ? undefined : memberOf(game, aimed)
  // 狙った者が、先に死亡したか、隠れた。打撃と同じ（REQ-91, 202）
  if (target && isDead(target)) return accept(game)
  if (target && isHidden(game, target.id))
    return accept(game, [{ type: 'TargetLost', foe, character: target.id }])
  const targets = target ? [target] : membersInOrder(game).filter((member) => !isDead(member))
  const alive = found.members.filter(({ hp }) => hp > 0).length
  const tires = dice.chance({ kind: 'FoeTires', monsterParty }, 1 / (alive + tables.combat.foeSpells.restDie))
  const after = !tires
    ? game
    : changeLine(game, caster, (entry) => {
        const tired = entry.tired ?? { Mage: 0, Priest: 0 }
        return { ...entry, tired: { ...tired, [school]: tired[school] + 1 } }
      })
  const told: GameEvent = { type: 'FoeSpellCast', foe, spell }
  if (found.members[index]?.silenced) return accept(after, [told, { type: 'SpellInaudible' }])
  const result = affectMembers(after, targets, row, context)
  return accept(result.game, [told, ...result.events])
}

/** 味方に効果を及ぼす。グループを狙う呪文は、隠れている者を含む、死亡していない全員に当たる */
function affectMembers(game: Game, targets: readonly Member[], spell: SpellRow, context: Context): Accepted {
  const { effect } = spell
  if (effect.type === 'ArmorClass') return changeMembersAc(game, targets, spell.id, effect.change)
  if (effect.type === 'Inflict') return inflictMembers(game, targets, effect, context)
  if (effect.type !== 'Damage' && effect.type !== 'LeaveHp')
    throw new Error(`${spell.id} は、敵が唱えられない`)

  const damages = targets.flatMap((member) => {
    const amount = damageTo(member, effect, context)
    return amount > 0 ? [{ character: member.id, amount }] : []
  })
  if (damages.length === 0) return accept(game, [{ type: 'SpellFailed' }])
  const amountOf = new Map(damages.map(({ character, amount }) => [character, amount]))
  const hurt = targets.map((member) => loseHp(member, amountOf.get(member.id) ?? 0))
  return accept(withCharacters(game, ...hurt), [
    { type: 'SpellHurt', damages },
    ...hurt.filter(isDead).map(({ id }) => ({ type: 'Died' as const, character: id })),
  ])
}

const resistsSpell = (member: Member, { dice, tables }: Context): boolean =>
  dice.chance({ kind: 'SpellResisted', character: member.id }, spellResistChance(member, tables))

function damageTo(member: Member, effect: Effect<'Damage' | 'LeaveHp'>, context: Context): number {
  const isEased = resistsSpell(member, context)
  const rolled = rollDice(context.dice, { kind: 'SpellAmount' }, effect.dice)
  if (effect.type === 'LeaveHp') {
    const full = Math.max(0, member.hp - rolled)
    return isEased ? halve(full) : full
  }
  const eased = isEased ? halve(rolled) : rolled
  return effect.element !== null && resists(member, effect.element, context.tables) ? halve(eased) : eased
}

const INFLICTED = {
  Asleep: 'FellAsleep',
  Silenced: 'Silenced',
  Paralyzed: 'Paralyzed',
  Dead: 'HeartStopped',
} as const satisfies Record<SpellStatus, GameEvent['type']>
/** 呪文への耐性（REQ-146）と、レベルなどによる確率の、どちらかで防げば受けない */
function inflictMembers(
  game: Game,
  targets: readonly Member[],
  { status, memberResist }: Effect<'Inflict'>,
  context: Context,
): Accepted {
  const { dice, tables } = context
  if (!memberResist) throw new Error('敵が唱えない呪文')
  const affected = targets.filter((member) => {
    const isOpen = status === 'Dead' || (status === 'Silenced' ? !member.silenced : member.status === 'Ok')
    if (!isOpen || resistsSpell(member, context)) return false
    const chance =
      memberResist.type === 'Level'
        ? Math.min(1, (memberResist.percentPerLevel * member.level) / 100)
        : resistChance(member, memberResist.category, tables)
    return !dice.chance({ kind: 'Withstands', character: member.id }, chance)
  })
  if (affected.length === 0) return accept(game, [{ type: 'SpellFailed' }])
  const characters = affected.map(({ id }) => id)
  const changed = affected.map((member): Member => {
    if (status === 'Silenced') return { ...member, silenced: true }
    return status === 'Dead' ? { ...member, hp: 0, status } : { ...member, status }
  })
  return accept(withCharacters(game, ...changed), [
    { type: INFLICTED[status], characters },
    ...(status === 'Dead' ? characters.map((character) => ({ type: 'Died' as const, character })) : []),
  ])
}

// --- キャンプ --------------------------------------------------------------------

export type CampSpellCommand =
  /** ally は、味方を選ぶ呪文でだけ要る */
  | {
      readonly type: 'CastInCamp'
      readonly character: number
      readonly spell: string
      readonly ally?: number
    }
  /** 自分たちにかけた効果を消す */
  | { readonly type: 'CancelEffect'; readonly spell: string }

/** キャンプで唱える、効果を消す（REQ-49）。turn は進まない。呼ぶ側が、キャンプの入力待ちであることを確かめておく */
export function executeCampSpell(
  game: Game,
  command: CampSpellCommand,
  context: Context,
): Accepted | Rejected {
  const { tables } = context
  if (command.type === 'CancelEffect') {
    const activeEffects = game.party.activeEffects.filter(({ spell }) => spell !== command.spell)
    if (activeEffects.length === game.party.activeEffects.length) return reject('NothingToRemove')
    return accept({ ...game, party: { ...game.party, activeEffects } })
  }
  const { character, spell, ally } = command
  const member = memberOf(game, character)
  if (!member) return reject('NotInParty')
  if (member.status !== 'Ok') return reject('NotOk')
  const problem = castProblem(member, spell, 'Camp', context)
  if (problem) return reject(problem)
  const row = rowOf(tables.spells.spells, spell)
  const unfit = row.target === 'Ally' ? allyProblem(game, ally) : null
  if (unfit) return reject(unfit)
  const result = aidMembers(spendPoint(game, member, spell, tables), row, ally, context)
  return accept(result.game, [{ type: 'SpellCast', character, spell }, ...result.events])
}

// --- 沈黙が解ける -----------------------------------------------------------------

/** ラウンドの終わりに、ラウンドの初め（before）から沈黙していた者の声が、確率で戻る（REQ-207） */
export function regainVoices(game: Game, before: Game, { dice, rules }: Context): Accepted {
  const chance = rules.wakePercent.voice / 100
  const wasSilenced = (id: number) => memberOf(before, id)?.silenced ?? false
  const voiced = membersInOrder(game).filter(
    (member) =>
      member.silenced &&
      !isDead(member) &&
      wasSilenced(member.id) &&
      dice.chance({ kind: 'VoiceReturns', character: member.id }, chance),
  )
  // ラウンドの途中では、敵の並びは変わらない
  const earlier = new Map(engaged(before).map((party) => [party.id, party]))
  const heard = changeParties(game, (party) => {
    const old = earlier.get(party.id)
    if (!old) return party
    const groups = party.groups.map((group, i) => {
      const members = group.members.map((member, j) => {
        const isHushed = member.silenced && member.hp > 0 && old.groups[i]?.members[j]?.silenced
        const returns = isHushed && dice.chance({ kind: 'VoiceReturnsToFoe', monsterParty: party.id }, chance)
        return returns ? { ...member, silenced: false } : member
      })
      return { ...group, members }
    })
    return { ...party, groups }
  })
  return accept(
    withCharacters(heard, ...voiced.map((member) => ({ ...member, silenced: false }))),
    voiced.map(({ id }) => ({ type: 'VoiceReturned', character: id })),
  )
}
