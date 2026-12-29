import { isDead } from '../domain/party.ts'
import type { Game } from '../domain/game.ts'
import type { Rules } from '../generated/rules.ts'
import type { LifeStatus } from '../generated/save-data.ts'

// キャラクターの HP と状態の色（docs/design/ui.md の「キャラクターの一覧の色」）。
// 色の値は rules.json の colors にあり、起動するときに CSS の変数にする

/** 色の使い道 */
export type Tone = keyof Rules['colors']
type Member = Game['roster'][number]

export const STATUSES: Record<LifeStatus, string> = {
  Ok: 'OK',
  Asleep: '眠り',
  Paralyzed: '麻痺',
  Petrified: '石化',
  Dead: '死亡',
  Ashes: '灰',
  Lost: '消失',
}

/** CSS の変数の名前と、その色 */
export const toneVariables = (colors: Rules['colors']): [string, string][] =>
  Object.entries(colors).map(([tone, color]) => [`--tone-${tone}`, color])
export const toneStyle = (tone: Tone) => ({ color: `var(--tone-${tone})` })

/** 半分以下なら黄、25% 以下か残り 1 なら赤。死亡していれば、状態と同じ色 */
export function hpTone(member: Member): Tone {
  const { hp, maxHp } = member
  if (isDead(member)) return 'dead'
  if (hp <= 1 || hp * 4 <= maxHp) return 'critical'
  return hp * 2 <= maxHp ? 'hurt' : 'normal'
}

/** 毒と沈黙を付けた状態。語ごとに色が違う */
export function conditionWords(member: Member): readonly { readonly text: string; readonly tone: Tone }[] {
  const tone = isDead(member) ? 'dead' : member.status === 'Ok' ? 'normal' : 'incapacitated'
  return [
    { text: STATUSES[member.status], tone },
    ...(member.poisoned ? [{ text: '毒', tone: 'poisoned' as const }] : []),
    ...(member.silenced ? [{ text: '沈黙', tone: 'silenced' as const }] : []),
  ]
}

/** 選んだ行動の色。選べるのは行動可能な者だけなので、毒と沈黙だけを見る。重なれば、HP が減り続ける毒を優先する */
export const actionTone = ({ poisoned, silenced }: Member): Tone =>
  poisoned ? 'poisoned' : silenced ? 'silenced' : 'normal'
