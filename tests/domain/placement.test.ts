import { describe, expect, test } from 'vitest'
import type { Dungeon, Position, Scenario } from '../../src/generated/save-data.ts'
import {
  always,
  chain,
  CONDITIONS,
  create,
  gatesOf,
  passed,
  placeOnce,
  samples,
  placesOf,
  simple,
  townWarpsOf,
  trapsEverywhere,
  walkable,
  type Changes,
} from './generated.ts'
import { mapAreas } from '../../src/domain/areas.ts'
import { scenarioWith } from './dungeons.ts'
import { rules, tables } from './games.ts'
import { spread } from './seeds.ts'

describe('通行条件（Issue #32 の決定）', () => {
  test('目的の場所は最下階にある', async () => {
    await always((dungeon, { floorCount }) => {
      expect(dungeon.goalAt.depth).toBe(floorCount)
    })
  })

  test('どの条件も、下り階段かドアに付く。上り階段には付かない', async () => {
    await always((dungeon, { conditions }) => {
      const gates = gatesOf(dungeon).filter(({ conditionId }) => conditionId !== null)
      expect(new Set(gates.map(({ conditionId }) => conditionId))).toEqual(
        new Set(conditions.map(({ id }) => id)),
      )
      expect(gates.filter(({ kind }) => kind === 'Up')).toEqual([])
    })
  })

  test('並び順に、全ての条件を通らないと、目的の場所へ歩いて行けない', async () => {
    await always((dungeon, scenario) => {
      scenario.conditions.forEach(({ id }, i) => {
        const canWalk = walkable(dungeon, scenario, [id])
        expect(canWalk(dungeon.goalAt)).toBe(false)
        const later = new Set<string | null>(scenario.conditions.slice(i + 1).map((c) => c.id))
        for (const { kind, at, conditionId } of gatesOf(dungeon)) {
          if (!later.has(conditionId)) continue
          // 階段はそのマスまで、ドアはその手前までも行けない
          const near = [at, ...(kind === 'Door' ? around(at) : [])]
          expect(near.filter(canWalk)).toEqual([])
        }
      })
    })
  })
  const around = ({ depth, x, y }: Position): Position[] => [
    { depth, x: x + 1, y },
    { depth, x: x - 1, y },
    { depth, x, y: y + 1 },
    { depth, x, y: y - 1 },
  ]

  test('目的だけに必要な品、ワープ先、その登録イベントは、最後の条件の手前にある', () => {
    for (const dungeon of samples) {
      const registrations = dungeon.floors.flatMap(({ depth, repeatableEvents }) =>
        repeatableEvents
          .filter(({ effect }) => effect === 'WarpRegistration')
          .map(({ x, y }) => ({ depth, x, y })),
      )
      const spots = [
        ...chain.goal.requires.flatMap((id) => placesOf(dungeon).get(id) ?? []),
        ...dungeon.warpPoints.map(({ position }) => position),
        ...registrations,
      ]
      expect(spots).toHaveLength(3)
      expect(spots.every(walkable(dungeon, chain, ['c4']))).toBe(true)
    }
  })

  test.each<[string, Changes]>([
    ['既定の数値', {}],
    ['単純な形状', simple],
  ])('必要な品の少なくとも1つは、直前の条件の先にある（%s）', (_, changes) => {
    for (const seed of spread.slice(0, 100)) {
      const dungeon = create(chain, seed, changes)
      const places = placesOf(dungeon)
      chain.conditions.forEach(({ requires }, i) => {
        const before = chain.conditions[i - 1]
        if (!before) return
        const canWalk = walkable(dungeon, chain, [before.id])
        const sites = requires.flatMap((id) => places.get(id) ?? [])
        expect(sites.some((site) => !canWalk(site))).toBe(true)
      })
    }
  })

  test('途中の条件は、下り階段にもドアにも付く。最後の条件は、ほとんどが目的の部屋のドアに付く', () => {
    const all = samples
    const kindsOf = (id: string) => {
      const kinds = all.map((dungeon) => gatesOf(dungeon).find((gate) => gate.conditionId === id)?.kind)
      return kinds.filter((kind) => kind === 'Door').length / kinds.length
    }
    for (const id of CONDITIONS.slice(0, -1)) {
      expect(kindsOf(id)).toBeGreaterThan(0.2)
      expect(kindsOf(id)).toBeLessThan(0.8)
    }
    expect(kindsOf('c4')).toBeGreaterThan(0.7)
  })

  test('途中の条件のある階は、形状ごとに変わる', () => {
    const depths = samples.map(
      (dungeon) => gatesOf(dungeon).find(({ conditionId }) => conditionId === 'c1')?.at.depth,
    )
    expect(new Set(depths).size).toBeGreaterThanOrEqual(3)
  })
})

