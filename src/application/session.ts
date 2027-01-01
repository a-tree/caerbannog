import { spellRange } from '../domain/fieldSpells.ts'
import { itemRange } from '../domain/itemUse.ts'
import { missileOf, type Missile } from '../domain/shooting.ts'
import { needsTraining } from '../domain/guild.ts'
import { isFading } from '../domain/spells.ts'
import { createDice } from '../domain/dice.ts'
import { newGame, type DeepReadonly, type Game } from '../domain/game.ts'
import { findViolations, type Violation } from '../domain/invariants.ts'
import type { Direction } from '../domain/cells.ts'
import { createDungeon } from '../domain/generation.ts'
import { facesMonster, stopsRun } from '../domain/movement.ts'
import { restock } from '../domain/shop.ts'
import { DEFAULT_SETTINGS, fromSaveData, toSaveData } from '../domain/save.ts'
import { advance, canAdvance, execute } from '../domain/turn.ts'
import type { Accepted, Command, Context, GameEvent, Reason, Rejected } from '../domain/turn.ts'
import type { SaveData, Settings } from '../generated/save-data.ts'

/** 読み込むファイル。ブラウザの File がそのまま合う */
export interface SaveSource {
  readonly size: number
  text(): Promise<string>
}
/** ファイルを拒否した理由の内訳 */
export type FileProblem =
  'Unreadable' | 'TooLarge' | 'NotJson' | 'UnsupportedVersion' | 'WrongFormat' | 'RuleViolation'
export type ParsedSave =
  | { readonly type: 'Parsed'; readonly save: SaveData }
  | { readonly type: 'Broken'; readonly problem: FileProblem }

export interface Ports {
  /** 乱数の最初の状態（32 ビットの整数4つ） */
  newRngState(): number[]
  /** ダウンロードさせる。始められなければ例外を投げる */
  download(save: DeepReadonly<SaveData>): void
  /** 大きさ、JSON、版、スキーマを調べる */
  parse(source: SaveSource): Promise<ParsedSave>
}

export type SessionResult = (
  | {
      readonly type: 'Accepted'
      /** 大文字の移動が、進んだ先で通れずに止まった理由。壁などにぶつかっただけなら付けない */
      readonly stoppedBy?: Reason
    }
  | (Rejected & { readonly problem?: FileProblem | undefined })
) & {
  /** 破られている不変条件。読み込みでは拒否した原因、セーブでは「このファイルは読み込めない」の警告 */
  readonly violations?: readonly Violation[] | undefined
}

export interface SessionState {
  /** アプリを開いた直後は null（REQ-165） */
  readonly game: Game | null
  /** 直前の操作で起きたこと */
  readonly events: readonly GameEvent[]
  /** 新しいゲームを始めても引き継ぎ、読み込むとファイルの設定になる（REQ-254） */
  readonly settings: DeepReadonly<Settings>
}

/** そのまま渡せるように、メソッドではなく関数の項目にする */
export interface Session {
  readonly getState: () => SessionState
  /** 変化を購読する。戻り値を呼ぶとやめる */
  readonly subscribe: (listener: () => void) => () => void
  readonly dispatch: (command: Command) => SessionResult
  /** 大文字の移動。止まる所まで1歩ずつ進める（REQ-36） */
  readonly run: (direction: Direction) => SessionResult
  /** 操作を試し、拒否される理由を返す。できるなら null。状態も乱数も変えない（選べない項目の表示に使う） */
  readonly check: (command: Command) => Reason | null
  /** 移動画面で唱える呪文の、届くマスの数（REQ-71） */
  readonly spellRange: (caster: { readonly level: number }) => number
  /** 移動画面で使う品の、届くマスの数。item はアイテムの番号 */
  readonly itemRange: (user: Game['roster'][number], item: number) => number
  /** 装備している武器で、撃つか投げるもの。なければ undefined（REQ-63） */
  readonly missileOf: (member: Game['roster'][number]) => Missile | undefined
  /** 続く効果が、もうすぐ切れるか（REQ-94） */
  readonly isFading: (effect: { readonly remainingTurns: number | null }) => boolean
  /** レベルだけが足りず、メイン依頼に進めないでいるか（REQ-296） */
  readonly needsTraining: () => boolean
  readonly newGame: (options: { readonly confirmed: boolean }) => SessionResult
  /** 設定を変える。ゲームの状態は変わらない */
  readonly configure: (settings: DeepReadonly<Settings>) => SessionResult
  /** 受理は「ダウンロードを始めた」の意味。その後の取り消しは、ブラウザから分からない（REQ-115） */
  readonly save: () => SessionResult
  readonly load: (source: SaveSource, options: { readonly confirmed: boolean }) => Promise<SessionResult>
}

/** 規則が使う値。main.tsx が src/data/ から読む */
export type GameData = Pick<Context, 'rules' | 'tables'>

