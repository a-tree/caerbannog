import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import type { GameEvent } from '../domain/turn.ts'
import { newsOf } from './news.ts'

/** 画面の真ん中に出す、今起きたこと（REQ-252, 253, 264, 265） */
export interface Notice {
  /** 行動と、毒などでの死亡には付けない */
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
const TRAP = '罠に引っかかった！'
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

type EventTypes = ReadonlySet<GameEvent['type']>
/** 移動画面で、自分からした行動の始まり */
const ACTIONS: EventTypes = new Set(['SpellCast', 'ItemUsed', 'ShotHit', 'ShotMissed'])
/** ターンの終わりに起きる、行動の結果ではないこと */
const TURN_ENDS: EventTypes = new Set(['Died', 'WokeUp', 'VoiceReturned'])
/** 罠の作動に続く、罠の結果 */
const HARMS: EventTypes = new Set([
  'Hurt',
  'ArrowMissed',
  'Poisoned',
  'FellAsleep',
  'Paralyzed',
  'Petrified',
  'Died',
])

/** 戦闘の外で起きたことのうち、ダイアログで示すもの。行動（REQ-265）、罠と、毒などでの死亡（REQ-264） */
function fieldNotices(
  events: readonly GameEvent[],
  hasActed: boolean,
  say: (part: readonly GameEvent[]) => string[],
): Notice[] {
  const notices: Notice[] = []
  /** start から、続く間の終わりまで */
  const endFrom = (start: number, goesOn: (event: GameEvent) => boolean) => {
    const length = events.slice(start).findIndex((event) => !goesOn(event))
    return length < 0 ? events.length : start + length
  }
  let at = 0
  if (hasActed && events[0] && ACTIONS.has(events[0].type)) {
    at = endFrom(0, ({ type }) => !TURN_ENDS.has(type))
    notices.push({ lines: say(events.slice(0, at)) })
  }
  while (at < events.length) {
    const type = events[at]?.type
    const start = at
    at += 1
    if (type === 'TrapSprung') {
      at = endFrom(at, (event) => HARMS.has(event.type))
      notices.push({ title: TRAP, lines: say(events.slice(start, at)) })
    } else if (type === 'Died') {
      at = endFrom(at, (event) => event.type === 'Died')
      notices.push({ lines: say(events.slice(start, at)) })
    }
  }
  return notices
}

/**
 * 1回の操作で起きたことを、戦闘の境目を付けて知らせる。before は操作の前、after は後の状態。
 * 逃げた直後に別の相手と戦闘になることがあるので、終了と開始の両方を含むことがある。
 * 戦闘の外で起きた、行動の結果、罠、死亡も、ダイアログで示す。戦闘のラウンドで起きたことは actionNotices が示す。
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
  const ended = hasEnded
    ? endOf(earlier, say)
    : {
        lines: say(earlier),
        notices: before.mode === 'Combat' ? [] : fieldNotices(earlier, before.mode === 'Exploration', say),
      }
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
    notices: [
      { title: END, lines: say(events.slice(start, end)) },
      ...fieldNotices(events.slice(end), false, say),
    ],
  }
}
