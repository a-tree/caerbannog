import type { Game } from '../domain/game.ts'
import type { SpellPlace } from '../domain/spells.ts'
import type { Tables } from '../domain/tables.ts'
import { Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { casterItems, pageOf, spellItems, spellLevelItems } from './spellMenu.ts'

/** 呪文を選ぶ途中。page は、系統とレベル */
export type SpellStep =
  | { readonly at: 'Who' }
  | { readonly at: 'Level'; readonly caster: number }
  | { readonly at: 'Spell'; readonly caster: number; readonly page: string }

/** 選んだ呪文 */
export interface SpellChoice {
  readonly caster: number
  readonly spell: string
}

interface Props {
  readonly game: Game
  readonly tables: Tables
  readonly place: SpellPlace
  readonly step: SpellStep
  /** 前に選んだ呪文。続けて唱えられるように、初めに合わせておく */
  readonly last?: SpellChoice | null
  readonly onStep: (step: SpellStep) => void
  readonly onPick: (choice: SpellChoice) => void
  readonly onClose: () => void
  readonly onMessage: (text: string) => void
}

/** 唱える者 → レベル → 呪文 の順に選ぶ。キャンプと移動画面で使う */
export function SpellPicker(props: Props) {
  const { game, tables, place, step, last = null, onStep, onPick, onClose, onMessage } = props
  const person = step.at === 'Who' ? undefined : game.roster.find(({ id }) => id === step.caster)
  // 唱えるたびにメニューを作り直し、ダブルクリックで2回唱えないようにする
  const casts = person ? [...person.mp.Mage, ...person.mp.Priest].join() : ''
  const menu = (
    title: string,
    items: readonly MenuItem[],
    preferred: string | undefined,
    onChoose: (id: string) => void,
    onBack: () => void,
  ) => (
    <Menu
      key={`${step.at}/${casts}`}
      name={`spells/${step.at}`}
      initial={
        (items.find(({ id }) => id === preferred) ?? items.find(({ disabled }) => disabled === undefined))?.id
      }
      {...{ title, items, onChoose, onBack, onMessage }}
    />
  )
  if (step.at === 'Who') {
    return menu(
      '誰が唱えますか？',
      casterItems(game, place, tables),
      last ? String(last.caster) : undefined,
      (id) => {
        onStep({ at: 'Level', caster: Number(id) })
      },
      onClose,
    )
  }
  const { caster } = step
  if (!person) throw new Error(`${caster} が名簿にいない`)
  const before = last?.caster === caster ? last.spell : undefined
  if (step.at === 'Level') {
    return menu(
      `${person.name}: どのレベルの呪文を唱えますか？`,
      spellLevelItems(person, place, tables),
      before === undefined ? undefined : pageOf(before, tables),
      (page) => {
        onStep({ at: 'Spell', caster, page })
      },
      () => {
        onStep({ at: 'Who' })
      },
    )
  }
  return menu(
    `${person.name}: どの呪文を唱えますか？`,
    spellItems(person, place, step.page, tables),
    before,
    (spell) => {
      onPick({ caster, spell })
    },
    () => {
      onStep({ at: 'Level', caster })
    },
  )
}
