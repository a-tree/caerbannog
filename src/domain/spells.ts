import type { School } from '../generated/t07-spell-learning.ts'
import { resists } from './afflictions.ts'
import { bestow, boonProblem, type Boon } from './boons.ts'
import {
  changeLine,
  areFoesImmune,
  dissolve,
  fizzleGroup,
  raise,
  spellLevelOf,
  testBarrier,
  testFizzle,
  type Force,
} from './barriers.ts'
import { campDestination, choosesWarp, destinationProblem, type RelocationTarget } from './destination.ts'
import { rollDice } from './dice.ts'
import {
  changeParties,
  combatOf,
  creditKill,
  engaged,
  groupsOf,
  hasAlive,
  bossTraits,
  isBossKind,
  withGroup,
  type FoeGroupView,
  type Target,
} from './engagement.ts'
import { memberOf, withCharacters } from './equipment.ts'
import type { Game, LinedGroup } from './game.ts'
import { knownBy } from './magic.ts'
import { changeMembersAc, hasten, isSharpened, quicken, sharpen, withEffect } from './memberEffects.ts'
import { isDead, membersInOrder } from './party.ts'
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
import { refocus } from './pursuit.ts'
import { expose, isHidden } from './skills.ts'
import { affectGroup, halve, spellOf, type Effect, type SpellRow } from './spellEffects.ts'
import { summon, summonProblem } from './summoning.ts'
import { rowOf, type Tables } from './tables.ts'
import { mapFloor } from './vision.ts'
import type { WarpTarget } from './warp.ts'
import { loseHp } from './wipe.ts'
import { canWish, grantWish, payLevel, wishesFor, wishProblem, type WishName } from './wishes.ts'

// 戦闘とキャンプで唱える呪文（REQ-49, 93, 101, 146）。効果は T-08、式は docs/design/combat.md。移動画面のものは fieldSpells.ts

type Member = Game['roster'][number]

/** 呪文を唱える場面 */
export type SpellPlace = 'Combat' | 'Camp' | 'Exploration'

/** 戦闘で唱える指示。target は敵を、ally は味方を選ぶ呪文でだけ要る */
export interface SpellOrder extends Aim {
  readonly type: 'Cast'
  readonly spell: string
}
/** 呪文の相手 */
export interface Aim {
  readonly target?: Target
  readonly ally?: number
  /** 選んだ願い（MAHAMAN だけ） */
  readonly wish?: WishName
  /** 選んだ行き先（キャンプの MALOR だけ） */
  readonly destination?: WarpTarget
}

// --- 唱えられるか ---------------------------------------------------------------

/** 残りの MP */
export function pointsFor({ mp }: Member, spell: string, { spellLearning }: Tables): number {
  const { school, level } = rowOf(spellLearning.spells, spell)
  return mp[school][level - 1] ?? 0
}

/** 覚えていて、その場面で使える呪文。T-07 の順 */
export const spellsFor = (member: Member, place: SpellPlace, tables: Tables): readonly SpellRow[] =>
  tables.spellLearning.spells.flatMap(({ id }) => {
    const row = knownBy(member).has(id) ? spellOf(id, tables) : undefined
    return row?.usableIn.includes(place) ? [row] : []
  })

/** その呪文を唱えられない理由（REQ-101）。相手は調べない */
export function castProblem(
  member: Member,
  spell: string,
  place: SpellPlace,
  { tables }: Pick<Context, 'tables'>,
): 'SpellUnknown' | 'NotUsableHere' | 'Silenced' | 'NoPoints' | null {
  if (!knownBy(member).has(spell)) return 'SpellUnknown'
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
  order: SpellOrder,
  context: Pick<Context, 'tables'>,
): Reason | null {
  return (
    castProblem(member, order.spell, 'Combat', context) ??
    voiceProblem(game, member) ??
    levelProblem(member, order.spell, context.tables) ??
    aimProblem(game, rowOf(context.tables.spells.spells, order.spell), order)
  )
}

/** 願いの代償を払えない理由（REQ-233） */
export const levelProblem = (member: Member, spell: string, tables: Tables): 'LevelTooLow' | null =>
  spellOf(spell, tables)?.effect.type === 'Wish' && !canWish(member) ? 'LevelTooLow' : null

