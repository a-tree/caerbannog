import type { School } from '../generated/t07-spell-learning.ts'
import type { Boon } from '../domain/boons.ts'
import { isStuck, itemName, weaponOf } from '../domain/equipment.ts'
import type { Game } from '../domain/game.ts'
import { knownBy } from '../domain/magic.ts'
import type { Reason } from '../domain/turn.ts'
import { coatProblem } from '../domain/poison.ts'
import { isDead, membersInOrder } from '../domain/party.ts'
import { castProblem, revivalOf, spellsFor, type SpellPlace } from '../domain/spells.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import { conditionOf, listKey, partyItems } from './labels.ts'
import { STATUSES } from './tone.ts'
import type { MenuItem } from './menu.ts'
import { disabledBy } from './messages.ts'

// 呪文の選択肢。戦闘とキャンプと移動画面で使う（docs/design/ui.md）

type Member = Game['roster'][number]

/** 覚えていて、その場面で使える呪文を、系統とレベルごとにまとめたもの */
interface SpellPage {
  /** 系統とレベル */
  readonly id: string
  readonly school: School
  readonly level: number
  readonly spells: ReturnType<typeof spellsFor>
}
/** 呪文を選ぶ途中。page は、系統とレベル */
export type SpellStep =
  | { readonly at: 'Who' }
  | { readonly at: 'Level'; readonly caster: number }
  | { readonly at: 'Spell'; readonly caster: number; readonly page: string }

/** 移動画面では、奥の段階から開き直すことがある。前の位置を、別の者やレベルのメニューに持ち込まないように、名前を分ける */
export const menuName = (step: SpellStep): string =>
  [
    'spells',
    step.at,
    ...('caster' in step ? [step.caster] : []),
    ...('page' in step ? [step.page] : []),
  ].join('/')

/** 呪文の、系統とレベル */
export function pageOf(spell: string, { spellLearning }: Tables): string {
  const { school, level } = rowOf(spellLearning.spells, spell)
  return `${school}/${level}`
}
function spellBook(member: Member, place: SpellPlace, tables: Tables): readonly SpellPage[] {
  const pages = new Map<string, SpellPage>()
  for (const row of spellsFor(member, place, tables)) {
    const { school, level } = rowOf(tables.spellLearning.spells, row.id)
    const id = pageOf(row.id, tables)
    pages.set(id, { id, school, level, spells: [...(pages.get(id)?.spells ?? []), row] })
  }
  return [...pages.values()]
}
const SCHOOL_NAMES: Record<School, string> = { Mage: '魔術師', Priest: '僧侶' }
/** 僧侶の呪文のキー。カーソルのキー（h j k l）と「戻る」（q）を避ける */
const PRIEST_KEYS = ['a', 'b', 'c', 'd', 'e', 'f', 'g']

/** 「仲間を見る」と、キャンプで唱えるときの、系統の名前 */
export const SCHOOL_LABELS: Record<School, string> = { Mage: 'MAGE', Priest: 'PRIEST' }
/** 呪文の系統の選択肢。schools にない系統は選べない */
const schoolItems = (schools: ReadonlySet<School>, reason: string): MenuItem<School>[] => [
  { id: 'Mage', key: 'm', label: SCHOOL_LABELS.Mage, disabled: schools.has('Mage') ? undefined : reason },
  {
    id: 'Priest',
    key: 'p',
    label: SCHOOL_LABELS.Priest,
    disabled: schools.has('Priest') ? undefined : reason,
  },
]
/** キャンプで唱える呪文の系統 */
export const castSchoolItems = (member: Member, tables: Tables): MenuItem<School>[] =>
  schoolItems(
    new Set(spellBook(member, 'Camp', tables).map(({ school }) => school)),
    'ここで使える呪文を覚えていません',
  )
/** 読む呪文の系統 */
export const readSchoolItems = (member: Member, tables: Tables): MenuItem<School>[] => {
  const known = knownBy(member)
  const learned = tables.spellLearning.spells.filter(({ id }) => known.has(id))
  return schoolItems(new Set(learned.map(({ school }) => school)), 'この系統の呪文は覚えていません')
}

