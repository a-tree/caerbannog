import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import type { GameEvent } from '../domain/turn.ts'
import { isHarmless, newsOf } from './news.ts'

/** 画面の真ん中に出す、今起きたこと（REQ-252, 253, 264, 265） */
export interface Notice {
  /** 行動と、毒などでの死亡には付けない */
  readonly title?: string
  readonly lines: readonly string[]
  /** 歩くキーの連打で、読む前に閉じないようにする（REQ-264） */
  readonly ignoresDoublePress?: boolean
}
export interface CombatNews {
  /** ログに足す行。戦闘の境目を含む（REQ-251） */
  readonly lines: readonly string[]
  readonly notices: readonly Notice[]
}

export const START = '戦闘開始'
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
/** 罠の作動に続く、罠の結果。死亡は belongsTo で決める */
const HARMS: EventTypes = new Set(['Hurt', 'ArrowMissed', 'Poisoned', 'FellAsleep', 'Paralyzed', 'Petrified'])

/**
 * 1つの行動 action を、event の前で分けるか。全グループに届く呪文は、1体1行だと1枚に収まらないので、グループごとに分ける。
 * 効かなかったグループは1行なので分けない。damages が空なら、状態だけが起きたグループの始まり
 */
export function startsNextGroup(action: readonly GameEvent[], event: GameEvent): boolean {
  if (event.type !== 'FoesHurt') return false
  const isVain = event.damages.length > 0 && isHarmless(event.damages)
  return !isVain && action.some(({ type }) => type === 'FoesHurt')
}

/** 戦闘の外で起きたことのうち、ダイアログで示すもの。行動（REQ-265）、罠と、毒などでの死亡（REQ-264） */
function fieldNotices(
  events: readonly GameEvent[],
  hasActed: boolean,
  say: (part: readonly GameEvent[]) => string[],
): Notice[] {
  const sheets: (Omit<Notice, 'lines'> & { readonly events: GameEvent[] })[] = []
  if (hasActed && events[0] && ACTIONS.has(events[0].type)) {
    for (const event of events.filter(({ type }) => !TURN_ENDS.has(type))) {
      const action = sheets.at(-1)
      // 敵が毒で倒れたのは、行動の結果ではない
      const isNext = event.type === 'FoesSuccumbed' || (action && startsNextGroup(action.events, event))
      if (action && !isNext) action.events.push(event)
      else sheets.push({ events: [event] })
    }
  }
  /** 直前の知らせから続いている、罠か死亡の1枚 */
  let open: (typeof sheets)[number] | undefined
  for (const event of events) {
    if (event.type === 'MimicRevealed' && sheets.length === 0) {
      // 足元から目の前に移ることがあるので、呪文でなく調べて見破ったときも、ダイアログで示す
      sheets.push({ ignoresDoublePress: true, events: [event] })
    } else if (event.type === 'TrapSprung') {
      open = { title: TRAP, ignoresDoublePress: true, events: [event] }
      sheets.push(open)
    } else if (open && belongsTo(open.events, event)) {
      open.events.push(event)
    } else if (event.type === 'Died') {
      open = { ignoresDoublePress: true, events: [event] }
      sheets.push(open)
    } else {
      open = undefined
    }
  }
  return sheets.map(({ events: told, ...rest }) => ({ ...rest, lines: say(told) }))
}

/** 罠の結果か、続いた死亡か。罠に傷つけられていない者の死亡は、ターンの終わりの毒などによるので、罠とは分ける */
function belongsTo(sheet: readonly GameEvent[], event: GameEvent): boolean {
  if (sheet[0]?.type === 'Died') return event.type === 'Died'
  if (event.type !== 'Died') return HARMS.has(event.type)
  return sheet.some(
    (e) => e.type === 'Hurt' && e.damages.some(({ character }) => character === event.character),
  )
}

/**
 * 1回の操作で起きたことを、戦闘の境目を付けて知らせる。before は操作の前、after は後の状態。
 * 逃げた直後に別の相手と戦闘になることがあるので、終了と開始の両方を含むことがある。
 * 戦闘の外で起きた、行動の結果、罠、死亡も、ダイアログで示す。戦闘のラウンドで起きたことは actionNotices が示す。
 * 不意を突かれたときの戦闘の開始は、ambushNotices が示す。街に戻ったときは、呼ばずに tellHomecoming を使う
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
  const ambushed = events.findIndex(({ type }) => type === 'Ambushed') + 1
  if (ambushed > 0) {
    const rest = events.slice(ambushed)
    const opening = [...ended.lines, borderOf(START), ...say(events.slice(at, ambushed))]
    // 敵が逃げるか毒で倒れると、味方の行動できないラウンドのうちに、戦闘が終わる
    const { lines, notices } = rest.some(isResult)
      ? combatNewsOf(rest, { mode: 'Combat' }, after, tables)
      : { lines: say(rest), notices: [] }
    return { lines: [...opening, ...lines], notices }
  }
  const lines = [...ended.lines, borderOf(START), ...say(events.slice(at))]
  return {
    lines,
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