describe('エレベーター（Issue #32 の決定）', () => {
  const stopsOf = (dungeon: Dungeon) => dungeon.elevators.flatMap(({ stops }) => stops)

  test('条件の先の階には、そこまでの最後の条件が付き、手前の階には付かない', () => {
    for (const dungeon of samples) {
      for (const { position, conditionId } of stopsOf(dungeon)) {
        const passes = CONDITIONS.filter((id) => !walkable(dungeon, chain, [id])(position))
        expect(conditionId).toBe(passes.at(-1) ?? null)
      }
    }
  })

  /** 1回ずつ作った形状の、止まる階ごとの、通る条件の番号と、付いた条件 */
  const stopsWith = (scenario: Scenario) =>
    spread.slice(0, 100).flatMap((seed) => {
      const dungeon = placeOnce(scenario, seed)
      if (!dungeon) throw new Error('置ききれない')
      const canWalk = scenario.conditions.map(({ id }) => walkable(dungeon, scenario, [id]))
      return stopsOf(dungeon).map(({ position, conditionId }) => ({
        stage: canWalk.filter((canReach) => !canReach(position)).length,
        conditionId,
      }))
    })
  /** 段階ごとに、付いた条件の種類 */
  const conditionsByStage = (scenario: Scenario) =>
    Object.fromEntries(
      [...Map.groupBy(stopsWith(scenario), ({ stage }) => stage)].map(([stage, stops]) => [
        stage,
        [...new Set(stops.map(({ conditionId }) => conditionId))],
      ]),
    )
  const three = scenarioWith({ c1: ['k1'], c2: ['k2'], c3: ['k3'] })

  test('後の条件だけが揃っていても、前の揃っていない条件が付く', () => {
    const held = three.keyItems.map((item) => (item.id === 'k2' ? { ...item, state: 'Held' as const } : item))
    // c2 の先（段階2）にも、揃っていない c1 が付く
    expect(conditionsByStage({ ...three, floorCount: 7, keyItems: held })).toEqual({
      0: [null],
      1: ['c1'],
      2: ['c1'],
      3: ['c3'],
    })
  })

  test('REQ-124: 必要な品が前の条件と同じなら、その先の階には止めない', () => {
    const shared = scenarioWith({ c1: ['k1', 'k2'], c2: ['k2'], c3: ['k3'] })
    expect(conditionsByStage({ ...shared, floorCount: 7 })).toEqual({ 0: [null], 1: ['c1'], 3: ['c3'] })
  })

  test('初めから乗れるものも、最下階まで行けるものもある。どれも2つ以上の階に止まる', () => {
    const elevators = samples.flatMap((dungeon) => dungeon.elevators)
    const isOpen = ({ stops }: (typeof elevators)[number]) =>
      stops.filter(({ conditionId }) => conditionId === null).length >= 2
    expect(elevators.some(isOpen)).toBe(true)
    expect(elevators.some(({ stops }) => stops.some(({ position }) => position.depth === 7))).toBe(true)
    expect(elevators.every(({ stops }) => stops.length >= 2)).toBe(true)
  })
})

describe('街へのワープ地点（Issue #32 の決定）', () => {
  test('下半分の階だけに、1つまで置く', async () => {
    await always(
      (dungeon, { floorCount }) => {
        const depths = townWarpsOf(dungeon).map(({ depth }) => depth)
        expect(new Set(depths).size).toBe(depths.length)
        for (const depth of depths) expect(depth).toBeGreaterThan(floorCount / 2)
      },
      { placement: { townWarpPercent: 100 } },
    )
  })

  test('確率のとおりの割合で置く', () => {
    const rate = (townWarpPercent: number, samples: number) => {
      const all = passed(chain, { placement: { townWarpPercent } }, samples)
      // 7階のうち、下半分は4階
      return all.flatMap(townWarpsOf).length / (all.length * 4)
    }
    expect(rate(0, 50)).toBe(0)
    expect(rate(25, 300)).toBeCloseTo(0.25, 1)
    expect(rate(100, 50)).toBeGreaterThan(0.95)
  })
})

