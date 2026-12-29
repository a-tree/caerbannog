import type { School } from '../generated/t07-spell-learning.ts'
import type { ItemAction } from './memberMenu.ts'

// 奥の画面を開くまでに通ってきた画面。左から順に、ウィンドウで並べる（docs/design/ui.md）

interface Casting {
  readonly caster: number
  /** 系統とレベル */
  readonly page: string
  readonly spell: string
}
/** 唱える者を決めた後の画面。キャンプの「呪文を唱える」と「仲間を見る」で同じ */
export type CastPlace =
  | { readonly at: 'School'; readonly caster: number }
  | { readonly at: 'Page'; readonly caster: number; readonly page: string }
  | ({ readonly at: 'Ally' } & Casting)
  /** 行き先を選ぶ呪文（MALOR） */
  | ({ readonly at: 'Destination' } & Casting)
  /** 恩恵を選ぶ呪文 */
  | ({ readonly at: 'Boon'; readonly ally: number } & Casting)
  /** 蘇生は、失敗すると元に戻せないので確かめる */
  | ({ readonly at: 'Confirm'; readonly ally: number } & Casting)

function castPath(place: CastPlace): readonly CastPlace[] {
  const { caster } = place
  switch (place.at) {
    case 'School':
      return [place]
    case 'Page':
      return [{ at: 'School', caster }, place]
    case 'Ally':
    case 'Destination':
      return [...castPath({ at: 'Page', caster, page: place.page }), place]
    case 'Boon':
    case 'Confirm': {
      const { page, spell } = place
      return [...castPath({ at: 'Ally', caster, page, spell }), place]
    }
  }
}

/** キャンプの「呪文を唱える」の画面 */
export type CampSpellPlace = { readonly at: 'Who' } | CastPlace

/** place までの画面。最後が place */
export const campSpellPath = (place: CampSpellPlace): readonly CampSpellPlace[] =>
  place.at === 'Who' ? [place] : [{ at: 'Who' }, ...castPath(place)]

/** at ごとに分けた画面の型。at を調べると、残りの画面に絞り込まれる */
type Screen<At extends string, Rest> = At extends string ? { readonly at: At } & Rest : never

/** 訓練所の「キャラクターを見る」の画面 */
export type ViewerPlace =
  | { readonly at: 'Who' }
  | Screen<'Sheet' | 'Rename' | 'ReadSchool', { readonly target: number }>
  | { readonly at: 'Book'; readonly target: number; readonly school: School }

/** place までの画面。最後が place */
export function viewerPath(place: ViewerPlace): readonly ViewerPlace[] {
  switch (place.at) {
    case 'Who':
      return [place]
    case 'Sheet':
      return [{ at: 'Who' }, place]
    case 'Rename':
    case 'ReadSchool':
      return [...viewerPath({ at: 'Sheet', target: place.target }), place]
    case 'Book':
      return [...viewerPath({ at: 'ReadSchool', target: place.target }), place]
  }
}

/** 品を選んだ後の画面と、そこで続ける操作 */
const ITEM_STEPS = {
  GiveTo: 'give',
  ConfirmDiscard: 'discard',
  UseOn: 'use',
  UseTo: 'use',
  ConfirmUse: 'use',
} as const satisfies Record<string, ItemAction>

/** 「仲間を見る」の画面 */
export type MembersPlace =
  | ViewerPlace
  | Screen<'Items' | 'Spells', { readonly target: number }>
  /** action をする品を選ぶ */
  | { readonly at: 'Pick'; readonly target: number; readonly action: ItemAction }
  | Screen<keyof typeof ITEM_STEPS, { readonly target: number; readonly item: number }>
  /** 呪いを解く巻物で、ally のどの装備を外すか */
  | { readonly at: 'Unbind'; readonly target: number; readonly item: number; readonly ally: number }
  | CastPlace

/** place までの画面。最後が place */
export function membersPath(place: MembersPlace): readonly MembersPlace[] {
  if ('caster' in place) return [...membersPath({ at: 'Spells', target: place.caster }), ...castPath(place)]
  switch (place.at) {
    case 'Who':
    case 'Sheet':
    case 'Rename':
      return viewerPath(place)
    case 'Items':
    case 'Spells':
      return [...viewerPath({ at: 'Sheet', target: place.target }), place]
    case 'ReadSchool':
      return [...membersPath({ at: 'Spells', target: place.target }), place]
    case 'Book':
      return [...membersPath({ at: 'ReadSchool', target: place.target }), place]
    case 'Pick':
      return [...membersPath({ at: 'Items', target: place.target }), place]
    case 'Unbind':
      return [...membersPath({ at: 'UseOn', target: place.target, item: place.item }), place]
    case 'GiveTo':
    case 'ConfirmDiscard':
    case 'UseOn':
    case 'UseTo':
    case 'ConfirmUse':
      return [...membersPath({ at: 'Pick', target: place.target, action: ITEM_STEPS[place.at] }), place]
  }
}
