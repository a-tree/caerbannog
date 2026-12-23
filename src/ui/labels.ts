import type { Game } from '../domain/game.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import type { Alignment, Attributes, LifeStatus } from '../generated/save-data.ts'

export const ALIGNMENTS: Record<Alignment, string> = { Good: '善', Neutral: '中立', Evil: '悪' }
export const ATTRIBUTE_NAMES: Record<keyof Attributes, string> = {
  strength: '力',
  iq: '知恵',
  piety: '信仰心',
  vitality: '生命力',
  agility: '素早さ',
  luck: '運',
}
const STATUSES: Record<LifeStatus, string> = {
  Ok: 'OK',
  Asleep: '眠り',
  Paralyzed: '麻痺',
  Petrified: '石化',
  Dead: '死亡',
  Ashes: '灰',
  Lost: '消失',
}

/** 名簿の1行 */
export function summaryOf(c: Game['roster'][number], tables: Tables): string {
  const race = rowOf(tables.races.races, c.race).name
  const className = rowOf(tables.classRequirements.classes, c.class).name
  return `${c.name}  ${race} ${ALIGNMENTS[c.alignment]} ${className}  Lv${c.level}  HP ${c.hp}/${c.maxHp}  ${STATUSES[c.status]}`
}

/** 一覧の n 番目の項目のキー。名簿の上限 20 人まで足りる */
export const listKey = (index: number): string => 'abcdefghijklmnopqrstuvwxyz'[index] ?? ''
