import type { Game } from './game.ts'
import { accept, reject, type Accepted, type Rejected } from './result.ts'

/** パーティの並べ替え。members は、先頭からの新しい順 */
export interface FormationCommand {
  readonly type: 'ReorderParty'
  readonly members: readonly number[]
}

/** 全員を1度ずつ含む順にだけ変えられる（REQ-190）。呼ぶ側が、街かキャンプの入力待ちであることを確かめておく */
export function reorder(game: Game, { members }: FormationCommand): Accepted | Rejected {
  const current = game.party.members
  const isComplete = members.length === current.length && current.every((id) => members.includes(id))
  if (!isComplete) return reject('InvalidOrder')
  return accept({ ...game, party: { ...game.party, members } })
}
