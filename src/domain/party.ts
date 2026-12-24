import type { Game } from './game.ts'

/** パーティの、行動可能な者 */
export const ableMembers = ({ party, roster }: Game): Game['roster'] =>
  roster.filter((c) => party.members.includes(c.id) && c.status === 'Ok')

export const hasAbleMember = (game: Game): boolean => ableMembers(game).length > 0

/** 死亡しているか。灰と消失を含む */
export const isDead = ({ status }: Pick<Game['roster'][number], 'status'>): boolean =>
  status === 'Dead' || status === 'Ashes' || status === 'Lost'
