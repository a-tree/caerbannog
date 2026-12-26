import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { knownConditions } from '../../src/domain/conditions.ts'
import { createDice } from '../../src/domain/dice.ts'
import type { Game } from '../../src/domain/game.ts'
import { createDungeon } from '../../src/domain/generation.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { createScenario } from '../../src/domain/scenario.ts'
import { execute, type Command, type Context, type GameEvent } from '../../src/domain/turn.ts'
import realParts from '../../src/data/t14-scenario-parts.json' with { type: 'json' }
import { rowOf } from '../../src/domain/tables.ts'
import type { ScenarioParts } from '../../src/generated/t14-scenario-parts.ts'
import type { Dungeon, Scenario } from '../../src/generated/save-data.ts'
import { lock, putEvent, putKeyItem, scenarioWith } from './dungeons.ts'
import { gameIn, MODES, noDice, rules, tables } from './games.ts'
import { accepted, expectRejected } from './operate.ts'
import { seeds, spread } from './seeds.ts'
import { monster, walkIn, type Parts } from './walks.ts'

const START: Command = { type: 'StartScenario' }
const abandon = (confirmed: boolean): Command => ({ type: 'AbandonScenario', confirmed })
const make = (seed: readonly number[], changes: Partial<Pick<Context, 'rules' | 'tables'>> = {}): Scenario =>
  createScenario({ rules, tables, ...changes, dice: createDice(seed) })
const odds = (changes: Partial<typeof rules.scenario>) => ({
  rules: { ...rules, scenario: { ...rules.scenario, ...changes } },
})