describe('落とし穴のほかの床の罠', () => {
  const trapsOf = (dungeons: readonly Dungeon[]) =>
    dungeons.flatMap(({ floors }) =>
      floors.map(({ depth, traps }) => ({ depth, traps: traps.filter(({ dropsTo }) => !dropsTo) })),
    )
  test('隠れた状態で置き、数は 0 から、深いほど増える上限まで', () => {
    const { maxTraps, depthPerTrap } = rules.placement
    const all = trapsOf(samples)
    for (const { traps } of all) expect(traps.every(({ state }) => state === 'Hidden')).toBe(true)
    for (let depth = 1; depth <= chain.floorCount; depth++) {
      const counts = all.filter((floor) => floor.depth === depth).map(({ traps }) => traps.length)
      expect(Math.min(...counts), `${depth} 階`).toBe(0)
      expect(Math.max(...counts), `${depth} 階`).toBe(maxTraps + Math.floor(depth / depthPerTrap))
    }
  })
  test('T-10 の、落とし穴のほかの全ての種類を置く', () => {
    const placed = new Set(trapsOf(samples).flatMap(({ traps }) => traps.map(({ trapType }) => trapType)))
    const listed = tables.traps.floorTraps.filter(({ effect }) => effect !== 'Fall').map(({ id }) => id)
    expect([...placed].sort()).toEqual([...listed].sort())
  })
  test('INV-08, 24: テレポーターは、ドアの前になく、通れないとみなしても階が分かれない', () => {
    let count = 0
    for (const dungeon of samples) {
      const walled = structuredClone(dungeon)
      for (const { terrain, traps, doors } of walled.floors) {
        for (const { x, y } of traps.filter(({ trapType }) => trapType === 'teleporter')) {
          count++
          expect(doors.some((door) => Math.abs(door.x - x) + Math.abs(door.y - y) === 1)).toBe(false)
          const row = terrain[y] ?? ''
          terrain[y] = `${row.slice(0, x)}-${row.slice(x + 1)}`
        }
      }
      const areas = (shape: Dungeon) => mapAreas(shape).kindOf.filter((kind) => kind === 'Area').length
      expect(areas(walled)).toBe(areas(dungeon))
    }
    expect(count).toBeGreaterThan(50)
  })
  test('浅い階ほど、置かない階が多い（Issue #139）', () => {
    const atMostOne = { placement: { maxTraps: 1, depthPerTrap: 100 } }
    const rateIn = (changes: Changes) => {
      const all = trapsOf(passed(chain, { ...atMostOne, ...changes }, 100))
      return (depth: number) => {
        const floors = all.filter((floor) => floor.depth === depth)
        return floors.filter(({ traps }) => traps.length > 0).length / floors.length
      }
    }
    // 0個か1個を等しく選ぶので、減らさなければ半分の階に置く
    const reduced = rateIn({ trap: { percentPerDepth: 25 } })
    expect(reduced(1)).toBeGreaterThan(0)
    expect(reduced(1)).toBeLessThan(reduced(4))
    expect(reduced(1)).toBeLessThan(rateIn(trapsEverywhere)(1))
  })
  test('確率を 0% にすれば、どの階にも置かない', () => {
    const none = passed(chain, { trap: { percentPerDepth: 0 } }, 20)
    expect(trapsOf(none).flatMap(({ traps }) => traps)).toEqual([])
  })
  test('最多を 0 にすれば、置かない', () => {
    const none = passed(chain, { placement: { maxTraps: 0, depthPerTrap: 100 } }, 20)
    expect(trapsOf(none).flatMap(({ traps }) => traps)).toEqual([])
  })
})

describe('落とし穴', () => {
  const pitsIn = (scenario: Scenario) => {
    const all = passed(scenario, { connection: { pitfallPercent: 100 }, ...trapsEverywhere }, 100)
    const between = all.flatMap(({ floors }) =>
      floors.slice(0, -1).map(({ traps }) => traps.filter(({ dropsTo }) => dropsTo).length),
    )
    return between.filter((count) => count > 0).length / between.length
  }
  test('条件がなければ、確率のとおりに掘る', () => {
    expect(pitsIn({ ...chain, conditions: [] })).toBeGreaterThan(0.99)
  })

  test('条件の先に落ちる所には掘らないが、条件をまたがない階の間には残る', () => {
    // 7階の間は6つ。そのうち3つに、途中の条件が付く
    expect(pitsIn(chain)).toBeGreaterThanOrEqual(0.5)
  })

  test('REQ-124: 落ちる先は、穴のある所より先の条件を通らない', () => {
    for (const dungeon of samples) {
      const canWalk = CONDITIONS.map((id) => walkable(dungeon, chain, [id]))
      for (const { depth, x, y, dropsTo } of dungeon.floors.flatMap((floor) =>
        floor.traps.map((trap) => ({ ...trap, depth: floor.depth })),
      )) {
        if (!dropsTo) continue
        for (const isBefore of canWalk) if (isBefore({ depth, x, y })) expect(isBefore(dropsTo)).toBe(true)
      }
    }
  })
})
