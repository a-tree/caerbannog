import * as fc from 'fast-check'
import { mapAreas } from '../../src/domain/areas.ts'
import { createDice } from '../../src/domain/dice.ts'
import { assembleDungeon, buildDungeon, createDungeon } from '../../src/domain/generation.ts'
import { graphOf } from '../../src/domain/judgement.ts'
import type { Dungeon, Position, Scenario } from '../../src/generated/save-data.ts'
import { scenarioWith } from './dungeons.ts'
import { freeze, rules, tables } from './games.ts'
import { seeds, spread } from './seeds.ts'

// ダンジョンの生成のテストで使う、シナリオと形状

type Rules = typeof rules
export interface Changes {
  generation?: Partial<Rules['generation']>
  layout?: Partial<Rules['layout']>
  connection?: Partial<Rules['connection']>
  placement?: Partial<Rules['placement']>
  trap?: Partial<Rules['trap']>
}
function change(changes: Changes): Rules {
  return {
    ...rules,
    generation: { ...rules.generation, ...changes.generation },
    layout: { ...rules.layout, ...changes.layout },
    connection: { ...rules.connection, ...changes.connection },
    placement: { ...rules.placement, ...changes.placement },
    trap: { ...rules.trap, ...changes.trap },
  }
}
/** 宝箱の品の番号は、見本のゲーム（gameIn）の続きから付ける */
export const create = (scenario: Scenario, seed: readonly number[], changes: Changes = {}): Dungeon =>
  createDungeon(scenario, { tables, rules: change(changes), dice: createDice(seed), nextId: 2000 })
/** 1回で合格した形状だけを集める */
export const passed = (scenario: Scenario, changes: Changes = {}, samples = spread.length): Dungeon[] =>
  spread
    .slice(0, samples)
    .flatMap(
      (seed) => buildDungeon(scenario, { tables, rules: change(changes), dice: createDice(seed) }) ?? [],
    )

/** 1回だけ作り、合否を調べない。置ききれなければ undefined */
export const placeOnce = (scenario: Scenario, seed: readonly number[]): Dungeon | undefined =>
  assembleDungeon(scenario, { tables, rules, dice: createDice(seed) })

/** 浅い階でも、深い階と同じ確率で床の罠を置く */
export const trapsEverywhere: Changes = { trap: { percentPerDepth: 100 } }

/** 作り直さずに、初めから単純な形状にする */
export const simple: Changes = { generation: { maxAttempts: 0 } }

// --- シナリオ -----------------------------------------------------------------

const ELEMENTS = ['k1', 'k2', 'k3', 'k4', 'k5', 'e1', 'e2', 'e3'] as const
/** e1 が与えるので、e1 と同時に手に入る */
const GRANTED = 'k6'
const NEEDED = [...ELEMENTS, GRANTED] as const

/**
 * 途中まで進んだものも含む、いろいろなシナリオ。MALOR で条件を飛び越せるので、
 * 前の条件に必要な品を持たずに、後の条件に必要な品を持っていることもある
 */
export const scenarios = fc
  .record({
    floorCount: fc.integer({ min: 1, max: 10 }),
    requires: fc.array(fc.uniqueArray(fc.constantFrom(...NEEDED), { minLength: 1, maxLength: 3 }), {
      maxLength: rules.generation.maxConditions,
    }),
    goal: fc.uniqueArray(fc.constantFrom(...NEEDED), { maxLength: 2 }),
    owned: fc.uniqueArray(fc.constantFrom(...ELEMENTS)),
    achieved: fc.boolean(),
    warps: fc.integer({ min: 0, max: rules.limits.warpSlots }),
    /** 収集品ごとの、もう拾ったか。全て拾うと目的を果たすので、1つ目は必ず残す */
    taken: fc.array(fc.boolean(), { maxLength: 8 }),
  })
  .map(({ floorCount, requires, goal, owned, achieved, warps, taken }): Scenario => {
    // INV-37: 条件は、階の間の数まで
    const conditions = Object.fromEntries(
      requires.slice(0, floorCount - 1).map((ids, i) => [`c${i + 1}`, ids]),
    )
    const scenario = scenarioWith(conditions, { goal, grants: { e1: [GRANTED] } })
    const has = new Set<string>([...owned, ...(owned.includes('e1') ? [GRANTED] : [])])
    const done = new Set(
      scenario.conditions
        .filter((c) => achieved && c.requires.every((id) => has.has(id)))
        .map(({ id }) => id),
    )
    const used = new Set(scenario.conditions.filter(({ id }) => done.has(id)).flatMap((c) => c.requires))
    return freeze({
      ...scenario,
      floorCount,
      keyItems: scenario.keyItems.map((item) => ({
        ...item,
        state: used.has(item.id) ? 'Used' : has.has(item.id) ? 'Held' : 'NotFound',
      })),
      collectionItems: taken.map((isTaken, i) => ({
        ...{ id: `i${i + 1}`, definitionId: 'herb', taken: isTaken && i > 0 },
      })),
      events: scenario.events.map((event) => ({ ...event, occurred: has.has(event.id) })),
      conditions: scenario.conditions.map((c) => ({ ...c, achieved: done.has(c.id) })),
      warpDestinations: Array.from({ length: warps }, (_, i) => ({
        id: `w${i + 1}`,
        definitionId: 'moon-altar',
        registered: i % 2 === 0,
      })),
    } satisfies Scenario)
  })

