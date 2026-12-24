import { describe, expect, test } from 'vitest'
import type { Game } from '../../src/domain/game.ts'
import type { Command } from '../../src/domain/turn.ts'
import { character } from '../schema/sample.ts'
import { gameIn, MODES, withPhase } from './games.ts'
import { accepted, expectRejected } from './operate.ts'

// 並べ替え（Issue #50）

/** パーティが [3, 1, 2] で、4人目は名簿にいるだけ */
const lineup = (mode: 'Town' | 'Camp'): Game =>
  gameIn(mode, (g) => {
    g.roster.push(
      character(2, '2人目'),
      { ...character(3, '3人目'), status: 'Dead', hp: 0 },
      character(4, '4人目'),
    )
    g.party.members = [3, 1, 2]
  })
const reorder = (...members: number[]): Command => ({ type: 'ReorderParty', members })

describe.each(['Town', 'Camp'] as const)('REQ-190: %s での並べ替え', (mode) => {
  test('指示した順になり、並び順のほかは何も変わらない。行動可能でない者も動かせる', () => {
    const before = lineup(mode)
    expect(accepted(before, reorder(1, 2, 3))).toEqual({
      ...before,
      party: { ...before.party, members: [1, 2, 3] },
    })
  })
  test('今と同じ順でもよい', () => {
    const before = lineup(mode)
    expect(accepted(before, reorder(3, 1, 2))).toEqual(before)
  })
  test.each([
    ['足りない', [1, 2]],
    ['空', []],
    ['重複', [1, 1, 2]],
    ['重複して多い', [1, 2, 3, 3]],
    ['パーティにいない者が代わりに入っている', [1, 2, 4]],
    ['パーティにいない者が加わっている', [1, 2, 3, 4]],
  ])('全員を1度ずつ含まなければ拒否する: %s', (_label, members) => {
    expectRejected(lineup(mode), reorder(...members), 'InvalidOrder')
  })
  test('REQ-07: 処理の途中には使えない', () => {
    const busy = withPhase(lineup(mode), { kind: 'MonsterPhase' })
    expectRejected(busy, reorder(1, 2, 3), 'Busy')
  })
})
test.each(MODES.filter((mode) => mode !== 'Town' && mode !== 'Camp'))(
  'REQ-190: %s では並べ替えられない',
  (mode) => {
    expectRejected(gameIn(mode), reorder(1), 'WrongMode')
  },
)
