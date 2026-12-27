import type { Rules } from '../generated/rules.ts'
import type { Cell, FloorView } from './cells.ts'
import type { DeepReadonly } from './game.ts'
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

/** KATU で友好的になった印を消す */
export function uncharm(monsters: MonstersView): MonstersView {
  const { charmed, ...rest } = monsters
  return charmed ? rest : monsters
}

/** 最後に見た場所を忘れさせる */
export function forget(monsters: MonstersView): MonstersView {
  const { lastSeen, ...rest } = monsters
  return lastSeen ? rest : monsters
}

/** 遠隔攻撃か戦闘で怒らせる。追うのをやめるまで、退魔が効かない（REQ-241） */
export const provoke = (monsters: MonstersView): MonstersView => ({ ...monsters, provoked: true })
/** 追うのをやめた者から、最後に見た場所と、怒り（REQ-241）を消す */
export function calm(monsters: MonstersView): MonstersView {
  const forgotten = forget(monsters)
  const { provoked, ...rest } = forgotten
  return provoked ? rest : forgotten
}

/** 追跡をやめさせる（REQ-78, 125）。追っていなければ変わらない */
export const giveUp = (monsters: MonstersView): MonstersView =>
  monsters.mode === 'Hostile' ? { ...calm(monsters), mode: 'IdleWandering', lostSightTurns: 0 } : monsters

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

/** 妨害の呪文の効果を消す。魅了が解けた者は、動けるようになる（REQ-229） */
export function clearHindrance(member: MonsterView): MonsterView {
  const { distracted, sapped, ...rest } = member
  if (member.status !== 'Charmed' && distracted === undefined && !sapped) return member
  return { ...rest, status: rest.status === 'Charmed' ? 'Ok' : rest.status }
}
/** 気が散っているのを戻す */
export function refocus(member: MonsterView): MonsterView {
  const { distracted, ...rest } = member
  return distracted === undefined ? member : rest
}
/** 移動画面でかけた妨害の残りを、1ターン減らす。0 なら消す（REQ-229） */
export function fadeHindrance(member: MonsterView): MonsterView {
  const { distracted, sapped, ...rest } = member
  if (distracted === undefined && !sapped) return member
  return {
    ...rest,
    ...(distracted !== undefined && distracted > 1 && { distracted: distracted - 1 }),
    ...(sapped &&
      sapped.remainingTurns > 1 && {
        sapped: { ...sapped, remainingTurns: sapped.remainingTurns - 1 },
      }),
  }
}

type GroupView = MonstersView['groups'][number]
/** 移動画面でかけた弱体化の、残りのターンを決める（REQ-209）。0 なら消す */
export function weakenFor(group: GroupView, change: number, remainingTurns: number): GroupView {
  const { weakened, ...rest } = group
  if (remainingTurns > 0) return { ...rest, weakened: { change, remainingTurns } }
  return weakened ? rest : group
}
/** 移動画面でかけた、呪文を妨げる場の残りのターンを決める（REQ-229）。0 なら消す */
export function fizzleFor(group: GroupView, strength: number, remainingTurns: number): GroupView {
  const { fizzled, ...rest } = group
  if (remainingTurns > 0) return { ...rest, fizzled: { strength, remainingTurns } }
  return fizzled ? rest : group
}
/** 弱体化と場を、全てのグループから消す */
export const strengthen = (monsters: MonstersView): MonstersView => ({
  ...monsters,
  groups: monsters.groups.map((group) => fizzleFor(weakenFor(group, 0, 0), 0, 0)),
})
