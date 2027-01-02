/** docs/books/ の本に載せる表を、データ表から作る。数値を本に手で写すと、調整したときにずれるため */
import { xpToReach } from '../src/domain/level.ts'
import { ATTRIBUTES } from '../src/domain/roster.ts'
import { rowOf, type Tables } from '../src/domain/tables.ts'
import type { Rules } from '../src/generated/rules.ts'
import type { ResistanceCategory } from '../src/generated/t03-class-abilities.ts'
import { ALIGNMENTS, ATTRIBUTE_NAMES } from '../src/ui/labels.ts'

export interface BookData {
  readonly rules: Rules
  readonly tables: Pick<
    Tables,
    'races' | 'classRequirements' | 'classAbilities' | 'experience' | 'spellLearning'
  >
}
type Table = (data: BookData) => string
type Cell = string | number

/** 経験値の表に載せる、最も高いレベル。この次からは、1レベルごとの値が同じ */
const LAST_LEVEL = 13

/** 使われていない「杖」の区分は載せない（docs/design/data-tables.md） */
const DANGERS: readonly (readonly [ResistanceCategory, string])[] = [
  ['Poison', '毒・麻痺・首切り'],
  ['Petrify', '石化'],
  ['Breath', 'ブレス・ガス'],
  ['Silence', '呪文使いを狙う罠'],
]

const SCHOOLS = { Mage: '魔法使い', Priest: '僧侶' } as const

/** 最初の列は左に、ほかは中央に揃える */
function markdown(header: readonly string[], rows: readonly (readonly Cell[])[]): string {
  const line = (cells: readonly Cell[]) => `| ${cells.join(' | ')} |`
  return [line(header), line(header.map((_, i) => (i === 0 ? '---' : ':-:'))), ...rows.map(line)].join('\n')
}

const stars = (count: number): string => (count === 0 ? '—' : '★'.repeat(count))
const comma = (value: number): string => value.toLocaleString('en-US')

/** かわしやすさ。修正の大きさを、3段階にする */
const guard = (bonus: number | undefined): string =>
  bonus === undefined || bonus <= 0 ? '—' : bonus >= 3 ? '◎' : '○'

const races: Table = ({ tables: { races, classAbilities } }) =>
  markdown(
    ['種族', ...ATTRIBUTES.map((key) => ATTRIBUTE_NAMES[key]), 'かわすのが得意なもの'],
    races.races.map(({ id, name, attributes }) => {
      const good = DANGERS.filter(([category]) =>
        rowOf(classAbilities.resistance.categories, category).races.some((race) => race.id === id),
      )
      return [
        name,
        ...ATTRIBUTES.map((key) => attributes[key]),
        good.map(([, label]) => label).join('、') || '—',
      ]
    }),
  )

const generations: Table = ({ tables: { races } }) => {
  const yearsOf = (weeks: number) => Math.floor(weeks / races.aging.weeksPerYear)
  return markdown(
    ['年代', '始めるときの年齢', '加わるボーナス点'],
    races.generations.map(({ name, bonus, startWeeks: { count, sides, bonus: base } }) => [
      name,
      `${yearsOf(count + base)}〜${yearsOf(count * sides + base)}歳`,
      bonus === 0 ? '—' : `+${bonus}`,
    ]),
  )
}

const requirements: Table = ({ tables: { classRequirements } }) =>
  markdown(
    ['職業', ...ATTRIBUTES.map((key) => ATTRIBUTE_NAMES[key]), '属性'],
    classRequirements.classes.map(({ name, minimum, alignments }) => [
      name,
      ...ATTRIBUTES.map((key) => minimum[key] || '—'),
      alignments.map((one) => ALIGNMENTS[one]).join('・'),
    ]),
  )

/** 種族の初めの能力値から、職業の条件に届くまでのボーナス点 */
const neededPoints: Table = ({ tables: { races, classRequirements } }) =>
  markdown(
    ['職業', ...races.races.map(({ name }) => name)],
    classRequirements.classes.map(({ name, minimum }) => [
      name,
      ...races.races.map(({ attributes }) =>
        ATTRIBUTES.reduce((sum, key) => sum + Math.max(0, minimum[key] - attributes[key]), 0),
      ),
    ]),
  )

