import type { Rules } from '../generated/rules.ts'
import type { Cell, FloorView } from './cells.ts'
import type { DeepReadonly } from './game.ts'
import type { Context } from './result.ts'
import { rowOf } from './tables.ts'
import { distance, hasLineOfSight } from './vision.ts'

// モンスターパーティが、パーティを見つけることと、追跡を始めてやめること

export type MonstersView = FloorView['monsters'][number]
export type MonsterView = MonstersView['groups'][number]['members'][number]

export const hasMember = ({ groups }: MonstersView, test: (member: MonsterView) => boolean): boolean =>
  groups.some(({ members }) => members.some(test))
/** 眠っている者と麻痺している者は、何も見ていない（REQ-208） */
export const isAwake = ({ status }: MonsterView): boolean => status === 'Ok'

/** パーティのいるマス to が見える所にいるか。明るさにはよらない（REQ-75, 126） */
export const canSee = (
  floor: FloorView,
  monsters: MonstersView,
  to: Cell,
  { sight }: DeepReadonly<Rules>,
): boolean =>
  hasMember(monsters, isAwake) &&
  distance(monsters, to) <= sight.distance &&
  hasLineOfSight(floor, monsters, to)

/** at を最後に見た場所として、追わせる（REQ-77） */
export const pursue = (monsters: MonstersView, { x, y }: Cell): MonstersView => ({
  ...monsters,
  mode: 'Hostile',
  lostSightTurns: 0,
  lastSeen: { x, y },
})

/** 最後に見た場所を忘れさせる */
export function forget(monsters: MonstersView): MonstersView {
  const { lastSeen, ...rest } = monsters
  return lastSeen ? rest : monsters
}

/** 追跡をやめさせる（REQ-78, 125）。追っていなければ変わらない */
export const giveUp = (monsters: MonstersView): MonstersView =>
  monsters.mode === 'Hostile' ? { ...forget(monsters), mode: 'IdleWandering', lostSightTurns: 0 } : monsters

/** モンスターパーティの全ての者を、change で変える */
export const changeMonsters = (
  monsters: MonstersView,
  change: (member: MonsterView) => MonsterView,
): MonstersView => ({
  ...monsters,
  groups: monsters.groups.map((group) => ({ ...group, members: group.members.map(change) })),
})
export const wake = (member: MonsterView): MonsterView =>
  member.status === 'Asleep' ? { ...member, status: 'Ok' } : member

type GroupView = MonstersView['groups'][number]
/** 移動画面でかけた弱体化の、残りのターンを決める（REQ-209）。0 なら消す */
export function weakenFor(group: GroupView, change: number, remainingTurns: number): GroupView {
  const { weakened, ...rest } = group
  if (remainingTurns > 0) return { ...rest, weakened: { change, remainingTurns } }
  return weakened ? rest : group
}
/** 弱体化を、全てのグループから消す */
export const strengthen = (monsters: MonstersView): MonstersView => ({
  ...monsters,
  groups: monsters.groups.map((group) => weakenFor(group, 0, 0)),
})

/** 麻痺が、レベルに応じた確率で解ける。ROKDO のものは解けにくい（REQ-208） */
export function unfreezeGroup<Group extends MonstersView['groups'][number]>(
  group: Group,
  monsterParty: number,
  { dice, rules: { wakePercent }, tables }: Pick<Context, 'dice' | 'rules' | 'tables'>,
): Group {
  const { hp } = rowOf(tables.monsters.monsters, group.monsterId)
  const percent = Math.min(wakePercent.paralyzedMax, wakePercent.paralyzedPerLevel * hp.count)
  const members = group.members.map((member) => {
    if (member.status !== 'Paralyzed') return member
    const { stunned, ...rest } = member
    const chance = (percent / 100) * (stunned ? wakePercent.stunnedMultiplier : 1)
    return dice.chance({ kind: 'ParalysisEnds', monsterParty }, chance)
      ? { ...rest, status: 'Ok' as const }
      : member
  })
  return { ...group, members }
}