/** game を渡すと、その状態から始める（テスト用） */
export function createSession(ports: Ports, data: GameData, game: Game | null = null): Session {
  let state: SessionState = { game, events: [], settings: DEFAULT_SETTINGS }
  /** ファイルを読んでいる間は、ほかの操作を受け付けない（REQ-07） */
  let loading = false
  const listeners = new Set<() => void>()

  const update = (next: Partial<SessionState>): SessionResult => {
    state = { ...state, ...next }
    for (const listener of [...listeners]) listener()
    return { type: 'Accepted' }
  }
  const refusal = (confirmed: boolean): Rejected | null => {
    if (loading) return reject('Busy')
    return state.game && !confirmed ? reject('NeedsConfirmation') : null
  }

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispatch: (command) => {
      if (loading) return reject('Busy')
      if (!state.game) return reject('WrongMode')
      const result = perform(state.game, data, command)
      return result.type === 'Rejected' ? result : update({ game: result.game, events: result.events })
    },
    run: (direction) => {
      if (loading) return reject('Busy')
      if (!state.game) return reject('WrongMode')
      const events: GameEvent[] = []
      for (let game = state.game; ;) {
        // 走ってきた勢いで、見えているモンスターを攻撃しない
        if (game !== state.game && facesMonster(game, direction, data.tables)) return update({ game, events })
        const step = perform(game, data, { type: 'Move', direction, pickUp: true })
        // ぶつかった。1歩も動いていなければ、拒否として理由を示す
        if (step.type === 'Rejected') {
          if (game === state.game) return step
          const result = update({ game, events })
          return step.reason === 'Blocked' ? result : { ...result, stoppedBy: step.reason }
        }
        events.push(...step.events)
        if (stopsRun(game, step, data.tables)) return update({ game: step.game, events })
        game = step.game
      }
    },
    spellRange: (caster) => spellRange(caster, data.rules),
    itemRange: (user, item) => itemRange(user, item, data),
    missileOf: (member) => {
      const missile = missileOf(member, data)
      return typeof missile === 'string' ? undefined : missile
    },
    isFading: (effect) => isFading(effect, data.rules),
    needsTraining: () => state.game !== null && needsTraining(state.game, data.rules),
    check: (command) => {
      if (loading) return 'Busy'
      if (!state.game) return 'WrongMode'
      const result = withDice(state.game, data, (current, context) => {
        const { dungeon } = current
        // 結果は捨てるので、街に戻るときも、時間のかかる形状の生成はしない
        return execute(current, command, dungeon ? { ...context, createDungeon: () => dungeon } : context)
      })
      return result.type === 'Rejected' ? result.reason : null
    },
    newGame: ({ confirmed }) =>
      refusal(confirmed) ?? update({ game: newGame(ports.newRngState(), data.tables), events: [] }),
    configure: (settings) => (loading ? reject('Busy') : update({ settings })),
    save: () => {
      if (loading) return reject('Busy')
      if (!state.game) return reject('WrongMode')
      const save = toSaveData(state.game, state.settings)
      if ('type' in save) return save
      try {
        ports.download(save)
      } catch {
        return reject('DownloadFailed')
      }
      // プログラムの誤りで不変条件が破れていても、進行を失わせないようにファイルは渡す
      const violations = findViolations(state.game, data)
      return violations.length > 0 ? { type: 'Accepted', violations } : { type: 'Accepted' }
    },
    load: async (source, { confirmed }) => {
      const refused = refusal(confirmed)
      if (refused) return refused
      loading = true
      let parsed: ParsedSave
      try {
        parsed = await ports.parse(source)
      } catch {
        parsed = { type: 'Broken', problem: 'Unreadable' }
      } finally {
        loading = false
      }
      if (parsed.type === 'Broken') return { ...reject('BrokenFile'), problem: parsed.problem }
      const loaded = fromSaveData(parsed.save)
      const violations = findViolations(loaded, data)
      if (violations.length > 0) {
        return { ...reject('BrokenFile'), problem: 'RuleViolation', violations }
      }
      return update({ game: restock(loaded, data.tables), events: [], settings: parsed.save.settings })
    },
  }
}

const reject = (reason: Reason): Rejected => ({ type: 'Rejected', reason })

/** 操作を1つ行い、次の入力か選択を待つまで進める */
function perform(game: Game, data: GameData, command: Command): Accepted | Rejected {
  let step = withDice(game, data, (current, context) => execute(current, command, context))
  if (step.type === 'Rejected') return step
  const events = [...step.events]
  while (canAdvance(step.game, data.rules)) {
    step = withDice(step.game, data, advance)
    events.push(...step.events)
  }
  return { ...step, events }
}

/** Game の乱数の状態から Dice を作り、使った後の状態を書き戻す。Dice は次の呼び出しに使い回さない */
function withDice<R extends Accepted | Rejected>(
  game: Game,
  data: GameData,
  step: (game: Game, context: Context) => R,
): R {
  const dice = createDice(game.rngState)
  const result = step(game, { ...data, dice, createDungeon })
  if (result.type === 'Rejected') return result
  return { ...result, game: { ...result.game, rngState: dice.state() } }
}
