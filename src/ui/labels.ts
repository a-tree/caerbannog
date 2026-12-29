import type { Missile } from '../domain/shooting.ts'
import { armorClass, itemName, definitionOf } from '../domain/equipment.ts'
import type { DeepReadonly, Game } from '../domain/game.ts'
import { membersInOrder } from '../domain/party.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import type { Races } from '../generated/t01-races.ts'
import type { Alignment, Attributes, CharacterClass } from '../generated/save-data.ts'
import type { Items } from '../generated/t05-items.ts'
import type { MenuItem } from './menu.ts'
import { conditionWords, STATUSES } from './tone.ts'

export const ALIGNMENTS: Record<Alignment, string> = { Good: '善', Neutral: '中立', Evil: '悪' }
export const ATTRIBUTE_NAMES: Record<keyof Attributes, string> = {
  strength: '力',
  iq: '知恵',
  piety: '信仰心',
  vitality: '生命力',
  agility: '素早さ',
  luck: '運',
}

export const KINDS: Record<Items['items'][number]['kind'], string> = {
  Weapon: '武器',
  Ammo: '弾（矢・太矢）',
  Armor: '防具',
  Potion: '薬',
  Scroll: '巻物',
  MagicItem: '魔法の品',
  Marker: '目印',
}

type Member = Game['roster'][number]

/** 属性とクラスの短縮名。例: 善の戦士は G-FIG。どちらも英語名の先頭の文字 */
export const shortClass = (c: Member): string =>
  `${c.alignment.charAt(0)}-${c.class.slice(0, 3).toUpperCase()}`

/** 毒と沈黙を付けた状態 */
export const conditionOf = (c: Member): string =>
  conditionWords(c)
    .map(({ text }) => text)
    .join(' ')

/** 戦闘で、隠れているか、見つかって狙われているか（REQ-133, 202） */
export function stealthOf({ combat }: Game, { id }: Member): readonly string[] {
  if (combat?.hiddenCharacters.includes(id)) return ['隠れる']
  return combat?.exposedCharacters.includes(id) ? ['見つかった'] : []
}

/** 戦闘の間だけ効いている品と呪文を、種類ごとに1行で示す。AC の増減は、AC の欄で分かる */
export function combatEffectLines(game: Game): string[] {
  const { combat } = game
  if (!combat) return []
  const lineOf = (label: string, characters: readonly number[]): string[] => {
    const names = membersInOrder(game).flatMap(({ id, name }) => {
      const times = characters.filter((character) => character === id).length
      return times === 0 ? [] : [times === 1 ? name : `${name}×${times}`]
    })
    return names.length === 0 ? [] : [`${label}: ${names.join('、')}`]
  }
  const idsOf = (effects: readonly { readonly character: number }[]) =>
    effects.map(({ character }) => character)
  return [
    ...lineOf('迅速', idsOf(combat.quickened)),
    ...lineOf('武器強化', idsOf(combat.sharpened)),
    ...lineOf('PONTI', combat.hasted),
  ]
}

export const classNameOf = (chosen: CharacterClass, { classRequirements }: Tables): string =>
  rowOf(classRequirements.classes, chosen).name

/** 作成で選ぶ年代。例: 「20代（20〜24 歳、ボーナス点 +10）」 */
export function generationLabel(
  { name, bonus, startWeeks: { count, sides, bonus: base } }: DeepReadonly<Races['generations'][number]>,
  { races }: Tables,
): string {
  const yearsOf = (weeks: number) => Math.floor(weeks / races.aging.weeksPerYear)
  const ages = `${yearsOf(count + base)}〜${yearsOf(count * sides + base)} 歳`
  return `${name}（${ages}${bonus > 0 ? `、ボーナス点 +${bonus}` : ''}）`
}

/** 称号「>」を付けた名前（REQ-257）。メニューのカーソルも `>` なので、名前の後に置く */
export const titledName = (c: Member): string => (c.honored ? `${c.name} >` : c.name)