/** 読む呪文の一覧の、1つのレベル */
interface Chapter {
  readonly level: number
  /** 残りと上限の MP */
  readonly points: string
  readonly spells: readonly { readonly name: string; readonly summary: string }[]
}
/** 覚えた呪文と説明を、レベルごとに並べる。覚えた呪文のないレベルは省く */
export function chaptersOf(member: Member, school: School, tables: Tables): Chapter[] {
  const known = knownBy(member)
  return member.mp[school].flatMap((left, index) => {
    const level = index + 1
    const spells = tables.spellLearning.spells
      .filter((row) => row.school === school && row.level === level && known.has(row.id))
      .map(({ id, name }) => ({ name, summary: rowOf(tables.spells.spells, id).summary }))
    return spells.length === 0
      ? []
      : [{ level, points: `${left}/${member.maxMp[school][index] ?? 0}`, spells }]
  })
}

const campPages = (member: Member, school: School, tables: Tables) =>
  spellBook(member, 'Camp', tables).filter((page) => page.school === school)
/** キャンプで唱える系統を選んだときに、初めに開くレベル。MP の残っている、最も低いレベル */
export function firstPage(member: Member, school: School, tables: Tables): string | undefined {
  const pages = campPages(member, school, tables)
  return (pages.find(({ level }) => (member.mp[school][level - 1] ?? 0) > 0) ?? pages[0])?.id
}
/** キャンプで唱える呪文の、今のレベルと、その前後。キャンプで使える呪文のないレベルは飛ばす */
export function pagesAround(member: Member, page: string, tables: Tables) {
  const now = spellBook(member, 'Camp', tables).find(({ id }) => id === page)
  if (!now) throw new Error(`${member.id} は、キャンプで使える ${page} の呪文を覚えていない`)
  const { school, level } = now
  const pages = campPages(member, school, tables)
  const at = pages.indexOf(pages.find(({ id }) => id === page) ?? now)
  const points = `${member.mp[school][level - 1] ?? 0}/${member.maxMp[school][level - 1] ?? 0}`
  return {
    title: `${SCHOOL_LABELS[school]} レベル${level}（残り ${points}）`,
    previous: pages[at - 1],
    next: pages[at + 1],
  }
}

/** 呪文のレベルの選択肢 */
export const spellLevelItems = (member: Member, place: SpellPlace, tables: Tables): MenuItem[] =>
  spellBook(member, place, tables).map(({ id, school, level }) => {
    const points = member.mp[school][level - 1] ?? 0
    return {
      id,
      key: (school === 'Mage' ? String(level) : PRIEST_KEYS[level - 1]) ?? '',
      label: `${SCHOOL_NAMES[school]}の呪文 レベル${level}（残り ${points}）`,
      disabled: points === 0 ? disabledBy('NoPoints') : undefined,
    }
  })

/** 選んだレベルの、呪文の選択肢 */
export const spellItems = (member: Member, place: SpellPlace, page: string, tables: Tables): MenuItem[] =>
  (spellBook(member, place, tables).find(({ id }) => id === page)?.spells ?? []).map(
    ({ id, summary }, i) => ({
      ...{ id, key: String(i + 1), label: `${rowOf(tables.spellLearning.spells, id).name}: ${summary}` },
      disabled: disabledBy(castProblem(member, id, place, { tables })),
    }),
  )

/** 呪文をかける仲間の選択肢。id はキャラクターの番号 */
export const patientItems = (game: Game): MenuItem[] =>
  membersInOrder(game).map((ally, i) => ({
    ...{ id: String(ally.id), key: String(i + 1) },
    label: `${ally.name} HP ${ally.hp}/${ally.maxHp} ${conditionOf(ally)}`,
    disabled: isDead(ally) ? disabledBy('AllyDead') : undefined,
  }))

/** 蘇生の呪文を唱える前の確認。見込みと、失敗したときにどうなるかを示す */
export function confirmRevival(patient: Member, spell: string, tables: Tables): string {
  const outlook = revivalOf(patient, spell, tables)
  if (!outlook) throw new Error(`${patient.id} は、${spell} で生き返らない`)
  const { percent, failure, endures } = outlook
  const { name } = rowOf(tables.spellLearning.spells, spell)
  const cost = endures
    ? `成功率は ${percent}%で、成功すると生命力が 1 下がります。失敗すると${STATUSES[failure]}になります。`
    : `生命力が低すぎて、必ず失敗します。${failure === 'Lost' ? '' : `${STATUSES[failure]}か`}${STATUSES.Lost}になります。`
  return `${patient.name}に ${name} を唱えます。${cost}よろしいですか？`
}

