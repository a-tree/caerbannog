import { describe, expect, test } from 'vitest'
import type { Game } from '../../src/domain/game.ts'
import type { Command, GameEvent } from '../../src/domain/turn.ts'
import type { Scenario } from '../../src/generated/save-data.ts'
import { commissionOf } from './commissions.ts'
import { lock, scenarioWith } from './dungeons.ts'
import { noDice } from './games.ts'
import { accepted, expectRejected } from './operate.ts'
import { floorOf, walkIn, type Parts } from './walks.ts'

// 収集の依頼（REQ-291、INV-26, 39）

const ROWS = ['--------', '|<@..>.|', '--------']
const move = (pickUp = true): Command => ({ type: 'Move', direction: 'Right', pickUp })
const PICK: Command = { type: 'PickUp' }
const found = (taken: number, total: number): GameEvent => ({
  ...{ type: 'CollectionItemFound', definitionId: 'herb', taken, total },
})
/** taken は、収集品ごとの、もう拾ったか */
const collecting = (taken: readonly boolean[], status: Scenario['status'] = 'Active'): Scenario => {
  const scenario = scenarioWith({})
  return {
    ...scenario,
    status,
    goal: { ...scenario.goal, definitionId: 'herbs' },
    collectionItems: taken.map((isTaken, i) => ({ id: `i${i + 1}`, definitionId: 'herb', taken: isTaken })),
  }
}
const start = (
  scenario: Scenario,
  at: Record<string, number>,
  edit: (parts: Parts) => void = () => undefined,
) =>
  walkIn(
    ROWS,
    (parts) => {
      for (const [id, x] of Object.entries(at))
        parts.floor.collectionItems.push({ x, y: 1, collectionItemId: id })
      edit(parts)
    },
    { scenario },
  ).game
const takenIn = ({ scenario }: Game) => scenario?.collectionItems.map(({ taken }) => taken)

describe('REQ-37, 39, 41: 収集品を拾う', () => {
  test('歩いて入ると専用枠に入り、床から消える。まだ残っていれば、依頼は続く', () => {
    const game = start(collecting([false, false]), { i1: 3, i2: 6 })
    const after = accepted(game, move(), noDice, {}, [found(1, 2)])
    expect(takenIn(after)).toEqual([true, false])
    expect(after.scenario?.status).toBe('Active')
    expect(floorOf(after).collectionItems).toEqual([{ x: 6, y: 1, collectionItemId: 'i2' }])
    expect(after.roster).toEqual(game.roster)
  })
  test('持ち物が一杯でも拾える', () => {
    const game = start(collecting([false, false]), { i1: 3, i2: 6 }, ({ first }) => {
      first.inventory = Array.from({ length: 8 }, (_, i) => ({
        item: { id: 500 + i, definitionId: 'dagger', quantity: 1, curseKnown: false },
        equipped: false,
      }))
    })
    expect(takenIn(accepted(game, move(), noDice, {}, [found(1, 2)]))).toEqual([true, false])
  })
  test('m で入れば拾わず、足元を拾うと入る', () => {
    const stepped = accepted(start(collecting([false, false]), { i1: 3, i2: 6 }), move(false))
    expect(takenIn(stepped)).toEqual([false, false])
    const ready = { ...stepped, phase: { kind: 'Input' as const } }
    expect(takenIn(accepted(ready, PICK, noDice, {}, [found(1, 2)]))).toEqual([true, false])
  })
  test('何もなければ拾えない', () => {
    expectRejected(start(collecting([false]), { i1: 6 }), PICK, 'NothingToPick')
  })
})

describe('REQ-291: 最後の収集品で、その場で目的を果たす', () => {
  const last = [found(2, 2), { type: 'GoalFulfilled' } as const]
  test('歩いて拾っても、足元から拾っても、GoalMet になる', () => {
    const walked = start(collecting([true, false]), { i2: 3 })
    expect(accepted(walked, move(), noDice, {}, last).scenario).toEqual(collecting([true, true], 'GoalMet'))
    const standing = start(collecting([true, false]), { i2: 2 })
    expect(accepted(standing, PICK, noDice, {}, last).scenario?.status).toBe('GoalMet')
  })
  test('目的の場所に着いても、果たしたことにならず、知らせもしない', () => {
    const game = start(collecting([false]), { i1: 6 }, ({ dungeon }) => {
      dungeon.goalAt = { depth: 1, x: 3, y: 1 }
    })
    expect(accepted(game, move()).scenario?.status).toBe('Active')
  })
  test('拾ったマスの階段の通行条件は、同じ操作で達成になる', () => {
    const scenario: Scenario = {
      ...collecting([false]),
      keyItems: [{ id: 'k1', definitionId: 'bronze-key', state: 'Held' }],
      conditions: [{ id: 'c1', requires: ['k1'], achieved: false }],
    }
    const game = start(scenario, { i1: 5 }, ({ save, dungeon }) => {
      save.party.position = { depth: 1, x: 4, y: 1 }
      lock(dungeon, { depth: 1, x: 5, y: 1 }, 'c1')
    })
    const after = accepted(game, move(), noDice, {}, [
      found(1, 1),
      { type: 'GoalFulfilled' },
      { type: 'ConditionAchieved', condition: 'c1' },
    ])
    expect(after.scenario).toMatchObject({ status: 'GoalMet', conditions: [{ achieved: true }] })
  })
  test('REQ-143: 果たして街に戻ると、報告待ちになる。INV-26: 収集品は持ったまま', () => {
    const commission = commissionOf('herbs', { collection: { definitionId: 'herb', count: 1 } })
    const scenario = { ...collecting([true], 'GoalMet'), commission, honors: false }
    const game = start(scenario, {}, ({ save, at }) => {
      save.party.position = at('<')
      save.commissionBoard = [commission, commissionOf('lost-ring'), commissionOf('stray-miner')]
    })
    const shape = { ...game.dungeon, markers: [] } as never
    const home = accepted(
      game,
      { type: 'UseStairs', direction: 'Up' },
      noDice,
      { createDungeon: () => shape },
      [{ type: 'ScenarioCompleted' }],
    )
    expect(home.scenario).toMatchObject({ status: 'Completed', collectionItems: [{ taken: true }] })
  })
})