describe('REQ-103: シナリオの生成', () => {
  test('REQ-25: 数が決めた範囲に収まり、初めの状態で、同じ部品を2度使わない', async () => {
    await fc.assert(
      fc.property(seeds, (seed) => {
        const scenario = make(seed)
        const { floorCount, conditions, warpDestinations, keyItems, events, goal } = scenario
        const { minConditions, maxConditions, minWarps, maxWarps } = rules.scenario
        const between = (value: number, min: number, max: number) => {
          expect(value).toBeGreaterThanOrEqual(min)
          expect(value).toBeLessThanOrEqual(max)
        }
        between(floorCount, rules.floor.minCount, rules.floor.maxCount)
        between(conditions.length, minConditions, maxConditions)
        between(warpDestinations.length, minWarps, maxWarps)
        expect(scenario).toMatchObject({ status: 'Active', goal: { boss: null } })
        const { treasure } = rowOf(tables.scenarioParts.goals, goal.definitionId)
        expect(goal.treasure).toEqual(treasure === null ? null : { definitionId: treasure, taken: false })
        expect(keyItems.every(({ state }) => state === 'NotFound')).toBe(true)
        expect(events.some(({ occurred }) => occurred)).toBe(false)
        expect(conditions.some(({ achieved }) => achieved)).toBe(false)
        const used = [...keyItems, ...events, ...warpDestinations].map(({ definitionId }) => definitionId)
        expect(new Set(used).size).toBe(used.length)
      }),
    )
  })
  test('REQ-29: どの条件にも、そこで初めて要るものがあり、集めた品とイベントは全て使う', async () => {
    await fc.assert(
      fc.property(seeds, (seed) => {
        const { conditions, goal, keyItems, events } = make(seed)
        const seen = new Set<string>()
        for (const { requires } of conditions) {
          expect(new Set(requires).size).toBe(requires.length)
          expect(requires.some((id) => !seen.has(id))).toBe(true)
          for (const id of requires) seen.add(id)
        }
        for (const id of goal.requires) seen.add(id)
        // 品を渡すイベントは、渡した品の方が要る
        const all = [...keyItems, ...events.filter(({ grants }) => grants.length === 0)].map(({ id }) => id)
        expect([...seen].sort()).toEqual(all.sort())
      }),
    )
  })
  test('INV-08〜10, 24: 本物の T-14 から作ったシナリオで、不変条件を満たす形状ができる', async () => {
    await fc.assert(
      fc.property(seeds, (seed) => {
        const before = { ...gameIn('Town'), scenario: null, dungeon: null }
        const using = { rules, tables: { ...tables, scenarioParts: realParts as ScenarioParts } }
        const { game } = accept(execute(before, START, { ...using, dice: createDice(seed), createDungeon }))
        expect(findViolations(game, using)).toEqual([])
      }),
      { numRuns: 30 },
    )
  })
  test('品を渡すイベント、品の使い回し、目的だけに要るものも出てくる', () => {
    const all = spread.map((seed) => make(seed))
    expect(all.some(({ events }) => events.some(({ grants }) => grants.length === 1))).toBe(true)
    expect(all.some(({ events }) => events.some(({ grants }) => grants.length === 0))).toBe(true)
    expect(
      all.some(({ conditions }) => {
        const ids = conditions.flatMap(({ requires }) => requires)
        return new Set(ids).size < ids.length
      }),
    ).toBe(true)
    expect(new Set(all.map(({ goal }) => goal.requires.length))).toEqual(new Set([0, 1]))
    expect(new Set(all.map(({ goal }) => goal.definitionId)).size).toBe(tables.scenarioParts.goals.length)
  })
  test('数は範囲の全ての値になり、T-14 のどの行も選ばれる。最初に要るものは、品のこともイベントのこともある', () => {
    const all = spread.map((seed) => make(seed))
    const range = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i)
    const values = (of: (scenario: Scenario) => number) => [...new Set(all.map(of))].sort((a, b) => a - b)
    const { minConditions, maxConditions, minWarps, maxWarps } = rules.scenario
    expect(values((s) => s.floorCount)).toEqual(range(rules.floor.minCount, rules.floor.maxCount))
    expect(values((s) => s.conditions.length)).toEqual(range(minConditions, maxConditions))
    expect(values((s) => s.warpDestinations.length)).toEqual(range(minWarps, maxWarps))
    /** 初めに選ばれた行 */
    const firsts = (rows: (scenario: Scenario) => readonly { definitionId: string }[]) =>
      new Set(all.flatMap((s) => rows(s)[0]?.definitionId ?? []))
    const { keyItems, events, warpDestinations } = tables.scenarioParts
    expect(firsts((s) => s.keyItems).size).toBe(keyItems.length)
    expect(firsts((s) => s.events).size).toBe(events.length)
    expect(firsts((s) => s.warpDestinations).size).toBe(warpDestinations.length)
    const kinds = all.map((s) => s.conditions[0]?.requires[0]?.charAt(0))
    expect(new Set(kinds)).toEqual(new Set(['k', 'e']))
  })
  test('要るものの数は、上限を超えない', () => {
    const most = odds({ minConditions: 4, extraPartPercent: 100, reusePercent: 0, goalPartPercent: 100 })
    for (const seed of spread) {
      const { conditions, goal } = make(seed, most)
      const needed = new Set([...conditions, goal].flatMap(({ requires }) => requires))
      expect(needed.size).toBe(rules.generation.maxElements)
    }
  })
  test('T-14 の行を減らしても作れる。足りない分は、条件を減らす', () => {
    const [item] = tables.scenarioParts.keyItems
    if (!item) throw new Error('キーアイテムがない')
    const few = { ...tables.scenarioParts, keyItems: [item], events: [], warpDestinations: [] }
    const scenario = make([1, 2, 3, 4], {
      ...odds({ minConditions: 4 }),
      tables: { ...tables, scenarioParts: few },
    })
    expect(scenario).toMatchObject({ conditions: [{ id: 'c1', requires: ['k1'] }], warpDestinations: [] })
    expect(scenario.conditions).toHaveLength(1)
  })
})
const accept = (result: ReturnType<typeof execute>) => {
  if (result.type === 'Rejected') throw new Error(result.reason)
  return result
}

