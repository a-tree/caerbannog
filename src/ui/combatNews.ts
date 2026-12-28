import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import type { GameEvent } from '../domain/turn.ts'
import { newsOf } from './news.ts'

/** 画面の真ん中に出す、今起きたこと（REQ-252, 253） */
export interface Notice {
  /** 行動には付けない */
  readonly title?: string
  readonly lines: readonly string[]
}
export interface CombatNews {
  /** ログに足す行。戦闘の境目を含む（REQ-251） */
  readonly lines: readonly string[]
  readonly notices: readonly Notice[]
}

const START = '戦闘開始'
const END = '戦闘終了'
const borderOf = (title: string) => `-- ${title} --`

/** 戦闘の結果。続けて並び、その後に、抜けた先で起きたことが続く */
const RESULTS: ReadonlySet<GameEvent['type']> = new Set([
  'CombatWon',
  'AllFoesFled',
  'Fled',
  // 呪文か品で抜けた
  'Relocated',
  'SummonedLeft',
  'XpGained',
  'GoldFound',
  'ChestLeft',
])
export const isResult = ({ type }: GameEvent): boolean => RESULTS.has(type)

/**
 * 1回の操作で起きたことを、戦闘の境目を付けて知らせる。before は操作の前、after は後の状態。
 * 逃げた直後に別の相手と戦闘になることがあるので、終了と開始の両方を含むことがある。
 * 街に戻ったときは、呼ばずに tellHomecoming を使う
 */
export function combatNewsOf(
  events: readonly GameEvent[],
  before: Pick<Game, 'mode'>,
  after: Game,
  tables: Tables,
): CombatNews {
  const say = (part: readonly GameEvent[]) => newsOf(part, after, tables)
  const at = events.findIndex(({ type }) => type === 'CombatStarted')
  const earlier = at < 0 ? events : events.slice(0, at)
  const hasEnded = before.mode === 'Combat' && (at >= 0 || after.mode !== 'Combat')
  const ended = hasEnded ? endOf(earlier, say) : { lines: say(earlier), notices: [] }
  if (at < 0) return ended
  return {
    lines: [...ended.lines, borderOf(START), ...say(events.slice(at))],
    notices: [...ended.notices, { title: START, lines: say(events.slice(at, at + 1)) }],
  }
}

function endOf(events: readonly GameEvent[], say: (part: readonly GameEvent[]) => string[]): CombatNews {
  const start = events.findIndex(isResult)
  if (start < 0) throw new Error('戦闘の結果の知らせがない')
  const others = events.slice(start).findIndex((event) => !isResult(event))
  const end = others < 0 ? events.length : start + others
  return {
    lines: [...say(events.slice(0, end)), borderOf(END), ...say(events.slice(end))],
    notices: [{ title: END, lines: say(events.slice(start, end)) }],
  }
}
