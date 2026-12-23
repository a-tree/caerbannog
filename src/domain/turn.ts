import type { Rules } from '../generated/rules.ts'
import type { Dice } from './dice.ts'
import type { DeepReadonly, Game } from './game.ts'

/** プレイヤーの操作。Wait は、方向の入力で Enter を押して turn だけ進めること（REQ-38, 65） */
export type Command = { readonly type: 'LeaveCamp' } | { readonly type: 'Wait' }

/** 拒否の理由。名前は docs/models/quint/types.qnt の Reason に揃える */
export type Reason =
  'WrongMode' | 'Busy' | 'NoAbleMember' | 'NeedsConfirmation' | 'BrokenFile' | 'DownloadFailed'

/** 画面の表示に使う記録。読み飛ばしても状態は変わらない */
export type GameEvent = { readonly type: 'WokeUp'; readonly character: number }

export interface Accepted {
  readonly type: 'Accepted'
  readonly game: Game
  readonly events: readonly GameEvent[]
}
export interface Rejected {
  readonly type: 'Rejected'
  readonly reason: Reason
}

export interface Context {
  readonly dice: Dice
  readonly rules: DeepReadonly<Rules>
}

const reject = (reason: Reason): Rejected => ({ type: 'Rejected', reason })
const accept = (game: Game, events: readonly GameEvent[] = []): Accepted => ({
  type: 'Accepted',
  game,
  events,
})

/** 操作を1つ行う。拒否なら状態も turn も変えない（REQ-06） */
export function execute(game: Game, command: Command, _context: Context): Accepted | Rejected {
  if (game.phase.kind !== 'Input') return reject('Busy')
  switch (command.type) {
    case 'LeaveCamp':
      return game.mode === 'Camp' ? accept({ ...game, mode: 'Exploration' }) : reject('WrongMode')
    case 'Wait':
      if (game.mode !== 'Exploration') return reject('WrongMode')
      if (!hasAbleMember(game)) return reject('NoAbleMember')
      return accept(endTurn({ ...game, consecutiveRests: 0 }))
  }
}

/** 行動可能な者がパーティにいるか */
function hasAbleMember({ party, roster }: Game): boolean {
  return roster.some((c) => party.members.includes(c.id) && c.status === 'Ok')
}

/** ターンを使う行動の終わり（REQ-05）。毒（REQ-174）は Issue #8、効果の期限（REQ-94）は Issue #11 で足す */
function endTurn(game: Game): Game {
  return { ...game, turn: game.turn + 1, phase: { kind: 'MonsterPhase' } }
}

/** 処理の途中なら true。false なら、プレイヤーの入力か選択を待っている */
export function canAdvance({ phase }: Game): boolean {
  return phase.kind === 'MonsterPhase' || phase.kind === 'JoinPhase'
}

/** 途中の処理（MonsterTurn か JoinCombat）を1つ進める */
export function advance(game: Game, context: Context): Accepted {
  if (game.phase.kind !== 'MonsterPhase') throw new Error(`進める処理がない: ${game.phase.kind}`)
  return monsterTurn(game, context)
}

/** 眠っている味方の目覚め → モンスターの行動（REQ-172）。モンスターの分は Issue #9 で足す */
function monsterTurn(game: Game, { dice, rules }: Context): Accepted {
  const probability = rules.wakePercent.individual / 100
  const woken = game.party.members.filter((id) => {
    const sleeping = game.roster.some((c) => c.id === id && c.status === 'Asleep')
    return sleeping && dice.chance({ kind: 'Wake', character: id }, probability)
  })
  return accept(
    {
      ...game,
      phase: { kind: 'Input' },
      roster: game.roster.map((c) => (woken.includes(c.id) ? { ...c, status: 'Ok' } : c)),
    },
    woken.map((character) => ({ type: 'WokeUp', character })),
  )
}