/** 選んだ相手に、その呪文をかけられない理由 */
export function aimProblem(
  game: Game,
  { target: scope, effect }: SpellRow,
  { target, ally, wish, destination }: Aim,
): Reason | null {
  if (game.mode === 'Camp' && choosesWarp(effect)) return destinationProblem(game, destination)
  if (effect.type === 'Summon') return summonProblem(game)
  if (effect.type === 'Wish') return wishProblem(game, effect, wish, target)
  if (scope === 'Foe' || scope === 'FoeGroup') return target && groupAt(game, target) ? null : 'NoTarget'
  return scope === 'Ally' ? allyProblem(game, ally, effect) : null
}

type AllyProblem = 'NotInParty' | 'AllyDead' | 'NotRevivable' | 'AlreadySharpened'
/** 呪文をかける仲間に選べない理由。蘇生は、効く状態の者だけを選べる */
export function allyProblem(
  game: Game,
  ally: number | undefined,
  effect: SpellRow['effect'],
): AllyProblem | null {
  const chosen = ally === undefined ? undefined : memberOf(game, ally)
  if (!chosen) return 'NotInParty'
  if (effect.type === 'Revive') return canRevive(chosen, effect) ? null : 'NotRevivable'
  if (isDead(chosen)) return 'AllyDead'
  return effect.type === 'Sharpen' && isSharpened(game, chosen.id) ? 'AlreadySharpened' : null
}

const groupAt = (game: Game, { monsterParty, group }: Target): FoeGroupView | undefined =>
  groupsOf(game).find((other) => other.monsterParty === monsterParty && other.group === group)

// --- 味方が唱える ----------------------------------------------------------------

/** place は並び順の番号。敵の1体を狙う呪文は、打撃と同じ決め方で相手を選ぶ */
export function cast(game: Game, id: number, place: number, order: SpellOrder, context: Context): Released {
  const { tables } = context
  const member = memberOf(game, id)
  const row = spellOf(order.spell, tables)
  if (!member || !row) return accept(game)
  const pay = (): Payment => {
    const told: GameEvent = { type: 'SpellCast', character: id, spell: row.id }
    const spent = spendPoint(game, member, row.id, tables)
    // 順番が来る前に黙らされた。原典と同じく、MP は減る
    if (member.silenced) return { ...accept(spent, [told, { type: 'SpellInaudible' }]), fizzled: true }
    const force = { level: member.level, wear: spellLevelOf(row.id, tables) }
    const field = testBarrier(spent, 'partyFizzle', force, context)
    return { ...accept(field.game, [told, ...field.events]), fizzled: field.held }
  }
  return release(
    game,
    id,
    { place, casterAttribute: attributeFor(member, row.id, tables) },
    row,
    order,
    pay,
    context,
  )
}

/** MP か品を使った結果。fizzled なら、効果は起きない */
type Payment = Accepted & { readonly fizzled: boolean }

/** パーティを移す呪文を唱えたか、品を使った。移すことは、呼ぶ側が続けて行う（relocation.ts の followThrough） */
export interface Relocating {
  readonly type: 'Relocating'
  readonly paid: Accepted
  readonly to: RelocationTarget
}
/** 呪文を唱えたか、品を使った結果 */
export type Released = Accepted | Relocating

/** 敵がいなくなっていれば、起こさない効果 */
const NEEDS_FOES: ReadonlySet<SpellRow['effect']['type']> = new Set([
  ...(['Relocate', 'Summon', 'Quicken', 'Sharpen'] as const),
])

