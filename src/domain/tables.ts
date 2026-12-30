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
import { itemAt } from './arrays.ts'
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

/** ボスと、宝箱に化けるモンスターの ID。編成と召喚には使わない（REQ-246） */
export const reservedIds = ({ scenarioParts, treasures }: Tables): ReadonlySet<string> =>
  new Set([
    ...scenarioParts.goals.flatMap(({ boss }) => boss?.monster ?? []),
    ...treasures.chests.flatMap(({ mimic }) => mimic ?? []),
  ])

/** 浅い順に並んだ行から、その階の行を選ぶ。最上階は最初の行、最下階は最後の行とし、間を均等に割り当てる。deeper は、さらに深い行へずらす数 */
export function rowForDepth<Row>(rows: readonly Row[], depth: number, floorCount: number, deeper = 0): Row {
  const progress = floorCount > 1 ? (depth - 1) / (floorCount - 1) : 0
  const last = rows.length - 1
  return itemAt(rows, Math.min(last, Math.round(progress * last) + deeper))
}
