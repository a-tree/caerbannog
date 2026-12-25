import type { Game } from './game.ts'

/** パーティの者。名簿の順に並ぶ */
export const membersOf = ({ party, roster }: Pick<Game, 'party' | 'roster'>): Game['roster'] =>
  roster.filter((c) => party.members.includes(c.id))

/** パーティの者を、並び順に並べる。判定と知らせの順に使う */
export const membersInOrder = ({ party, roster }: Game): Game['roster'] =>
  party.members.flatMap((id) => roster.find((c) => c.id === id) ?? [])

/** パーティの、行動可能な者 */
export const ableMembers = (game: Game): Game['roster'] => membersOf(game).filter((c) => c.status === 'Ok')

export const hasAbleMember = (game: Game): boolean => ableMembers(game).length > 0

/** 死亡しているか。灰と消失を含む */
export const isDead = ({ status }: Pick<Game['roster'][number], 'status'>): boolean =>
  status === 'Dead' || status === 'Ashes' || status === 'Lost'

/** 戦闘不能か。眠っている者は含めない */
export const isDown = (member: Pick<Game['roster'][number], 'status'>): boolean =>
  isDead(member) || member.status === 'Paralyzed' || member.status === 'Petrified'

/** 全滅しているか */
export const isWiped = (game: Pick<Game, 'party' | 'roster'>): boolean => {
  const members = membersOf(game)
  return members.length > 0 && members.every(isDown)
}

/** すでに死亡しているパーティの者。全滅しても、状態を変えない（REQ-109, 110） */
export const deadMembers = (game: Game): readonly number[] =>
  membersOf(game)
    .filter(isDead)
    .map(({ id }) => id)

/** トラバサミから外す（REQ-191） */
export function release(game: Game): Game {
  const { heldTurns, ...party } = game.party
  return heldTurns === undefined ? game : { ...game, party }
}
