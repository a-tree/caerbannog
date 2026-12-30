import { isStuck } from '../domain/equipment.ts'
import type { Game } from '../domain/game.ts'
import { attributeChangeAt } from '../domain/level.ts'
import { ageRangeAfterClassChange, ATTRIBUTES } from '../domain/roster.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import { ATTRIBUTE_NAMES } from './labels.ts'

type Member = Game['roster'][number]

/** 転職の前に示す、失うものと残るもの（REQ-23） */
export function classChangeLines(c: Member, tables: Tables): string[] {
  const initial = rowOf(tables.races.races, c.race).attributes
  const attributes = ATTRIBUTES.map((key) => `${ATTRIBUTE_NAMES[key]} ${c.attributes[key]} → ${initial[key]}`)
  const [youngest, oldest] = ageRangeAfterClassChange(c.age, tables)
  const yearsOf = (weeks: number) => Math.floor(weeks / tables.races.aging.weeksPerYear)
  const worn = c.inventory.filter(({ equipped }) => equipped)
  return [
    `レベルは ${c.level} → 1、経験値は ${c.xp} → 0 に戻る`,
    `能力値は種族の初期値に戻る: ${attributes.join('、')}`,
    `年を取る: ${yearsOf(c.age)} 歳 → ${yearsOf(youngest)}〜${yearsOf(oldest)} 歳`,
    ...declineLines(c.age, oldest, tables),
    'MP は 0 になる（宿屋に泊まると、新しい上限まで回復する）',
    ...(worn.some((entry) => !isStuck(entry)) ? ['装備は外れて、持ち物に残る'] : []),
    ...(worn.some(isStuck) ? ['呪われた品は外せず、装備したまま'] : []),
    'HP の上限と、覚えた呪文は残る',
  ]
}

/** 転職で次の年代に入りうるなら、能力値の変わり方がどう悪くなるか（T-04） */
function declineLines(age: number, oldest: number, tables: Tables): string[] {
  const now = attributeChangeAt(age, tables)
  const then = attributeChangeAt(oldest, tables)
  if (now.fromYears === then.fromYears) return []
  const from = `${then.fromYears} 歳からは、レベルが上がるときに能力値が`
  if (now.loss === 0) return [`${from}下がることがある`]
  return [`${from}さらに下がりやすく${then.gain < now.gain ? '、上がりにくく' : ''}なる`]
}
