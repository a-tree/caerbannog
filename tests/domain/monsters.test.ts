import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { mapAreas } from '../../src/domain/areas.ts'
import { createDice } from '../../src/domain/dice.ts'
import { createLetterMap } from '../../src/domain/encounters.ts'
import type { Game } from '../../src/domain/game.ts'
import { createDungeon } from '../../src/domain/generation.ts'
import { returnToTown } from '../../src/domain/homecoming.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { placeMonsters } from '../../src/domain/monsters.ts'
import { rowOf } from '../../src/domain/tables.ts'
import { execute } from '../../src/domain/turn.ts'
import { visibleMonsters } from '../../src/domain/vision.ts'
import type { Dungeon, Floor, MonsterParty, Position, Scenario } from '../../src/generated/save-data.ts'
import { draw } from './dungeons.ts'
import { chain, create, passed, scenarios } from './generated.ts'
import { gameIn, noDice, queuedDice, rules, scriptedDice, tables } from './games.ts'
import { accepted } from './operate.ts'
import { seeds, spread } from './seeds.ts'
import { floorOf, monster, scenarioWithMonsters, walkIn } from './walks.ts'

const withLetters = (scenario: Scenario, seed: readonly number[]): Scenario => ({
  ...scenario,
  letterMap: createLetterMap(scenario.floorCount, { rules, tables, dice: createDice(seed) }),
})

