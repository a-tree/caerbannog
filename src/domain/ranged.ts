import { isGround, monsterAt, STEPS, type Cell, type Direction, type FloorView } from './cells.ts'
import type { Game } from './game.ts'
import { hasMember, isAwake, provoke, pursue, uncharm, type MonstersView } from './pursuit.ts'
import { accept, type Accepted, type Context } from './result.ts'
import { giveRewards, recordFallen } from './reward.ts'
import { defeatBoss } from './scenario.ts'

// 遠隔攻撃（REQ-63〜76）に共通の、道筋と、受けた相手の反応と、全滅。射撃は shooting.ts、呪文は fieldSpells.ts

/** 弾か呪文が飛んだ先。最初に当たるモンスターパーティか、いなければ射程の端か、壁やドアの手前 */
export interface Flight {
  readonly landsAt: Cell
  readonly target: MonstersView | undefined
}

/** まっすぐ飛ばす。視線（REQ-186）と同じく、壁とドアだけに遮られ、角の間は通る。開いたドアのマスにいる相手には当たる */
export function fly(floor: FloorView, from: Cell, direction: Direction, range: number): Flight {
  const { dx, dy } = STEPS[direction]
  let landsAt = { x: from.x, y: from.y }
  for (let i = 1; i <= range; i++) {
    const cell = { x: from.x + dx * i, y: from.y + dy * i }
    const target = monsterAt(floor, cell)
    if (target) return { landsAt: cell, target }
    if (!isGround(floor, cell)) break
    landsAt = cell
  }
  return { landsAt, target: undefined }
}

/** 倒した者を除く。誰も残らなければ undefined */
export function survivorsOf(party: MonstersView): MonstersView | undefined {
  const groups = party.groups
    .map((group) => ({ ...group, members: group.members.filter(({ hp }) => hp > 0) }))
    .filter(({ members }) => members.length > 0)
  return groups.length === 0 ? undefined : { ...party, groups }
}

/** 攻撃した者を追わせる（REQ-76）。追うのをやめるまで、退魔も効かない（REQ-241）。from は、パーティのいるマス */
export const chase = (party: MonstersView, from: Cell): MonstersView => ({
  ...provoke(pursue(uncharm(party), from)),
  friendly: false,
})

/** 攻撃で、新しく気づかれたか（REQ-75）。攻撃の前から追われていたか、起きている者がいなければ false */
export const hasNoticed = (before: MonstersView, after: MonstersView | undefined): boolean =>
  before.mode !== 'Hostile' && after?.mode === 'Hostile' && hasMember(after, isAwake)

/** 全滅させた組の報酬を出す（REQ-73）。ボスのいる組があれば、目的を果たす（REQ-143） */
export function clearParties(game: Game, parties: readonly MonstersView[], context: Context): Accepted {
  const rewarded = giveRewards(
    game,
    parties.map((party) => recordFallen(game, party)),
    context,
  )
  if (!parties.some(({ boss }) => boss)) return rewarded
  const defeated = defeatBoss(rewarded.game)
  return accept(defeated.game, [...rewarded.events, ...defeated.events])
}