const fighting: Table = ({ tables: { classRequirements, classAbilities } }) => {
  const quickest = Math.min(...classAbilities.classes.map(({ hitLevelDivisor }) => hitLevelDivisor))
  return markdown(
    ['職業', '初めの HP', '1レベルごとの HP', '攻撃の回数', '武器の扱い', '弓と石弓', '投げる'],
    classRequirements.classes.map(({ id, name }) => {
      const job = rowOf(classAbilities.classes, id)
      const { attacksBase: base, attacksLevelDivisor: every, bowHit, throwDamagePercent: thrown } = job
      return [
        name,
        job.initialHp,
        `1〜${job.hpDie}`,
        every === null ? `${base}回` : `${base}回から、レベル${every}ごとに +1`,
        job.hitLevelDivisor === quickest ? '◎' : '△',
        bowHit > 0 ? '◎' : bowHit < 0 ? '△' : '○',
        thrown > 100 ? '◎◎' : thrown === 100 ? '◎' : thrown > 50 ? '○' : '△',
      ]
    }),
  )
}

const classGuards: Table = ({ tables: { classRequirements, classAbilities } }) => {
  const { resistance, spellResistance } = classAbilities
  const bases = [...new Set(spellResistance.classes.map(({ basePercent }) => basePercent))].sort(
    (a, b) => a - b,
  )
  return markdown(
    ['職業', ...DANGERS.map(([, label]) => label), '敵の呪文'],
    classRequirements.classes.map(({ id, name }) => [
      name,
      ...DANGERS.map(([category]) =>
        guard(rowOf(resistance.categories, category).classes.find((row) => row.id === id)?.bonus),
      ),
      stars(bases.indexOf(rowOf(spellResistance.classes, id).basePercent) + 1),
    ]),
  )
}

/** それぞれの呪文レベルを、初めて覚えるレベル */
const spellGrowth: Table = ({ tables: { classRequirements, spellLearning } }) => {
  const levels = [...new Set(spellLearning.spells.map(({ level }) => level))].sort((a, b) => a - b)
  return markdown(
    ['職業', '呪文', ...levels.map((level) => `LV${level}`)],
    spellLearning.growth.map(({ class: id, school, levelOffset, levelStep }) => [
      rowOf(classRequirements.classes, id).name,
      SCHOOLS[school],
      ...levels.map((level) => levelOffset + (level - 1) * levelStep + 1),
    ]),
  )
}

const experience: Table = ({ rules, tables }) => {
  const { classes } = tables.classRequirements
  const reach = (level: number) =>
    classes.map(({ id }) => xpToReach({ class: id, level }, { rules, tables: tables as Tables }))
  const last = reach(LAST_LEVEL)
  return markdown(
    ['レベル', ...classes.map(({ name }) => name)],
    [
      ...Array.from({ length: LAST_LEVEL - 1 }, (_, i) => [i + 2, ...reach(i + 2).map(comma)]),
      ['その後、1つごとに', ...reach(LAST_LEVEL + 1).map((total, i) => `+${comma(total - (last[i] ?? 0))}`)],
    ],
  )
}

const aging: Table = ({ tables }) => {
  const { ages } = tables.experience.attributeChange
  return markdown(
    ['年齢', '上がりやすさ', '下がりやすさ'],
    ages.map(({ fromYears, gain, loss }, i) => [
      i === 0
        ? `${ages[1]?.fromYears ?? 0}歳になるまで`
        : `${fromYears}代${i === ages.length - 1 ? '以上' : ''}`,
      stars(Math.round(gain / 16)),
      stars(Math.ceil(loss / 5)),
    ]),
  )
}

export const BOOK_TABLES: Readonly<Record<string, Table>> = {
  races,
  generations,
  requirements,
  'needed-points': neededPoints,
  fighting,
  'class-guards': classGuards,
  'spell-growth': spellGrowth,
  experience,
  aging,
}

const OPEN = '<!-- table: '
const CLOSE = '<!-- /table -->'
const BLOCK = /<!-- table: (\S+) -->\n[\s\S]*?<!-- \/table -->/g

/** 本の文章の、`<!-- table: 名前 -->` から `<!-- /table -->` までを、今のデータで作った表に替える */
export function fillTables(text: string, data: BookData): string {
  const count = (mark: string) => text.split(mark).length - 1
  const blocks = text.match(BLOCK)?.length ?? 0
  if (count(OPEN) !== blocks || count(CLOSE) !== blocks)
    throw new Error('表の始まりと終わりの印が揃っていません')
  return text.replace(BLOCK, (_block: string, name: string) => {
    const table = BOOK_TABLES[name]
    if (!table) throw new Error(`${name}: そのような表はありません`)
    return `${OPEN}${name} -->\n\n${table(data)}\n\n${CLOSE}`
  })
}
