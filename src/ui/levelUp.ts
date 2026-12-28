import type { Game } from '../domain/game.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import type { GameEvent } from '../domain/turn.ts'
import { ATTRIBUTE_NAMES } from './labels.ts'
import type { NoticeLine } from './NoticeDialog.tsx'

type Member = Game['roster'][number]

/** レベルが上がったときに示す行（REQ-255）。上がっていなければ空。before は泊まる前、after は後の状態 */
export function levelUpLines(
  events: readonly GameEvent[],
  before: Pick<Member, 'maxHp'>,
  after: Pick<Member, 'maxHp'>,
  tables: Tables,
): NoticeLine[] {
  const level = events.find((event) => event.type === 'LeveledUp')
  if (!level) return []
  const learned = events.flatMap((event) =>
    event.type === 'SpellLearned' ? [rowOf(tables.spellLearning.spells, event.spell).name] : [],
  )
  const gained = after.maxHp - before.maxHp
  return [
    `レベルが ${level.level} に上がりました`,
    // 老衰すると、HP の上限は変わらない
    ...(gained > 0 ? [`HP が ${gained} 上がった`] : []),
    ...events.flatMap((event): NoticeLine[] => {
      if (event.type !== 'AttributeChanged') return []
      const name = ATTRIBUTE_NAMES[event.attribute]
      return event.change > 0 ? [`${name} が 1 上がった`] : [{ text: `${name} が 1 下がった`, isLoss: true }]
    }),
    ...spellLines(learned).map((names) => `${names.join('、')} を覚えた`),
    ...(events.some(({ type }) => type === 'DiedOfOldAge')
      ? [{ text: '老衰で亡くなり、消失しました', isLoss: true }]
      : []),
  ]
}

/** 1つずつの行にすると、画面からあふれる数 */
const MANY = 7
const PER_LINE = 4
/** 1行ごとの呪文。多ければ、まとめて並べる */
function spellLines(names: readonly string[]): readonly (readonly string[])[] {
  const size = names.length < MANY ? 1 : PER_LINE
  return Array.from({ length: Math.ceil(names.length / size) }, (_, i) =>
    names.slice(i * size, (i + 1) * size),
  )
}
