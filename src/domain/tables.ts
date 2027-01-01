import type { Races } from '../generated/t01-races.ts'
import type { ClassRequirements } from '../generated/t02-class-requirements.ts'
import type { ClassAbilities } from '../generated/t03-class-abilities.ts'
import type { Experience } from '../generated/t04-experience.ts'
import type { Items } from '../generated/t05-items.ts'
import type { SpellLearning } from '../generated/t07-spell-learning.ts'
import type { Spells } from '../generated/t08-spells.ts'
import type { Monsters } from '../generated/t09-monsters.ts'
import type { Traps } from '../generated/t10-traps.ts'
import type { TownServices } from '../generated/t11-town-services.ts'
import type { Combat } from '../generated/t12-combat.ts'
import type { Treasures } from '../generated/t13-treasures.ts'
import type { ScenarioParts } from '../generated/t14-scenario-parts.ts'
import type { Exploration } from '../generated/t15-exploration.ts'
import type { Priesthood } from '../generated/t16-priesthood.ts'
import type { DeepReadonly } from './game.ts'

/** 規則が使うデータ表（docs/design/data-tables.md）。使う表を作るたびに足す */
export type Tables = DeepReadonly<{
  races: Races
  classRequirements: ClassRequirements
  classAbilities: ClassAbilities
  experience: Experience
  items: Items
  spellLearning: SpellLearning
  spells: Spells
  monsters: Monsters
  traps: Traps
  townServices: TownServices
  combat: Combat
  treasures: Treasures
  scenarioParts: ScenarioParts
  exploration: Exploration
  priesthood: Priesthood
}>

/** 表から ID の行を取り出す。スキーマで全ての ID があると確かめてあるので、なければプログラムの誤り */
export function rowOf<Id extends string, Row extends { readonly id: Id }>(rows: readonly Row[], id: Id): Row {
  const row = rows.find((candidate) => candidate.id === id)
  if (!row) throw new Error(`表に ${id} がない`)
  return row
}

/** Legendary Black Beast of Arrrghhh 討伐の編成にだけ現れるモンスターの ID（REQ-305） */
export const beastTierIds = ({ monsters }: Pick<Tables, 'monsters'>): string[] =>
  monsters.beastTier.encounters.flatMap((row) => row.monsters)

/** ボスと、宝箱に化けるモンスターと、1つの依頼にだけ現れるモンスターの ID。ほかの編成と召喚には使わない（REQ-246） */
export const reservedIds = ({ scenarioParts, treasures, monsters }: Tables): ReadonlySet<string> =>
  new Set([
    ...scenarioParts.goals.flatMap(({ boss }) => boss?.monster ?? []),
    ...treasures.chests.flatMap(({ mimic }) => mimic ?? []),
    ...beastTierIds({ monsters }),
  ])

/** 倒す標的の組がいる目的か。ボスのいない討伐（REQ-304） */
export const hasTarget = ({
  kind,
  boss,
}: Pick<Tables['scenarioParts']['goals'][number], 'kind' | 'boss'>): boolean =>
  kind === 'Slaying' && boss === null