/** 初めの状態の、条件が4つのシナリオ。どの条件にも、そこで初めて要る品がある */
export const chain: Scenario = freeze({
  ...scenarioWith({ c1: ['k1'], c2: ['k2', 'e1'], c3: ['k1', 'k3'], c4: ['e2', 'k4'] }, { goal: ['k5'] }),
  floorCount: 7,
  warpDestinations: [{ id: 'w1', definitionId: 'moon-altar', registered: false }],
})
export const CONDITIONS = chain.conditions.map(({ id }) => id)

/** 条件が4つの形状の見本。作るのに時間がかかるので、使い回す */
export const samples = passed(chain)

export async function always(
  check: (dungeon: Dungeon, scenario: Scenario) => void,
  changes: Changes = {},
): Promise<void> {
  await fc.assert(
    fc.property(scenarios, seeds, (scenario, seed) => {
      check(create(scenario, seed, changes), scenario)
    }),
  )
}

// --- 形状を調べる -------------------------------------------------------------

export const key = ({ depth, x, y }: Position) => `${depth}:${x},${y}`
/** 条件の付いたドアと階段 */
export const gatesOf = ({ floors }: Dungeon) =>
  floors.flatMap(({ depth, doors, stairs }) => [
    ...doors.map(({ x, y, conditionId }) => ({ kind: 'Door', at: { depth, x, y }, conditionId })),
    ...stairs.map(({ x, y, direction, conditionId }) => ({
      kind: direction,
      at: { depth, x, y },
      conditionId,
    })),
  ])
export const placesOf = ({ floors }: Dungeon) =>
  new Map(
    floors.flatMap(({ depth, keyItems, collectionItems, oneTimeEvents }) => [
      ...collectionItems.map(({ x, y, collectionItemId }) => [collectionItemId, { depth, x, y }] as const),
      ...keyItems.map(({ x, y, keyItemId }) => [keyItemId, { depth, x, y }] as const),
      ...oneTimeEvents.map(({ x, y, eventId }) => [eventId, { depth, x, y }] as const),
    ]),
  )
export const townWarpsOf = ({ floors }: Dungeon) =>
  floors.flatMap(({ depth, repeatableEvents }) =>
    repeatableEvents.filter(({ effect }) => effect === 'TownWarp').map(({ x, y }) => ({ depth, x, y })),
  )
/** 閉じた条件を通らずに、入口から歩いて行ける所か。エレベーターと落とし穴も使わない */
export function walkable(dungeon: Dungeon, scenario: Scenario, closed: readonly string[]) {
  const areas = mapAreas(dungeon)
  const { edges, entrance } = graphOf(dungeon, scenario, areas)
  const shut = new Set(closed.map((id) => scenario.conditions.findIndex((c) => c.id === id)))
  const walks = edges.filter(
    ({ kind, condition }) =>
      kind !== 'Elevator' && kind !== 'Pitfall' && (condition === null || !shut.has(condition)),
  )
  const exits = Map.groupBy(walks, ({ from }) => from)
  const reached = new Set([entrance])
  for (const node of reached) for (const { to } of exits.get(node) ?? []) reached.add(to)
  return (position: Position) => reached.has(areas.at(position) ?? -1)
}