describe('REQ-31: モンスターの配置', () => {
  test('部屋の床に、ほかの物ともドアの前とも重ならず、1つの部屋に1組まで置く。空きマスのない区画を作らない（REQ-164）', async () => {
    await fc.assert(
      fc.property(scenarios, seeds, (scenario, seed) => {
        const dungeon = create(withLetters(scenario, seed), seed)
        const areas = mapAreas(dungeon)
        const free = new Set<number>()
        for (const floor of dungeon.floors) {
          const { depth, terrain, monsters, doors, stairs, chests, traps, keyItems, oneTimeEvents } = floor
          const goals = [dungeon.goalAt].filter((goal) => goal.depth === depth)
          const things = [
            goals,
            stairs,
            chests,
            traps,
            keyItems,
            oneTimeEvents,
            floor.repeatableEvents,
          ].flat()
          for (const { x, y } of monsters) {
            expect(terrain[y]?.[x]).toBe('.')
            expect(things.some((thing) => thing.x === x && thing.y === y)).toBe(false)
            expect(doors.some((door) => Math.abs(door.x - x) + Math.abs(door.y - y) === 1)).toBe(false)
          }
          const rooms = monsters.map(({ x, y }) => areas.at({ depth, x, y }))
          expect(new Set(rooms).size).toBe(rooms.length)
          terrain.forEach((row, y) => {
            for (let x = 0; x < row.length; x++) {
              const area = areas.at({ depth, x, y })
              if (area !== undefined && !monsters.some((m) => m.x === x && m.y === y)) free.add(area)
            }
          })
        }
        expect(free.size).toBe(areas.count)
      }),
      { numRuns: 50 },
    )
  })
  test('通り道をふさがない。モンスターのマスと、通り抜けられないマスを除いても、区画が分かれない', () => {
    /** 挙げたマスを壁に変えたときの、区画の数 */
    const count = (dungeon: Dungeon, walls: (floor: Floor) => readonly { x: number; y: number }[]) =>
      mapAreas({
        floors: dungeon.floors.map((floor) => {
          const added = walls(floor)
          return {
            ...floor,
            terrain: floor.terrain.map((row, y) =>
              Array.from(row, (cell, x) => (added.some((w) => w.x === x && w.y === y) ? ' ' : cell)).join(''),
            ),
          }
        }),
      }).count
    const teleporters = ({ traps }: Floor) =>
      traps.filter(({ trapType }) => rowOf(tables.traps.floorTraps, trapType).effect === 'Teleport')
    for (const seed of spread.slice(0, 100)) {
      const dungeon = create(withLetters(chain, seed), seed)
      const without = count(dungeon, teleporters)
      expect(count(dungeon, (floor) => [...teleporters(floor), ...floor.monsters])).toBe(without)
    }
  })
  test('地下1階の入口の部屋には置かない。下の階の階段の部屋には置く（Issue #65 の決定）', () => {
    const rooms = spread.slice(0, 100).flatMap((seed) => {
      const dungeon = create(withLetters(chain, seed), seed)
      const areas = mapAreas(dungeon)
      const hasMonster = ({ depth, x, y }: Position) =>
        dungeon.floors[depth - 1]?.monsters.some(
          (m) => areas.at({ depth, x: m.x, y: m.y }) === areas.at({ depth, x, y }),
        ) ?? false
      const below = dungeon.floors[1]?.stairs.map(({ x, y }) => ({ depth: 2, x, y })) ?? []
      return [{ entrance: hasMonster(dungeon.entrance), below: below.some(hasMonster) }]
    })
    expect(rooms.some(({ entrance }) => entrance)).toBe(false)
    expect(rooms.some(({ below }) => below)).toBe(true)
  })
  test('その階の編成のとおりに、体数と HP を決める', async () => {
    await fc.assert(
      fc.property(seeds, (seed) => {
        const scenario = withLetters(chain, seed)
        for (const { depth, monsters } of create(scenario, seed).floors) {
          for (const party of monsters) {
            const row = scenario.letterMap.find((r) => r.depth === depth && r.letter === party.letter)
            expect(party.groups.map(({ monsterId }) => monsterId)).toEqual(
              row?.formation.map(({ monsterId }) => monsterId),
            )
            party.groups.forEach(({ monsterId, members, identified }, i) => {
              expect(identified).toBe(false)
              expect(members.length).toBeGreaterThanOrEqual(row?.formation[i]?.min ?? Infinity)
              expect(members.length).toBeLessThanOrEqual(row?.formation[i]?.max ?? 0)
              const {
                hp: { count, sides, bonus },
              } = rowOf(tables.monsters.monsters, monsterId)
              for (const { hp } of members) {
                expect(hp).toBeGreaterThanOrEqual(count + bonus)
                expect(hp).toBeLessThanOrEqual(count * sides + bonus)
              }
            })
          }
        }
      }),
      { numRuns: 50 },
    )
  })
  test('眠っているものと徘徊しているものがいる。友好的かどうかは、まだ決めない', () => {
    const parties = spread
      .slice(0, 40)
      .flatMap((seed) => create(withLetters(chain, seed), seed).floors.flatMap(({ monsters }) => monsters))
    expect(new Set(parties.map(({ mode }) => mode))).toEqual(new Set(['IdleAsleep', 'IdleWandering']))
    for (const { mode, groups, friendly, boss } of parties) {
      const statuses = new Set(groups.flatMap(({ members }) => members.map(({ status }) => status)))
      expect(statuses).toEqual(new Set([mode === 'IdleAsleep' ? 'Asleep' : 'Ok']))
      expect({ friendly, boss }).toEqual({ friendly: false, boss: false })
    }
  })
  // 単独でも約3秒かかるので、ほかの検査と同時に動かしても時間切れにならないようにする
  test(
    '強い徘徊者は、地下2階から、階ごとに決めた確率で1組だけ置く。必ず起きている',
    { timeout: 20_000 },
    () => {
      const { minDepth, percent } = rules.strongWanderer
      expect({ minDepth, percent }).toEqual({ minDepth: 2, percent: 25 })
      const floors = spread.flatMap((seed) => {
        const scenario = withLetters(chain, seed)
        return create(scenario, seed).floors.map(({ depth, monsters }) => {
          const strong = monsters.filter(({ letter }) =>
            scenario.letterMap.some((r) => r.depth === depth && r.letter === letter && r.strongWanderer),
          )
          return { depth, modes: strong.map(({ mode }) => mode) }
        })
      })
      expect(floors.filter(({ depth }) => depth === 1).flatMap(({ modes }) => modes)).toEqual([])
      const below = floors.filter(({ depth }) => depth > 1)
      expect(Math.max(...below.map(({ modes }) => modes.length))).toBe(1)
      expect(new Set(below.flatMap(({ modes }) => modes))).toEqual(new Set(['IdleWandering']))
      const share = below.filter(({ modes }) => modes.length > 0).length / below.length
      expect(share).toBeGreaterThan(0.2)
      expect(share).toBeLessThan(0.3)
    },
  )
  test('強い徘徊者は、ほかの組の後に、残った部屋から選んで置く', () => {
    const room = ['-------', '|.....|', '|.....|', '-------']
    const { dungeon } = draw(['----', '|<>|', '----'], ['-------', '|<...>|', '|.....|', ...room])
    const [row] = withLetters(chain, [1, 2, 3, 4]).letterMap
    if (!row) throw new Error('編成がない')
    const formation = [{ monsterId: 'orc', min: 1, max: 1 }]
    const letterMap = [
      { ...row, depth: 2, letter: 'a', formation, strongWanderer: false },
      { ...row, depth: 2, letter: 'c', formation, strongWanderer: true },
    ]
    const answers = {
      ...{ MonsterCount: [1], MonsterCell: [0, 0], MonsterLetter: [0, 0], MonsterAsleep: [true] },
      ...{ StrongWanderer: [true], GroupSize: [1, 1], MonsterHp: [1, 1] },
    }
    const { dice, asked, unused } = queuedDice(answers)
    const few = { ...rules, placement: { ...rules.placement, minMonsters: 1 } }
    const using = { rules: few, tables, nextId: 7 }
    const placed = placeMonsters(dungeon, { ...chain, letterMap }, { ...using, dice })
    expect(placed.floors[1]?.monsters).toMatchObject([
      { id: 7, letter: 'a', mode: 'IdleAsleep' },
      { id: 8, letter: 'c', mode: 'IdleWandering', groups: [{ members: [{ status: 'Ok' }] }] },
    ])
    const rooms = placed.floors[1]?.monsters.map(({ y }) => y > 3)
    expect(new Set(rooms).size).toBe(2)
    expect(asked).toContainEqual(['StrongWanderer', 0.25])
    expect(unused()).toBe(0)
    // 外れれば、置かない
    const none = queuedDice({ ...answers, StrongWanderer: [false] }).dice
    const without = placeMonsters(dungeon, { ...chain, letterMap }, { ...using, dice: none })
    expect(without.floors[1]?.monsters).toHaveLength(1)
    // 部屋が残っていなければ、抽選もしない
    const { dungeon: narrow } = draw(['----', '|<>|', '----'], ['-------', '|<...>|', '|.....|', '-------'])
    const full = queuedDice({
      ...{ MonsterCount: [1], MonsterCell: [0], MonsterLetter: [0], MonsterAsleep: [true] },
      ...{ GroupSize: [1], MonsterHp: [1] },
    }).dice
    const alone = placeMonsters(narrow, { ...chain, letterMap }, { ...using, dice: full })
    expect(alone.floors[1]?.monsters).toMatchObject([{ letter: 'a' }])
  })
  test('組の数、編成、眠っているか、グループの数を、決めた範囲と確率で抽選する', () => {
    const { dungeon } = draw(['----', '|<>|', '----'], ['-------', '|<...>|', '|.....|', '-------'])
    const [row] = withLetters(chain, [1, 2, 3, 4]).letterMap
    if (!row) throw new Error('編成がない')
    const formation = (min: number, max: number) => [{ monsterId: 'orc', min, max }]
    const letterMap = [
      { ...row, depth: 2, letter: 'a', formation: formation(1, 2) },
      { ...row, depth: 2, letter: 'B', formation: formation(3, 5) },
    ]
    const { dice, asked } = queuedDice({
      MonsterCount: [3],
      MonsterCell: [0],
      MonsterLetter: [1],
      MonsterAsleep: [false],
      GroupSize: [4],
      MonsterHp: [1, 2, 3, 4],
    })
    const placed = placeMonsters(dungeon, { ...chain, letterMap }, { rules, tables, dice, nextId: 7 })
    // 部屋が1つしかないので、3組は置けない
    expect(placed.floors[1]?.monsters).toMatchObject([
      {
        id: 7,
        letter: 'B',
        mode: 'IdleWandering',
        groups: [{ members: [1, 2, 3, 4].map((hp) => ({ hp })) }],
      },
    ])
    expect(asked.filter(([kind]) => kind !== 'MonsterCell' && kind !== 'MonsterHp')).toEqual([
      ['MonsterCount', 3, 6],
      ['MonsterLetter', 2],
      ['MonsterAsleep', 0.5],
      ['GroupSize', 3, 5],
    ])
  })
  test('どの階も、最少から最多までの数になる。地下2階からは、強い徘徊者で1組増えることがある。置ける部屋が足りなければ減る', () => {
    const { minMonsters, maxMonsters } = rules.placement
    const floors = spread.slice(0, 60).flatMap((seed) => create(withLetters(chain, seed), seed).floors)
    const countsAt = (depths: (depth: number) => boolean) =>
      floors.filter(({ depth }) => depths(depth)).map(({ monsters }) => monsters.length)
    for (let depth = 1; depth <= chain.floorCount; depth++) {
      const counts = countsAt((other) => other === depth)
      expect(Math.max(...counts), `${depth} 階`).toBeGreaterThanOrEqual(maxMonsters)
      expect(counts, `${depth} 階`).toContain(minMonsters)
    }
    const { minDepth } = rules.strongWanderer
    expect(Math.max(...countsAt((depth) => depth < minDepth))).toBe(maxMonsters)
    expect(Math.max(...countsAt((depth) => depth >= minDepth))).toBe(maxMonsters + 1)
  })
  test('文字の割り当てがない、前の版のシナリオでは、置かない', () => {
    const [shape] = passed(chain, {}, 1)
    if (!shape) throw new Error('形状がない')
    expect(placeMonsters(shape, chain, { rules, tables, dice: noDice, nextId: 1 })).toEqual(shape)
  })
  test('INV-11, 13, REQ-121: 街に戻ると、同じ文字の割り当てのまま、新しく置く', async () => {
    await fc.assert(
      fc.property(seeds, (seed) => {
        const context = { rules, tables, dice: createDice(seed), createDungeon }
        const before = { ...gameIn('Town'), scenario: null, dungeon: null }
        const started = execute(before, { type: 'StartScenario' }, context)
        if (started.type !== 'Accepted') throw new Error(started.reason)
        const { game } = returnToTown(started.game, context)
        expect(game.scenario?.letterMap).toEqual(started.game.scenario?.letterMap)
        expect(game.dungeon?.floors.some(({ monsters }) => monsters.length > 0)).toBe(true)
        expect(findViolations(game, { rules, tables })).toEqual([])
      }),
      { numRuns: 20 },
    )
  })
})