/** 呪いで外せない装備。item はアイテムの番号 */
export const stuckItems = (patient: Member, tables: Tables): { item: number; label: string }[] =>
  patient.inventory
    .filter(isStuck)
    .map(({ item }) => ({ item: item.id, label: `${itemName(item, tables)}を外す` }))

/** 呪いを解く巻物を使う仲間の選択肢。外せる装備のない者は選べない（REQ-263） */
export const wearerItems = (game: Game, tables: Tables): MenuItem[] =>
  patientItems(game).map((item) => {
    const wearer = game.roster.find(({ id }) => String(id) === item.id)
    const isFree = !wearer || stuckItems(wearer, tables).length === 0
    return { ...item, disabled: item.disabled ?? (isFree ? '呪いで外せない装備がありません' : undefined) }
  })

/** 毒の瓶を使う仲間の選択肢。塗れる武器のない者は選べない（REQ-269） */
export const coatItems = (game: Game, tables: Tables): MenuItem[] =>
  patientItems(game).map((item) => {
    const wearer = game.roster.find(({ id }) => String(id) === item.id)
    if (!wearer) return item
    const weapon = weaponOf(wearer, tables)
    return {
      ...item,
      label: `${wearer.name}（${weapon ? itemName(weapon.item, tables) : '素手'}）`,
      disabled: item.disabled ?? disabledBy(coatProblem(wearer, tables)),
    }
  })

interface BoonItem extends MenuItem {
  readonly boon: Boon
}
/** 恩恵の選択肢（REQ-231）。呪われた装備は、1つずつ並べる。problemOf は、その恩恵で唱えられない理由 */
export function boonItems(
  patient: Member,
  tables: Tables,
  problemOf: (boon: Boon) => Reason | null,
): BoonItem[] {
  const choices: { boon: Boon; label: string }[] = [
    { boon: { type: 'Attribute' }, label: '能力値を1つ上げる（どれが上がるかは選べない）' },
    { boon: { type: 'Youth' }, label: '若返る' },
    ...stuckItems(patient, tables).map(({ item, label }) => ({
      ...{ boon: { type: 'Unbind', item } as const, label },
    })),
  ]
  return choices.map(({ boon, label }, i) => ({
    ...{ id: boon.type === 'Unbind' ? `Unbind/${boon.item}` : boon.type, key: listKey(i), label, boon },
    disabled: disabledBy(problemOf(boon)),
  }))
}
/** どの恩恵も選べない理由。1つでも選べるなら undefined */
export function noBoonReason(items: readonly MenuItem[]): string | undefined {
  const reasons = new Set(items.map(({ disabled }) => disabled))
  if (reasons.has(undefined)) return undefined
  // MP がない、死亡しているなど、どれも同じ理由なら、それを示す
  const [reason] = reasons
  return reasons.size === 1 ? reason : disabledBy('NoBoon')
}

/** キャンプか移動画面で唱える者の選択肢 */
export const casterItems = (game: Game, place: SpellPlace, tables: Tables): MenuItem[] =>
  partyItems(game, tables, game.party.members, (id) => {
    const member = game.roster.find((c) => c.id === id)
    return member && casterProblem(member, place, tables)
  })
/** 呪文を唱える者に選べない理由 */
export function casterProblem(member: Member, place: SpellPlace, tables: Tables): string | undefined {
  if (member.status !== 'Ok') return disabledBy('NotOk')
  if (spellsFor(member, place, tables).length === 0) return 'ここで使える呪文を覚えていません'
  return member.silenced ? disabledBy('Silenced') : undefined
}

/** 有効な効果の選択肢 */
export const effectItems = ({ party }: Game, tables: Tables): MenuItem[] =>
  party.activeEffects.map(({ spell }, i) => ({
    ...{ id: spell, key: listKey(i), label: rowOf(tables.spellLearning.spells, spell).name },
  }))