describe('REQ-106, 145: シナリオを始める', () => {
  const start = (before: Game) => {
    const { dungeon } = gameIn('Town')
    if (!dungeon) throw new Error('見本に形状がない')
    const context = {
      rules,
      tables,
      dice: createDice([1, 2, 3, 4]),
      createDungeon: () => structuredClone(dungeon) as Dungeon,
    }
    return { result: accept(execute(before, START, context)), dungeon }
  }
  test('前のシナリオの品とワープ先が消え、形状ができる。名簿、パーティ、お金、turn は変わらない', () => {
    for (const status of ['Completed', 'Abandoned'] as const) {
      const before = gameIn('Town', ({ scenario }) => {
        if (!scenario) throw new Error('見本にシナリオがない')
        scenario.status = status
        scenario.keyItems.forEach((item) => (item.state = 'Held'))
        scenario.warpDestinations.forEach((warp) => (warp.registered = true))
      })
      const { result, dungeon } = start(before)
      const { scenario, ...rest } = result.game
      expect(rest).toEqual({ ...before, scenario: undefined, dungeon })
      expect(scenario?.status).toBe('Active')
      expect(scenario?.keyItems.every(({ state }) => state === 'NotFound')).toBe(true)
      expect(scenario?.warpDestinations.some(({ registered }) => registered)).toBe(false)
    }
  })
  test('進行中なら拒否する。街でなければ使えない', () => {
    expectRejected(gameIn('Town'), START, 'ScenarioActive')
    for (const mode of MODES.filter((m) => m !== 'Town')) expectRejected(gameIn(mode), START, 'WrongMode')
  })
})

describe('REQ-144: シナリオの中断', () => {
  test('確認すると中断になり、ほかは変わらない。ダンジョンには入れず、新しく始められる', () => {
    const before = gameIn('Town')
    const after = accepted(before, abandon(true))
    expect(after).toEqual({ ...before, scenario: { ...before.scenario, status: 'Abandoned' } })
    expectRejected(after, { type: 'EnterDungeon' }, 'NoActiveScenario')
    expectRejected(after, abandon(true), 'NoActiveScenario')
  })
  test('確認していないか、進行中のシナリオがないか、街でなければ拒否する', () => {
    expectRejected(gameIn('Town'), abandon(false), 'NeedsConfirmation')
    expectRejected({ ...gameIn('Town'), scenario: null, dungeon: null }, abandon(true), 'NoActiveScenario')
    for (const mode of MODES.filter((m) => m !== 'Town'))
      expectRejected(gameIn(mode), abandon(true), 'WrongMode')
  })
})

describe('REQ-187: 目的の場所に着く', () => {
  const ROWS = ['-------', '|<@.>.|', '-------']
  const SPOT = { depth: 1, x: 3, y: 1 }
  const STEP: Command = { type: 'Move', direction: 'Right', pickUp: true }
  const arrive = (scenario: Scenario, edit: (parts: Parts) => void = () => undefined) =>
    walkIn(
      ROWS,
      (parts) => {
        parts.dungeon.goalAt = SPOT
        edit(parts)
      },
      { scenario },
    ).game
  const needing = (state: 'NotFound' | 'Held' | 'Used'): Scenario => {
    const scenario = scenarioWith({}, { goal: ['k1'] })
    scenario.keyItems.forEach((item) => (item.state = state))
    return scenario
  }
  const ELSEWHERE = { depth: 1, x: 5, y: 1 }

  test('必要なものが揃っていれば GoalMet になり、宝を手に入れる。街に戻るまで達成にはならない', () => {
    for (const state of ['Held', 'Used'] as const) {
      const scenario = needing(state)
      scenario.goal.treasure = { definitionId: 'temple-relic', taken: false }
      const after = accepted(arrive(scenario), STEP, noDice, {}, [{ type: 'GoalFulfilled' }])
      expect(after.scenario).toEqual({
        ...scenario,
        status: 'GoalMet',
        goal: { ...scenario.goal, treasure: { definitionId: 'temple-relic', taken: true } },
      })
    }
  })
  test('足りなければ、知らせるだけで果たしたことにならない', () => {
    const game = arrive(needing('NotFound'), ({ dungeon }) => {
      putKeyItem(dungeon, ELSEWHERE, 'k1')
    })
    const after = accepted(game, STEP, noDice, {}, [{ type: 'GoalIncomplete' }])
    expect(after.scenario).toEqual(game.scenario)
  })
  test('そのマスのイベントで揃えば、続けて果たす', () => {
    const scenario = scenarioWith({}, { goal: ['e1'] })
    const game = arrive(scenario, ({ dungeon }) => {
      putEvent(dungeon, SPOT, 'e1')
    })
    const events: GameEvent[] = [{ type: 'OneTimeEventOccurred', event: 'e1' }, { type: 'GoalFulfilled' }]
    expect(accepted(game, STEP, noDice, {}, events).scenario?.status).toBe('GoalMet')
  })
  test('ボスのいる目的は、着いただけでは果たしたことにならない', () => {
    const scenario = scenarioWith({})
    scenario.goal.boss = { monsterId: 'rabbit', defeated: false }
    const game = arrive(scenario, ({ floor }) => {
      floor.monsters = [{ ...monster(1600, 5, 1), letter: 'R', boss: true }]
    })
    expect(accepted(game, STEP).scenario).toEqual(scenario)
  })
  test('果たした後は、もう起きない', () => {
    const scenario = { ...scenarioWith({}), status: 'GoalMet' as const }
    expect(accepted(arrive(scenario), STEP).scenario).toEqual(scenario)
  })
  test('ほかの階の同じ位置では起きない', () => {
    const game = arrive(scenarioWith({}), ({ dungeon }) => (dungeon.goalAt = { ...SPOT, depth: 5, x: 2 }))
    expect(accepted(game, STEP).scenario?.status).toBe('Active')
  })
})