/** 戦闘で、呪文の効果を及ぼす。品を使ったとき（itemUse.ts）と共通。相手がいなくなっていれば、行動せず、MP も品も使わない（REQ-91） */
export function release(
  game: Game,
  id: number,
  { place, casterAttribute }: Omit<Caster, 'casterLevel'>,
  row: SpellRow,
  aim: Aim,
  pay: () => Payment,
  context: Context,
): Released {
  // もう勝っているので、抜けずに報酬を得る。召喚もせず、この戦闘だけの品も使わない
  const isOver = engaged(game).length === 0
  if (isOver && NEEDS_FOES.has(row.effect.type)) return accept(game)
  if (row.target === 'Ally') {
    const problem = allyProblem(game, aim.ally, row.effect)
    // 同じラウンドに、先の者が強めた
    if (problem === 'AlreadySharpened' && aim.ally !== undefined)
      return accept(game, [{ type: 'SharpenedBefore', character: id, ally: aim.ally }])
    if (problem) return accept(game, [{ type: 'AllyGone', character: id }])
  }
  // 同じラウンドに、先に呼び出された
  if (row.effect.type === 'Summon' && summonProblem(game))
    return accept(game, [{ type: 'GateClosed', character: id }])
  if (row.effect.type === 'Wish') return makeWish(game, id, row.id, row.effect, aim, pay, context)
  const foes = foesAimedAt(game, row, aim.target)
  const isAimedAtFoes = row.target === 'Foe' || row.target === 'FoeGroup' || row.target === 'AllFoes'
  if (isAimedAtFoes && foes.length === 0) return accept(game, [{ type: 'TargetGone', character: id }])

  const paid = pay()
  if (paid.fizzled) return paid
  const level = memberOf(paid.game, id)?.level ?? 1
  if (row.effect.type === 'Relocate') return { type: 'Relocating', paid, to: row.effect.inCombat }
  if (row.effect.type === 'Summon') {
    const called = summon(paid.game, level, row.effect, context)
    return accept(called.game, [...paid.events, ...called.events])
  }
  // 敵にかけると、姿を現す（REQ-202）
  const seen = isAimedAtFoes && isHidden(paid.game, id) ? expose(paid.game, id) : paid.game
  const result = isAimedAtFoes
    ? hurlAtFoes(seen, foes, row, { place, casterLevel: level, casterAttribute }, context)
    : aidMembers(seen, row, { chosen: row.target === 'Ally' ? aim.ally : id, casterLevel: level }, context)
  // PALIOS を唱えただけで場が消えたなら、「何も起きなかった」とは知らせない
  const isDone = row.effect.type === 'Dissolve' && paid.events.some(({ type }) => type === 'BarrierGone')
  const told = isDone ? result.events.filter(({ type }) => type !== 'SpellFailed') : result.events
  return accept(result.game, [...paid.events, ...told])
}

/** 願いを1つ起こし、レベルを下げる（REQ-232〜234）。叶えられる願いがなければ、何も払わない */
function makeWish(
  game: Game,
  id: number,
  spell: string,
  effect: Effect<'Wish'>,
  aim: Aim,
  pay: () => Payment,
  context: Context,
): Accepted {
  const member = memberOf(game, id)
  if (!member) return accept(game)
  // 順番の前に、敵にレベルを下げられた
  if (!canWish(member)) return accept(game, [{ type: 'WishUnspoken', character: id, cause: 'LevelTooLow' }])
  if (effect.chosen && wishProblem(game, effect, aim.wish, aim.target) === 'NoTarget')
    return accept(game, [{ type: 'TargetGone', character: id }])
  const wishes = wishesFor(game, effect, aim, context)
  if (wishes.length === 0)
    return accept(game, [{ type: 'WishUnspoken', character: id, cause: 'NothingToGrant' }])
  const paid = pay()
  if (paid.fizzled) return paid
  const wish = (effect.chosen ? aim.wish : undefined) ?? context.dice.pick({ kind: 'WishGranted' }, wishes)
  const target = effect.chosen ? aim.target : undefined
  const granted = grantWish(paid.game, { character: id, spell }, wish, target, context)
  const spent = payLevel(granted.game, id, context)
  return accept(spent.game, [...paid.events, ...granted.events, ...spent.events])
}

/** その呪文の系統の能力値。MAGE は知恵、PRIEST は信仰心（REQ-238） */
export const attributeFor = ({ attributes }: Member, spell: string, { spellLearning }: Tables): number =>
  rowOf(spellLearning.spells, spell).school === 'Mage' ? attributes.iq : attributes.piety

