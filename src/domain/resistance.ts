import type { ResistanceCategory } from '../generated/t03-class-abilities.ts'
import type { Game } from './game.ts'
import { rowOf, type Tables } from './tables.ts'

type Member = Pick<Game['roster'][number], 'class' | 'race' | 'level' | 'attributes'>

/** 罠・毒・石化・ブレスなどを防ぐ確率（T-03 の resistance）。呪文への耐性（REQ-146）とは別 */
export function resistChance(
  { class: chosen, race, level, attributes }: Member,
  category: ResistanceCategory,
  { classAbilities }: Tables,
): number {
  const { die, base, levelDivisor, luckDivisor, minimum, categories } = classAbilities.resistance
  const { classes, races } = rowOf(categories, category)
  const classBonus = classes.find(({ id }) => id === chosen)?.bonus ?? 0
  const raceBonus = races.find(({ id }) => id === race)?.bonus ?? 0
  const grown = Math.floor(level / levelDivisor) + Math.floor(attributes.luck / luckDivisor)
  const value = Math.max(minimum, base - grown - classBonus - raceBonus)
  return Math.max(0, die - value) / die
}

/** 敵の呪文を防ぐ確率（REQ-146）。防ぐと、ダメージは半分、状態は受けない */
export function spellResistChance(
  { class: chosen, level }: Pick<Member, 'class' | 'level'>,
  { classAbilities: { spellResistance } }: Tables,
): number {
  const { classes, percentPerLevel, maxPercent } = spellResistance
  return Math.min(maxPercent, rowOf(classes, chosen).basePercent + percentPerLevel * level) / 100
}