describe('見つけた通行条件', () => {
  const ROWS = ['-------', '|<@+.>|', '-------']
  const known = (edit: (parts: Parts) => void) => {
    const scenario = scenarioWith({ c1: ['k1'], c2: ['k1'] })
    return [
      ...knownConditions(
        walkIn(
          ROWS,
          (parts) => {
            lock(parts.dungeon, { depth: 1, x: 3, y: 1 }, 'c1')
            putKeyItem(parts.dungeon, { depth: 1, x: 2, y: 1 }, 'k1')
            edit(parts)
          },
          { scenario },
        ).game,
      ),
    ]
  }
  const see = ({ floor }: Parts) => (floor.explored = floor.explored.map((row) => '1'.repeat(row.length)))
  test('見たことのあるドアの条件だけが分かる。見つけていない隠しドアは明かさない', () => {
    expect(known(() => undefined)).toEqual([])
    expect(known(see)).toEqual(['c1'])
    expect(
      known((parts) => {
        see(parts)
        parts.floor.doors.forEach((door) => (door.hidden = true))
      }),
    ).toEqual([])
  })
  test('REQ-95: DUMAPIC の地図で知っただけのドアとエレベーターの条件は、まだ分からない', () => {
    const stops = [
      { position: { depth: 1, x: 4, y: 1 }, conditionId: null },
      { position: { depth: 3, x: 1, y: 1 }, conditionId: 'c2' },
    ]
    expect(
      known(({ floor, dungeon }) => {
        dungeon.elevators = [{ stops }]
        floor.explored = floor.explored.map((row) => '2'.repeat(row.length))
      }),
    ).toEqual([])
  })
  test('エレベーターは、どこかの階で見れば、止まる全ての階の条件が分かる', () => {
    const stops = [
      { position: { depth: 1, x: 4, y: 1 }, conditionId: null },
      { position: { depth: 3, x: 1, y: 1 }, conditionId: 'c2' },
    ]
    expect(known(({ dungeon }) => (dungeon.elevators = [{ stops }]))).toEqual([])
    expect(
      known((parts) => {
        parts.dungeon.elevators = [{ stops }]
        see(parts)
      }).sort(),
    ).toEqual(['c1', 'c2'])
  })
  test('達成したものは、形状を作り直した後も分かる', () => {
    expect(
      known(({ scenario }) => {
        scenario.conditions.forEach((c) => (c.achieved = c.id === 'c2'))
      }),
    ).toEqual(['c2'])
  })
})