export function spendPoint(game: Game, member: Member, spell: string, { spellLearning }: Tables): Game {
  const { school, level } = rowOf(spellLearning.spells, spell)
  const points = member.mp[school].map((left, i) => (i === level - 1 ? left - 1 : left))
  return withCharacters(game, { ...member, mp: { ...member.mp, [school]: points } })
}

function foesAimedAt(game: Game, { target }: SpellRow, aimed: Target | undefined): readonly FoeGroupView[] {
  if (target === 'AllFoes') return groupsOf(game).filter(hasAlive)
  const view = aimed && groupAt(game, aimed)
  return view && hasAlive(view) ? [view] : []
}

/** 味方か、今いる階にかける。target が1人なら chosen、Party なら全員 */
export function aidMembers(
  game: Game,
  { id: spell, target, effect, duration }: SpellRow,
  { chosen, casterLevel }: { readonly chosen: number | undefined; readonly casterLevel: number },
  context: Context,
): Accepted {
  const { dice, rules } = context
  if (effect.type === 'Dissolve') return dissolve(game)
  if (effect.type === 'Screen') return raise(game, 'partyScreen', casterLevel)
  if (effect.type === 'MapFloor') return accept(mapFloor(game), [{ type: 'FloorMapped' }])
  const members = membersInOrder(game).filter(({ id }) => target === 'Party' || id === chosen)
  if (effect.type === 'ArmorClass') return changeMembersAc(game, members, spell, effect.change)
  if (effect.type === 'Haste') return hasten(game, members, spell, effect, context.tables)
  if (effect.type === 'Quicken') return quicken(game, members, spell, effect)
  if (effect.type === 'Sharpen') return sharpen(game, members, spell, effect)
  if (effect.type === 'Lasting') {
    if (duration === 'Instant' || duration === 'CombatOnly') throw new Error(`${spell} の長さが合わない`)
    const { shortTurns, longTurns } = rules.duration
    const remainingTurns = { ShortTurns: shortTurns, LongTurns: longTurns, WholeExpedition: null }[duration]
    const others = game.party.activeEffects.filter((active) => active.spell !== spell)
    const activeEffects = [...others, { spell, duration, remainingTurns }]
    return accept({ ...game, party: { ...game.party, activeEffects } }, [{ type: 'SpellLasts', spell }])
  }
  if (effect.type === 'Revive') {
    const [fallen] = members
    return fallen ? revive(game, fallen, effect, context) : accept(game)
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

// --- 蘇生 ----------------------------------------------------------------------

const canRevive = ({ status }: Member, { from }: Effect<'Revive'>): boolean =>
  from.some((other) => other === status)

/** 蘇生の見込み */
export interface Revival {
  readonly percent: number
  /** 失敗したときの状態（REQ-14） */
  readonly failure: 'Ashes' | 'Lost'
  /** 成功したときに、生命力の低下に耐えられるか。耐えられなければ、Lost になる */
  readonly endures: boolean
}
function outlookOf(
  { status, attributes: { vitality } }: Member,
  { success }: Effect<'Revive'>,
  { experience }: Tables,
): Revival {
  return {
    percent: Math.min(100, success.base + success.perVitality * vitality),
    failure: status === 'Dead' ? 'Ashes' : 'Lost',
    // 宿屋での老衰（level.ts）と同じ決まり
    endures: vitality - 1 > experience.attributeChange.deathVitality,
  }
}
/** その呪文で生き返らせるときの見込み。効かない相手か、蘇生でない呪文なら null */
export function revivalOf(member: Member, spell: string, tables: Tables): Revival | null {
  const effect = spellOf(spell, tables)?.effect
  return effect?.type === 'Revive' && canRevive(member, effect) ? outlookOf(member, effect, tables) : null
}

function revive(game: Game, member: Member, effect: Effect<'Revive'>, { dice, tables }: Context): Accepted {
  const { id: character, attributes, maxHp } = member
  const { percent, failure, endures } = outlookOf(member, effect, tables)
  const succeeds = dice.chance({ kind: 'RevivalSucceeds', character }, percent / 100)
  if (!succeeds || !endures) {
    const status = succeeds ? 'Lost' : failure
    return accept(withCharacters(game, { ...member, status }), [{ type: 'RevivalFailed', character, status }])
  }
  const weaker = { ...attributes, vitality: attributes.vitality - 1 }
  const hp = effect.full ? maxHp : 1
  // 毒も沈黙も残さない。残すと、HP 1 で生き返っても、次のターンに毒で死ぬ
  const revived: Member = {
    ...member,
    ...{ status: 'Ok', hp, attributes: weaker, poisoned: false, silenced: false },
  }
  return accept(withCharacters(game, revived), [
    { type: 'Revived', character },
    { type: 'AttributeChanged', character, attribute: 'vitality', change: -1 },
  ])
}

/** 唱えた者。place は、1体を狙う呪文の当たる者を決める番号 */
interface Caster {
  readonly place: number
  readonly casterLevel: number
  /** AimedGroup と同じ */
  readonly casterAttribute: number | null
}

/** 敵に呪文をかける。敵の壁があれば、先に判定する（REQ-220）。召喚したモンスターの呪文（summonedTurns.ts）でも使う */
export function hurlAtFoes(
  game: Game,
  views: readonly FoeGroupView[],
  spell: SpellRow,
  caster: Caster,
  context: Context,
): Accepted {
  if (areFoesImmune(game)) return accept(game, [{ type: 'ScreenHeld', barrier: 'FoeImmunity' }])
  // 場は、壁では防げない
  if (spell.effect.type === 'Fizzle') return affectFoes(game, views, spell, caster, context)
  const force = { level: caster.casterLevel, wear: spellLevelOf(spell.id, context.tables) }
  const wall = testBarrier(game, 'foeScreen', force, context)
  if (wall.held) return wall
  const result = affectFoes(wall.game, views, spell, caster, context)
  return accept(result.game, [...wall.events, ...result.events])
}

/** 敵のグループごとに効果を及ぼす */
function affectFoes(
  game: Game,
  views: readonly FoeGroupView[],
  spell: SpellRow,
  { place, casterLevel, casterAttribute }: Caster,
  context: Context,
): Accepted {
  const events: GameEvent[] = []
  let current = game
  for (const view of views) {
    const { found, monsterParty } = view
    const foe: Foe = { monsterId: found.monsterId, identified: found.identified }
    const { effect } = spell
    if (effect.type === 'ArmorClass') {
      const { change } = effect
      current = changeLine(current, view, (entry) => ({ ...entry, acChange: (entry.acChange ?? 0) + change }))
      current = withEffect(current, spell.id)
      events.push({ type: 'FoesExposed', foe, change })
      continue
    }
    if (effect.type === 'Fizzle') {
      current = fizzleGroup(current, view, casterLevel)
      events.push({ type: 'FoesFizzled', foe })
      continue
    }
    const isBoss = isBossKind(current, monsterParty, found.monsterId)
    const isStripped = view.entry.stripped === true
    const dodgePercent = bossTraits(current, monsterParty, found.monsterId, context.tables)?.dodgePercent ?? 0
    const aimed = {
      ...{ monsterParty, group: found, isBoss, dodgePercent, isStripped, casterLevel, casterAttribute, foe },
    }
    const result = affectGroup(aimed, effect, spell.target === 'Foe' ? place : null, context)
    current = withGroup(current, view, result.group)
    if (result.killed > 0) current = creditKill(current, monsterParty, result.xp)
    events.push(...result.events)
  }
  return accept(current, events)
}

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
  index: number,
  context: Context,
): FoeSpellOrder | null {
  const { dice, tables } = context
  const aim = (spell: string, school: School): FoeSpellOrder | null => {
    const order = { type: 'Cast', spell, school } as const
    if (rowOf(tables.spells.spells, spell).target !== 'Foe') return order
    const seen = membersInOrder(game).filter((member) => !isDead(member) && !isHidden(game, member.id))
    if (seen.length === 0) return null
    return { ...order, aimed: dice.pick({ kind: 'FoeSpellTarget', monsterParty }, seen).id }
  }
  const chosen = pickMonsterSpell(
    rowOf(tables.monsters.monsters, found.monsterId),
    lowered(entry.tired, found.members[index]?.sapped?.levels ?? 0),
    monsterParty,
    (spell) => needsBarrier(game, spell, tables),
    context,
  )
  return chosen && aim(chosen.spell, chosen.school)
}

/** HAKANIDO で下がったレベルも合わせる（REQ-228） */
const lowered = (tired: LinedGroup['tired'], levels: number): LinedGroup['tired'] =>
  levels === 0 ? tired : { Mage: (tired?.Mage ?? 0) + levels, Priest: (tired?.Priest ?? 0) + levels }

/** その呪文の壁か場が、まだないか（REQ-223） */
function needsBarrier(game: Game, spell: string, tables: Tables): boolean {
  const { foeScreen, partyFizzle } = combatOf(game).barriers
  return (spellOf(spell, tables)?.effect.type === 'Screen' ? foeScreen : partyFizzle) === 0
}

/** モンスターが唱える呪文を選ぶ。唱えないなら null。tired は、下がったレベル。wantsBarrier は、その壁か場の呪文を唱えてよいか */
export function pickMonsterSpell(
  { mageSpells, priestSpells }: Tables['monsters']['monsters'][number],
  tired: LinedGroup['tired'],
  monsterParty: number,
  wantsBarrier: (spell: string) => boolean,
  { dice, tables }: Context,
): { readonly spell: string; readonly school: School } | null {
  const { foeSpells } = tables.combat
  const casts = (level: number): boolean =>
    level > 0 && dice.chance({ kind: 'FoeCasts', monsterParty }, foeSpells.percent / 100)
  const choose = (rows: readonly (typeof foeSpells.mage)[number][], level: number): string => {
    const row = rows[level - 1]
    if (!row) throw new Error(`T-12 に、レベル ${level} の呪文がない`)
    const { barrier } = row
    const raises = { kind: 'FoeSpellBarrier', monsterParty } as const
    if (barrier && wantsBarrier(barrier) && dice.chance(raises, foeSpells.barrierPercent / 100))
      return barrier
    if (row.favored === row.other) return row.favored
    const favors = dice.chance({ kind: 'FoeSpellFavored', monsterParty }, foeSpells.favoredPercent / 100)
    return favors ? row.favored : row.other
  }
  let mage = mageSpells - (tired?.Mage ?? 0)
  if (casts(mage)) {
    const lower = { kind: 'FoeSpellLower', monsterParty } as const
    while (mage > 1 && dice.chance(lower, foeSpells.mageLowerPercent / 100)) mage--
    return { spell: choose(foeSpells.mage, mage), school: 'Mage' }
  }
  const priest = priestSpells - (tired?.Priest ?? 0)
  return casts(priest) ? { spell: choose(foeSpells.priest, priest), school: 'Priest' } : null
}

/** 唱えたことで、使えるレベルが下がるかを判定する。下がらなければ undefined */
export function tireOf(
  tired: LinedGroup['tired'],
  school: School,
  members: FoeGroupView['found']['members'],
  monsterParty: number,
  { dice, tables }: Context,
): NonNullable<LinedGroup['tired']> | undefined {
  const alive = members.filter(({ hp }) => hp > 0).length
  if (!dice.chance({ kind: 'FoeTires', monsterParty }, 1 / (alive + tables.combat.foeSpells.restDie)))
    return undefined
  const before = tired ?? { Mage: 0, Priest: 0 }
  return { ...before, [school]: before[school] + 1 }
}

/** 唱える。行動できることは、呼ぶ側が確かめておく */
export function castByFoe(
  game: Game,
  caster: Target,
  index: number,
  { spell, school, aimed }: FoeSpellOrder,
  context: Context,
): Accepted {
  const { tables } = context
  const view = groupAt(game, caster)
  const row = rowOf(tables.spells.spells, spell)
  if (!view) return accept(game)
  const { monsterParty, found } = view
  const foe: Foe = { monsterId: found.monsterId, identified: found.identified }
  const target = aimed === undefined ? undefined : memberOf(game, aimed)
  // 同じラウンドに、先の者が張った（REQ-223）
  const isBarrier = row.effect.type === 'Screen' || row.effect.type === 'Fizzle'
  if (isBarrier && !needsBarrier(game, spell, tables)) return accept(game)
  // 選んだ後に、HAKANIDO で魔力を奪われた（REQ-228）
  const { mageSpells, priestSpells } = rowOf(tables.monsters.monsters, found.monsterId)
  const sapped = found.members[index]?.sapped?.levels ?? 0
  const power = (school === 'Mage' ? mageSpells : priestSpells) - sapped
  if (sapped > 0 && spellLevelOf(spell, tables) > power) return accept(game, [{ type: 'FoeOutOfPower', foe }])
  // 狙った者が、先に死亡したか、隠れた。打撃と同じ（REQ-91, 202）
  if (target && (isDead(target) || combatOf(game).risen.includes(target.id))) return accept(game)
  if (target && isHidden(game, target.id))
    return accept(game, [{ type: 'TargetLost', foe, character: target.id }])
  const targets = target ? [target] : membersInOrder(game).filter((member) => !isDead(member))
  const tired = tireOf(view.entry.tired, school, found.members, monsterParty, context)
  const after = tired ? changeLine(game, caster, (entry) => ({ ...entry, tired })) : game
  const told: GameEvent = { type: 'FoeSpellCast', foe, spell }
  if (found.members[index]?.silenced) return accept(after, [told, { type: 'SpellInaudible' }])
  const level = rowOf(tables.monsters.monsters, found.monsterId).hp.count
  const force = { level, wear: spellLevelOf(spell, tables) }
  const field = testFizzle(after, view, force, context)
  if (field.held) return accept(field.game, [told, ...field.events])
  const result = hurlAtMembers(field.game, targets, row, force, context)
  return accept(result.game, [told, ...field.events, ...result.events])
}

/** 味方に呪文をかける。壁と場の呪文のほかは、パーティの壁を先に判定する（REQ-220） */
function hurlAtMembers(
  game: Game,
  targets: readonly Member[],
  spell: SpellRow,
  force: Force,
  context: Context,
): Accepted {
  if (spell.effect.type === 'Screen') return raise(game, 'foeScreen', force.level)
  if (spell.effect.type === 'Fizzle') return raise(game, 'partyFizzle', force.level)
  const wall = testBarrier(game, 'partyScreen', force, context)
  if (wall.held) return wall
  const result = affectMembers(wall.game, targets, spell, context)
  return accept(result.game, [...wall.events, ...result.events])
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
} as const satisfies Record<Exclude<SpellStatus, 'Stunned' | 'Distracted'>, GameEvent['type']>
/** 呪文への耐性（REQ-146）と、レベルなどによる確率の、どちらかで防げば受けない */
function inflictMembers(
  game: Game,
  targets: readonly Member[],
  { status, memberResist }: Effect<'Inflict'>,
  context: Context,
): Accepted {
  const { dice, tables } = context
  if (!memberResist || status === 'Stunned' || status === 'Distracted') throw new Error('敵が唱えない呪文')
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
      /** 恩恵を選ぶ呪文でだけ要る */
      readonly boon?: Boon
      /** 行き先を選ぶ呪文（MALOR）でだけ要る */
      readonly destination?: WarpTarget
    }
  /** 自分たちにかけた効果を消す */
  | { readonly type: 'CancelEffect'; readonly spell: string }

/** キャンプで唱える、効果を消す（REQ-49）。turn は進まない。呼ぶ側が、キャンプの入力待ちであることを確かめておく */
export function executeCampSpell(
  game: Game,
  command: CampSpellCommand,
  context: Context,
): Released | Rejected {
  const { tables } = context
  if (command.type === 'CancelEffect') {
    const activeEffects = game.party.activeEffects.filter(({ spell }) => spell !== command.spell)
    if (activeEffects.length === game.party.activeEffects.length) return reject('NothingToRemove')
    return accept({ ...game, party: { ...game.party, activeEffects } })
  }
  const { character, spell, ally, boon, destination } = command
  const member = memberOf(game, character)
  if (!member) return reject('NotInParty')
  if (member.status !== 'Ok') return reject('NotOk')
  const problem = castProblem(member, spell, 'Camp', context)
  if (problem) return reject(problem)
  const row = rowOf(tables.spells.spells, spell)
  const unfit = aimProblem(game, row, command)
  if (unfit) return reject(unfit)
  if (row.effect.type === 'Boon') {
    const chosen = ally === undefined ? undefined : memberOf(game, ally)
    const useless = chosen ? boonProblem(chosen, boon, row.effect, tables) : 'NotInParty'
    if (useless) return reject(useless)
  }
  const spent = spendPoint(game, member, spell, tables)
  const told: GameEvent = { type: 'SpellCast', character, spell }
  if (row.effect.type === 'Relocate')
    return { type: 'Relocating', paid: accept(spent, [told]), to: campDestination(row.effect, destination) }
  // 唱えた者自身にかけることもあるので、MP を減らした後の値を使う
  const blessed = ally === undefined ? undefined : memberOf(spent, ally)
  const result =
    row.effect.type === 'Boon' && blessed && boon
      ? bestow(spent, blessed, boon, row.effect, context)
      : aidMembers(spent, row, { chosen: ally, casterLevel: member.level }, context)
  return accept(result.game, [told, ...result.events])
}

// --- 沈黙と妨害が解ける -----------------------------------------------------------

type FoeMember = FoeGroupView['found']['members'][number]
/** 1体の沈黙と魅了と KANTIOS が、それぞれ確率で解ける。isHushed なら、願いによる沈黙なので解けない（REQ-236）。before は、ラウンドの初めの状態 */
function recoverFoe(
  member: FoeMember,
  isHushed: boolean,
  before: FoeMember | undefined,
  monsterParty: number,
  { dice, rules: { wakePercent } }: Context,
): FoeMember {
  if (!before || member.hp === 0) return member
  const ends = (kind: 'VoiceReturnsToFoe' | 'CharmEnds' | 'DistractionEnds', percent: number) =>
    dice.chance({ kind, monsterParty }, percent / 100)
  let freed = member
  if (!isHushed && member.silenced && before.silenced && ends('VoiceReturnsToFoe', wakePercent.voice))
    freed = { ...freed, silenced: false }
  if (member.status === 'Charmed' && before.status === 'Charmed' && ends('CharmEnds', wakePercent.charmed))
    freed = { ...freed, status: 'Ok' }
  // かけ直したラウンドには、残りが変わっているので、判定しない
  const isOld = member.distracted !== undefined && member.distracted === before.distracted
  return isOld && ends('DistractionEnds', wakePercent.distracted) ? refocus(freed) : freed
}

/** ラウンドの終わりに、ラウンドの初め（before）から続いていた沈黙と、敵の魅了と KANTIOS が、確率で解ける（REQ-207, 225, 226） */
export function endAfflictions(game: Game, before: Game, context: Context): Accepted {
  const { dice, rules } = context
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
  const events: GameEvent[] = voiced.map(({ id }) => ({ type: 'VoiceReturned', character: id }))
  const isHushed = (monsterParty: number, group: number) =>
    combatOf(game).line.some((e) => e.monsterParty === monsterParty && e.group === group && e.hushed)
  const recovered = changeParties(game, (party) => {
    const old = earlier.get(party.id)
    if (!old) return party
    const groups = party.groups.map((group, i) => {
      const members = group.members.map((member, j) =>
        recoverFoe(member, isHushed(party.id, i), old.groups[i]?.members[j], party.id, context),
      )
      const foe: Foe = { monsterId: group.monsterId, identified: group.identified }
      const tell = (from: 'Charmed' | 'Distracted', has: (member: FoeMember) => boolean) => {
        const count = group.members.filter(has).length - members.filter(has).length
        if (count > 0) events.push({ type: 'FoesFreed', foe, from, count })
      }
      tell('Charmed', ({ status }) => status === 'Charmed')
      tell('Distracted', ({ distracted }) => distracted !== undefined)
      return { ...group, members }
    })
    return { ...party, groups }
  })
  return accept(
    withCharacters(recovered, ...voiced.map((member) => ({ ...member, silenced: false }))),
    events,
  )
}

/** 続く効果が、もうすぐ切れるか（REQ-94）。冒険の間続くものは、切れない */
export const isFading = (
  { remainingTurns }: { readonly remainingTurns: number | null },
  { duration }: Context['rules'],
): boolean => remainingTurns !== null && remainingTurns <= duration.fadingTurns
