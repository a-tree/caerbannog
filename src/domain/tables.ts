import type { Races } from '../generated/t01-races.ts'
import type { ClassRequirements } from '../generated/t02-class-requirements.ts'
import type { ClassAbilities } from '../generated/t03-class-abilities.ts'
import type { Experience } from '../generated/t04-experience.ts'
import type { Items } from '../generated/t05-items.ts'
import type { SpellLearning } from '../generated/t07-spell-learning.ts'
import type { Traps } from '../generated/t10-traps.ts'
import type { TownServices } from '../generated/t11-town-services.ts'
import type { Treasures } from '../generated/t13-treasures.ts'
import type { ScenarioParts } from '../generated/t14-scenario-parts.ts'
import type { Exploration } from '../generated/t15-exploration.ts'
import type { DeepReadonly } from './game.ts'

/** 規則が使うデータ表（docs/design/data-tables.md）。使う表を作るたびに足す */
export type Tables = DeepReadonly<{
  races: Races
  classRequirements: ClassRequirements
  classAbilities: ClassAbilities
  experience: Experience
  items: Items
  spellLearning: SpellLearning
  traps: Traps
  townServices: TownServices
  treasures: Treasures
  scenarioParts: ScenarioParts
  exploration: Exploration
}>

/** 表から ID の行を取り出す。スキーマで全ての ID があると確かめてあるので、なければプログラムの誤り */
export function rowOf<Id extends string, Row extends { readonly id: Id }>(rows: readonly Row[], id: Id): Row {
  const row = rows.find((candidate) => candidate.id === id)
  if (!row) throw new Error(`表に ${id} がない`)
  return row
}