/** 名簿の1行 */
export function summaryOf(c: Member, tables: Tables): string {
  const race = rowOf(tables.races.races, c.race).name
  const className = classNameOf(c.class, tables)
  return `${titledName(c)}  ${race} ${ALIGNMENTS[c.alignment]} ${className}  Lv${c.level}  AC ${armorClass(c, tables)}  HP ${c.hp}/${c.maxHp}  ${STATUSES[c.status]}`
}

/** 撃つ弾か投げる武器の、名前と数、射程、投げるとどうなるか（REQ-63, 260） */
export function missileLabel({ item, range, thrown, returns }: Missile, tables: Tables): string {
  const count = item.quantity > 1 ? ` × ${item.quantity}` : ''
  const fate = !thrown ? '撃つ' : returns ? '投げる。手元に戻る' : '投げる。手元を離れる'
  return `${itemName(item, tables)}${count} を${fate}。射程 ${range} マス`
}

const THROWING = { Spent: ' 投げられる（投げると手元を離れる）', Returns: ' 投げても戻る' }
/** 武器の射程（前から数えて、いくつ目のグループまで届くか）と、要る弾（REQ-195）と、投げられるか（REQ-63, 260）。武器でなければ undefined */
export function rangeLabel(
  { range, ammo, throwing }: Tables['items']['items'][number],
  tables: Tables,
): string | undefined {
  if (!range) return undefined
  const needs = ammo === null ? '' : ` 要 ${definitionOf(ammo, tables).name}`
  return `射程 前列${range.front} 後列${range.back || '×'}${needs}${throwing === null ? '' : THROWING[throwing]}`
}

/** 有効な効果。残りのターンの数は見せず、切れる少し前にだけ知らせる（REQ-94） */
export function effectLabel({ spell }: { readonly spell: string }, fading: boolean, tables: Tables): string {
  const { name } = rowOf(tables.spellLearning.spells, spell)
  return fading ? `もうすぐ ${name} の効果が切れます` : `効果: ${name}`
}

/** 持ち物の1つ。装備中なら先頭に E を付ける */
export function itemLabel({ item, equipped }: Member['inventory'][number], tables: Tables): string {
  const count = item.quantity > 1 ? ` × ${item.quantity}` : ''
  return `${equipped ? 'E' : ' '} ${itemName(item, tables)}${count}`
}

/** キャラクターの一覧。選べない者には、その理由を付ける */
export const peopleOf = (
  { roster }: Game,
  tables: Tables,
  ids: readonly number[],
  reasonOf?: (id: number) => string | undefined,
): MenuItem[] =>
  ids.flatMap((id, index) => {
    const c = roster.find((candidate) => candidate.id === id)
    if (!c) return []
    return [{ id: String(id), key: listKey(index), label: summaryOf(c, tables), disabled: reasonOf?.(id) }]
  })

/** パーティの状態を上に出している画面での、仲間の一覧。ウィンドウを並べられるように、短く示す */
export const partyItems = (...args: Parameters<typeof peopleOf>): MenuItem[] =>
  peopleOf(...args).map((item) => {
    const c = args[0].roster.find(({ id }) => String(id) === item.id)
    return c
      ? {
          ...item,
          label: `${titledName(c)}  ${shortClass(c)}  Lv${c.level}  HP ${c.hp}/${c.maxHp}  ${conditionOf(c)}`,
        }
      : item
  })

/** 所持金を付けた、キャラクターの一覧 */
export const peopleWithGold = (...args: Parameters<typeof peopleOf>): MenuItem[] =>
  peopleOf(...args).map((item) => {
    const gold = args[0].roster.find((c) => String(c.id) === item.id)?.gold ?? 0
    return { ...item, label: `${item.label}  ${gold} G` }
  })

const LIST_KEYS = 'abcdefgimnoprstuvwxyzABCDEFGIMNOPQRSTUVWXYZ1'
/** 一覧の n 番目の項目のキー。商店の武器の一覧（在庫が増えても 44 種類以下）まで足りる。カーソルの h j k l は大文字も、「戻る」の q は小文字だけ飛ばす */
export const listKey = (index: number): string => LIST_KEYS[index] ?? ''
