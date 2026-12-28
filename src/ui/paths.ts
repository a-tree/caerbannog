import type { SpellStep } from './spellMenu.ts'

// 奥の画面を開くまでに通ってきた画面。左から順に、ウィンドウで並べる（docs/design/ui.md）

/** 「仲間を見る」の画面 */
export type MembersPlace =
  | { readonly at: 'Who' }
  | { readonly at: 'Sheet'; readonly target: number }
  | { readonly at: 'Rename'; readonly target: number }
  | {
      readonly at: 'Item' | 'GiveTo' | 'ConfirmDiscard' | 'UseOn' | 'UseTo' | 'ConfirmUse'
      readonly target: number
      readonly item: number
    }
  /** 呪いを解く巻物で、ally のどの装備を外すか */
  | { readonly at: 'Unbind'; readonly target: number; readonly item: number; readonly ally: number }

/** place までの画面。最後が place */
export function membersPath(place: MembersPlace): readonly MembersPlace[] {
  switch (place.at) {
    case 'Who':
      return [place]
    case 'Sheet':
      return [{ at: 'Who' }, place]
    case 'Rename':
    case 'Item':
      return [...membersPath({ at: 'Sheet', target: place.target }), place]
    case 'GiveTo':
    case 'ConfirmDiscard':
    case 'UseOn':
    case 'UseTo':
    case 'ConfirmUse':
      return [...membersPath({ at: 'Item', target: place.target, item: place.item }), place]
    case 'Unbind':
      return [...membersPath({ at: 'UseOn', target: place.target, item: place.item }), place]
  }
}

interface Casting {
  readonly caster: number
  readonly page: string
  readonly spell: string
}
/** キャンプの「呪文を唱える」の画面 */
export type CampSpellPlace =
  | SpellStep
  | ({ readonly at: 'Ally' } & Casting)
  /** 行き先を選ぶ呪文（MALOR） */
  | ({ readonly at: 'Destination' } & Casting)
  /** 恩恵を選ぶ呪文 */
  | ({ readonly at: 'Boon'; readonly ally: number } & Casting)
  /** 蘇生は、失敗すると元に戻せないので確かめる */
  | ({ readonly at: 'Confirm'; readonly ally: number } & Casting)

/** place までの画面。最後が place */
export function campSpellPath(place: CampSpellPlace): readonly CampSpellPlace[] {
  switch (place.at) {
    case 'Who':
      return [place]
    case 'Level':
      return [{ at: 'Who' }, place]
    case 'Spell':
      return [...campSpellPath({ at: 'Level', caster: place.caster }), place]
    case 'Ally':
    case 'Destination':
      return [...campSpellPath({ at: 'Spell', caster: place.caster, page: place.page }), place]
    case 'Boon':
    case 'Confirm': {
      const { caster, page, spell } = place
      return [...campSpellPath({ at: 'Ally', caster, page, spell }), place]
    }
  }
}
