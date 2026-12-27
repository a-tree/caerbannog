import { combatOf, type Target } from './engagement.ts'
import type { Barriers, Game, LinedGroup } from './game.ts'
import { accept, type Accepted, type BarrierName, type Context } from './result.ts'
import { rowOf, type Tables } from './tables.ts'

// 魔法の壁（CORTU）と、呪文を妨げる場（BACORTU）。REQ-219〜224。式は docs/design/combat.md

/** 強さ strength が、レベル level の相手に勝つ確率（0〜1）。base は、同じレベルのときの % */
function contest(strength: number, level: number, base: number, { hindrance }: Context['rules']): number {
  const { percentPerLevel, minPercent, maxPercent } = hindrance
  return Math.min(maxPercent, Math.max(minPercent, base + percentPerLevel * (strength - level))) / 100
}
/** レベル casterLevel の者の KATU が、レベル level の相手に効く確率（REQ-226, 227） */
export const charmChance = (casterLevel: number, level: number, rules: Context['rules']): number =>
  contest(casterLevel, level, rules.hindrance.charmBasePercent, rules)

export const spellLevelOf = (spell: string, { spellLearning }: Tables): number =>
  rowOf(spellLearning.spells, spell).level

/** 壁が、レベル level の者のブレスで弱まる量。同じ強さの呪文のレベルを、レベルから決める */
export function breathWearOf(level: number, { rules }: Pick<Context, 'rules'>): number {
  const spellLevel = Math.min(7, Math.max(1, Math.ceil(level / 2)))
  return spellLevel * rules.hindrance.breathWear
}

/** 呪文かブレスを、受けた結果。held なら、完全に防いだか、失敗させた */
export interface Withstood extends Accepted {
  readonly held: boolean
}
/** 呪文かブレスの強さ。level は、唱えたか吐いた者のレベル。wear は、壁か場が弱まる量 */
export interface Force {
  readonly level: number
  readonly wear: number
}

/** 強さを判定して、弱める。keep は、残りの強さを Game に戻す */
function withstand(
  game: Game,
  barrier: BarrierName,
  strength: number,
  { level, wear }: Force,
  keep: (left: number) => Game,
  { dice, rules }: Context,
): Withstood {
  if (strength === 0) return { ...accept(game), held: false }
  const held = dice.chance(
    { kind: 'BarrierHolds' },
    contest(strength, level, rules.hindrance.basePercent, rules),
  )
  const left = Math.max(0, strength - wear)
  const told = barrier === 'PartyFizzle' || barrier === 'FoeFizzle' ? 'SpellFizzled' : 'ScreenHeld'
  return {
    ...accept(keep(left), [
      ...(held ? [{ type: told, barrier } as const] : []),
      ...(left === 0 ? [{ type: 'BarrierGone' as const, barrier }] : []),
    ]),
    held,
  }
}

const NAMES = {
  partyScreen: 'PartyScreen',
  partyFizzle: 'PartyFizzle',
  foeScreen: 'FoeScreen',
} as const satisfies Record<keyof Barriers, BarrierName>

const withBarrier = (game: Game, key: keyof Barriers, strength: number): Game => {
  const combat = combatOf(game)
  return { ...game, combat: { ...combat, barriers: { ...combat.barriers, [key]: strength } } }
}

/** 壁を張るか、パーティに場をかける。重ねると足し合わせる */
export const raise = (game: Game, key: keyof Barriers, level: number): Accepted =>
  accept(withBarrier(game, key, combatOf(game).barriers[key] + level), [
    { type: 'BarrierRaised', barrier: NAMES[key] },
  ])

/** 壁か、パーティにかかった場を、呪文かブレスが受ける */
export const testBarrier = (game: Game, key: keyof Barriers, force: Force, context: Context): Withstood =>
  withstand(
    game,
    NAMES[key],
    combatOf(game).barriers[key],
    force,
    (left) => withBarrier(game, key, left),
    context,
  )

/** 1つのグループの、並びの中の持ち物を変える */
export function changeLine(
  game: Game,
  { monsterParty, group }: Target,
  change: (entry: LinedGroup) => LinedGroup,
): Game {
  const combat = combatOf(game)
  const line = combat.line.map((entry) =>
    entry.monsterParty === monsterParty && entry.group === group ? change(entry) : entry,
  )
  return { ...game, combat: { ...combat, line } }
}

/** 敵のグループに場をかける */
export const fizzleGroup = (game: Game, target: Target, level: number): Game =>
  changeLine(game, target, (entry) => ({ ...entry, fizzle: (entry.fizzle ?? 0) + level }))

/** 敵のグループの場の中で、唱える */
export const testFizzle = (
  game: Game,
  { entry }: { readonly entry: LinedGroup },
  force: Force,
  context: Context,
): Withstood =>
  withstand(
    game,
    'FoeFizzle',
    entry.fizzle ?? 0,
    force,
    (left) =>
      changeLine(game, entry, ({ fizzle: _, ...rest }) => (left > 0 ? { ...rest, fizzle: left } : rest)),
    context,
  )

/** 敵の全体に、呪文が一切効かないか（REQ-247） */
export const areFoesImmune = (game: Game): boolean => combatOf(game).immuneUntil !== null
/** 今のラウンドから、次のラウンドの終わりまで、敵の全体に呪文を効かなくする。呪文無効化をなくす願いが叶っていれば、効果がない */
export function immunizeFoes(game: Game): Accepted {
  const combat = combatOf(game)
  if (combat.decrees.includes('stripped')) return accept(game, [{ type: 'SpellFailed' }])
  return accept({ ...game, combat: { ...combat, immuneUntil: combat.round + 1 } }, [
    { type: 'BarrierRaised', barrier: 'FoeImmunity' },
  ])
}
/** 呪文無効化があれば、消す */
export function endImmunity(game: Game): Accepted {
  if (!areFoesImmune(game)) return accept(game)
  return accept({ ...game, combat: { ...combatOf(game), immuneUntil: null } }, [
    { type: 'BarrierGone', barrier: 'FoeImmunity' },
  ])
}
/** ラウンドの終わりに、期限を過ぎた呪文無効化を消す */
export function expireImmunity(game: Game): Accepted {
  const { immuneUntil, round } = combatOf(game)
  return immuneUntil !== null && round > immuneUntil ? endImmunity(game) : accept(game)
}

/** 敵の壁と呪文無効化と、パーティにかかった場を消す（PALIOS） */
export function dissolve(game: Game): Accepted {
  const { foeScreen, partyFizzle } = combatOf(game).barriers
  const exposed = endImmunity(game)
  const gone = [
    ...(foeScreen > 0 ? ['FoeScreen' as const] : []),
    ...(partyFizzle > 0 ? ['PartyFizzle' as const] : []),
  ]
  if (gone.length === 0 && exposed.events.length === 0) return accept(game, [{ type: 'SpellFailed' }])
  return accept(withBarrier(withBarrier(exposed.game, 'foeScreen', 0), 'partyFizzle', 0), [
    ...exposed.events,
    ...gone.map((barrier) => ({ type: 'BarrierGone' as const, barrier })),
  ])
}