const MAP = ['------', '|<...|', '|@..>|', '------']
/** 1グループずつのモンスターパーティ */
const partyOf = (id: number, x: number, ...ids: string[]): MonsterParty => ({
  ...monster(id, x, 1),
  groups: ids.map((monsterId) => ({
    monsterId,
    identified: false,
    members: [{ hp: 3, status: 'Asleep', silenced: false }],
  })),
})

describe('REQ-131: 友好的かどうか（Issue #65 の決定）', () => {
  const town = (alignment: 'Good' | 'Neutral' | 'Evil', monsters: MonsterParty[]): Game =>
    walkIn(
      MAP,
      ({ floor, first }) => {
        first.alignment = alignment
        floor.monsters = monsters
      },
      { mode: 'Town', scenario: scenarioWithMonsters() },
    ).game
  const friendlyOf = (game: Game) => floorOf(game).monsters.map(({ friendly }) => friendly)

  test('ダンジョンに入るとき、先頭のグループの種類の確率で、1組ずつ決める', () => {
    // 先頭はガスドラゴン（26%）とオーク（11%）
    const game = town('Good', [partyOf(1600, 2, 'gas-dragon', 'orc'), partyOf(1601, 3, 'orc', 'gas-dragon')])
    const { dice, asked } = queuedDice({ Friendly: [true, false] })
    expect(friendlyOf(accepted(game, { type: 'EnterDungeon' }, dice))).toEqual([true, false])
    expect(asked).toEqual([
      ['Friendly', 0.26],
      ['Friendly', 0.11],
    ])
  })
  test.each(['Neutral', 'Evil'] as const)(
    'Good の者がいなければ（%s）、判定せず、全て友好的でない',
    (alignment) => {
      const game = town(alignment, [{ ...partyOf(1600, 2, 'gas-dragon'), friendly: true }])
      expect(friendlyOf(accepted(game, { type: 'EnterDungeon' }, noDice))).toEqual([false])
    },
  )
  test('友好的にならない種類のモンスターが先頭なら、判定しない', () => {
    const game = town('Good', [partyOf(1600, 2, 'kobold', 'orc')])
    expect(friendlyOf(accepted(game, { type: 'EnterDungeon' }, noDice))).toEqual([false])
  })
  test('どの階のモンスターについても決める。ボスは友好的にならない', () => {
    const { game } = walkIn(
      MAP,
      ({ dungeon, floor, first, scenario }) => {
        first.alignment = 'Good'
        floor.monsters = [partyOf(1600, 2, 'orc')]
        const last = dungeon.floors.at(-1)
        if (!last) throw new Error('階がない')
        const boss = { ...partyOf(1601, 1, 'orc'), letter: 'R', boss: true }
        last.monsters = [boss, partyOf(1602, 2, 'orc')]
        const [row] = scenario.letterMap
        if (row) scenario.letterMap.push({ ...row, depth: 5 })
        scenario.goal.boss = { monsterId: 'orc', defeated: false }
      },
      { mode: 'Town', scenario: scenarioWithMonsters() },
    )
    const after = accepted(
      game,
      { type: 'EnterDungeon' },
      scriptedDice(() => true),
    )
    expect(friendlyOf(after)).toEqual([true])
    expect(floorOf(after, 5).monsters.map(({ friendly }) => friendly)).toEqual([false, true])
  })
})

describe('REQ-81: 透明なモンスター', () => {
  const seen = (groups: string[], spell?: string) => {
    const { game } = walkIn(
      MAP,
      ({ floor, save }) => {
        floor.monsters = [partyOf(1600, 3, ...groups)]
        if (spell) save.party.activeEffects = [{ spell, duration: 'WholeExpedition', remainingTurns: null }]
      },
      { scenario: scenarioWithMonsters() },
    )
    return visibleMonsters(game, tables).length === 1
  }
  test('BASOPIC か MASOPIC が有効な間だけ見える', () => {
    expect(seen(['shade'])).toBe(false)
    expect(seen(['shade'], 'basopic')).toBe(true)
    expect(seen(['shade'], 'masopic')).toBe(true)
    expect(seen(['shade'], 'sopic')).toBe(false)
  })
  test('透明でない仲間がいれば見える', () => {
    expect(seen(['orc'])).toBe(true)
    expect(seen(['shade', 'rotting-corpse'])).toBe(true)
    expect(seen(['shade', 'spirit'])).toBe(false)
  })
})
