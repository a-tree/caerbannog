import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { mapAreas } from '../../src/domain/areas.ts'
import { createDice } from '../../src/domain/dice.ts'
import type { Game } from '../../src/domain/game.ts'
import { createDungeon } from '../../src/domain/generation.ts'
import { createBoard } from '../../src/domain/guild.ts'
import { decideFriendly } from '../../src/domain/monsters.ts'
import { createScenario } from '../../src/domain/scenario.ts'
import { strengthAt } from '../../src/domain/strength.ts'
import { rowOf, type Tables } from '../../src/domain/tables.ts'
import { type Command } from '../../src/domain/turn.ts'
import type { Scenario } from '../../src/generated/save-data.ts'
import { commissionOf } from './commissions.ts'
import {
  COWARD,
  DEFEND,
  DISPEL,
  FIGHT,
  FOE,
  fighting,
  group,
  perform,
  round,
  seen,
  typesOf,
  withFoe,
  type Answers,
  type Group,
} from './fights.ts'
import { freeze, gameIn, rules, scriptedDice, tables, withPhase } from './games.ts'
import { seeds, spread } from './seeds.ts'
import { floorOf } from './walks.ts'

// 普通のモンスターの討伐の標的（REQ-304, 309, 310、INV-13）

const PESTS = tables.scenarioParts.goals.find(({ id }) => id === 'pests')
if (!PESTS) throw new Error('部品に、標的のいる目的がない')
/** 小さな依頼が、標的のいる目的だけの部品 */
const HUNTS: Tables = {
  ...tables,
  scenarioParts: {
    ...tables.scenarioParts,
    goals: [
      ...tables.scenarioParts.goals.filter(({ rank }) => rank === 'Main'),
      PESTS,
      { ...PESTS, id: 'pests-too' },
      { ...PESTS, id: 'pests-again' },
    ],
  },
}
const using = { rules, tables: HUNTS }
const draw = (seed: readonly number[]) => {
  const board = createBoard(gameIn('Town'), { ...using, dice: createDice(seed) })
  // 2件目は、全ての難易度から選ばれる
  const [, commission] = board
  if (!commission?.target) throw new Error('標的が決まっていない')
  return { ...commission, target: commission.target }
}
const make = (seed: readonly number[]): Scenario =>
  createScenario(draw(seed), { ...using, dice: createDice(seed) })
const shape = (scenario: Scenario, seed: readonly number[]) =>
  createDungeon(scenario, { ...using, dice: createDice(seed), nextId: 1 })
const partiesOf = ({ floors }: ReturnType<typeof shape>) => floors.flatMap(({ monsters }) => monsters)

describe('REQ-304: 標的を決める', () => {
  test('依頼の最下階より1段深い編成（範囲の上限まで）から選ぶ', () => {
    for (const seed of spread) {
      const commission = draw(seed)
      const { floorCount, strengthRange, target } = commission
      const bottom = strengthAt({ floorCount, commission }, floorCount)
      const tier = tables.monsters.floors[Math.min(strengthRange.deepest, bottom + 1) - 1]
      if (!tier) throw new Error('出現階がない')
      const [lead] = target.formation
      expect(tier.encounters.flatMap(({ monsters }) => monsters)).toContain(lead?.monsterId)
      expect(target.formation.length).toBeLessThanOrEqual(tier.maxGroups)
      for (const { min, max } of target.formation) {
        expect(min).toBeGreaterThan(0)
        expect(max).toBeGreaterThanOrEqual(min)
        expect(max).toBeLessThanOrEqual(tier.maxCount)
      }
    }
  })
  test('1階だけで範囲が2段以上なら、階のほかの敵より1段深い', () => {
    const minor = rules.guild.minor.find(({ recommendedLevel }) => recommendedLevel === 1)
    if (!minor) throw new Error('難易度がない')
    const only = {
      ...rules,
      guild: {
        ...rules.guild,
        minor: [{ ...minor, floors: { min: 1, max: 1 }, strengthRange: { shallowest: 1, deepest: 5 } }],
      },
    }
    const second = tables.monsters.floors[1]?.encounters.flatMap(({ monsters }) => monsters) ?? []
    for (const seed of spread.slice(0, 50)) {
      const board = createBoard(gameIn('Town'), { rules: only, tables: HUNTS, dice: createDice(seed) })
      const lead = board.find(({ target }) => target)?.target?.formation[0]
      expect(second).toContain(lead?.monsterId)
    }
  })
  test('標的の種類も、編成の大小も、いろいろになる', () => {
    const targets = spread.map((seed) => draw(seed).target)
    expect(new Set(spread.map((seed) => draw(seed).floorCount)).size).toBe(4)
    expect(new Set(targets.map(({ formation }) => formation[0]?.monsterId)).size).toBeGreaterThan(10)
    expect(new Set(targets.map(({ isLarge }) => isLarge))).toEqual(new Set([true, false]))
  })
})

describe('REQ-309, INV-13: 標的を置く', () => {
  test('受けたときに、どの階の編成にも使わない文字を割り当てる。少数は小文字、多数は大文字', () => {
    for (const seed of spread.slice(0, 100)) {
      const { target } = draw(seed)
      const { goal, letterMap } = make(seed)
      expect(goal).toMatchObject({
        ...{ boss: null, requires: [] },
        target: { monsterId: target.formation[0]?.monsterId, defeated: false },
      })
      const letter = goal.target?.letter ?? ''
      expect(letterMap.map((row) => row.letter)).not.toContain(letter)
      expect(letter).not.toBe(tables.treasures.mimic.letter)
      expect(letter === letter.toUpperCase()).toBe(target.isLarge)
    }
  })
  test('最下階の目的の場所に、編成のとおりの1組だけを置く。同じ部屋に、ほかの組はいない', async () => {
    await fc.assert(
      fc.property(seeds, (seed) => {
        const scenario = make(seed)
        const dungeon = shape(scenario, seed)
        const { goalAt } = dungeon
        const { formation } = draw(seed).target
        const marked = partiesOf(dungeon).filter(({ target }) => target)
        expect(marked).toMatchObject([
          { x: goalAt.x, y: goalAt.y, letter: scenario.goal.target?.letter, boss: false, friendly: false },
        ])
        expect(goalAt.depth).toBe(scenario.floorCount)
        const last = dungeon.floors.at(-1)?.monsters ?? []
        expect(last).toContain(marked[0])
        const groups = marked[0]?.groups ?? []
        expect(groups.map(({ monsterId }) => monsterId)).toEqual(formation.map(({ monsterId }) => monsterId))
        groups.forEach(({ members }, i) => {
          expect(members.length).toBeGreaterThanOrEqual(formation[i]?.min ?? Infinity)
          expect(members.length).toBeLessThanOrEqual(formation[i]?.max ?? 0)
        })
        const areas = mapAreas(dungeon)
        const inLair = last.filter(({ x, y }) => areas.at({ depth: goalAt.depth, x, y }) === areas.at(goalAt))
        expect(inLair).toHaveLength(1)
      }),
      { numRuns: 60 },
    )
  })
  test('REQ-121: 倒した後に作り直した形状には、いない', () => {
    for (const seed of spread.slice(0, 5)) {
      const { goal, ...scenario } = make(seed)
      if (!goal.target) throw new Error('標的がいない')
      const met: Scenario = {
        ...{ ...scenario, status: 'GoalMet' },
        goal: { ...goal, target: { ...goal.target, defeated: true } },
      }
      expect(partiesOf(shape(met, seed)).filter(({ target }) => target)).toEqual([])
    }
  })
  test('友好的にならない', () => {
    const friendly = tables.monsters.monsters.find((row) => {
      const { friendlyPercent } = rowOf(tables.monsters.kinds, row.kind)
      return row.canBeFriendly && friendlyPercent > 0
    })
    if (!friendly) throw new Error('友好的になるモンスターがいない')
    const { dungeon, ...game } = gameIn('Town', (g) => {
      g.dungeon?.floors.forEach(({ monsters }) => {
        monsters.forEach((party) => {
          party.groups = [group(3, ['Ok'], friendly.id)]
          if (!party.boss && party.id % 2 === 0) party.target = true
        })
      })
    })
    if (!dungeon) throw new Error('形状がない')
    const decided = decideFriendly(dungeon, game, { tables, dice: scriptedDice(() => true) })
    const parties = decided.floors.flatMap(({ monsters }) => monsters).filter(({ boss }) => !boss)
    expect(new Set(parties.map(({ target }) => target))).toEqual(new Set([true, undefined]))
    for (const { target, friendly: isFriendly } of parties) expect(isFriendly).toBe(target !== true)
  })
})

// --- 戦闘と、移動画面 ----------------------------------------------------------

/** monsterId を標的とする組との戦闘 */
const facing = (
  groups: Group[],
  on: Tables,
  member: Parameters<typeof fighting>[0][number] = {},
  monsterId = 'm1',
): Game => {
  const game = fighting([member], { groups, using: on })
  const { scenario, dungeon } = game
  if (!scenario || !dungeon) throw new Error('シナリオがない')
  const target = { monsterId, letter: 'q', defeated: false }
  const formation = [{ monsterId, min: 1, max: 2 }]
  const commission = commissionOf('pests', { target: { formation, isLarge: false } })
  return {
    ...game,
    commissionBoard: [commission, commissionOf('herbs'), commissionOf('lost-ring')],
    scenario: { ...scenario, commission, goal: { ...scenario.goal, definitionId: 'pests', target } },
    dungeon: {
      ...dungeon,
      floors: dungeon.floors.map((floor) => ({
        ...floor,
        monsters: floor.monsters.map((party) =>
          party.id === FOE ? { ...party, letter: 'q', target: true as const } : party,
        ),
      })),
    },
  }
}
const ready = (game: Game) => withPhase(game, { kind: 'Input' })
const PLAIN = withFoe({})
const UNDEAD = withFoe({ kind: 'Undead' })
const KILL: Answers = { MemberInitiative: [0], MemberHits: [true], MemberDamage: [2, 2] }
const other = (hp = 8) => group(hp, ['Asleep'], 'm2')

describe('REQ-310: 標的の種類がいなくなったとき', () => {
  test('同じ組のほかの敵が残っていても、その時点で目的を果たす。残りは普通の組になる', () => {
    const game = facing([group(1, ['Asleep']), other()], PLAIN)
    const { game: after, events } = perform(game, round(FIGHT), { ...KILL, ...seen(1) }, PLAIN)
    expect(typesOf(events)).toEqual(['MemberAttacked', 'GoalFulfilled'])
    expect(after.scenario).toMatchObject({ status: 'GoalMet', goal: { target: { defeated: true } } })
    const [left] = floorOf(after).monsters
    expect(left).toMatchObject({ letter: 'q', groups: [{ monsterId: 'm2' }] })
    expect(left).not.toHaveProperty('target')
  })
  test('標的が1体でも、別のグループにでも残っていれば、果たさない', () => {
    for (const groups of [[group(1, ['Asleep', 'Asleep'])], [group(1, ['Asleep']), group(9, ['Asleep'])]]) {
      const { game: after } = perform(facing(groups, PLAIN), round(FIGHT), { ...KILL, ...seen(1) }, PLAIN)
      expect(after.scenario?.status).toBe('Active')
      expect(floorOf(after).monsters[0]?.target).toBe(true)
    }
  })
  test('同じ組のほかの種類だけを倒しても、果たさない', () => {
    const game = facing([other(1), group(9, ['Asleep'])], PLAIN)
    const { game: after } = perform(game, round(FIGHT), { ...KILL, ...seen(1) }, PLAIN)
    expect(after.scenario?.status).toBe('Active')
  })
  test('解呪で消しても、果たす', () => {
    const game = facing([group(8, ['Asleep']), other()], UNDEAD, { class: 'Priest', level: 9 })
    const { game: after } = perform(
      game,
      round(DISPEL),
      { MemberInitiative: [0], Dispels: [true], ...seen(1) },
      UNDEAD,
    )
    expect(after.scenario?.status).toBe('GoalMet')
  })
  test('石化で倒しても、果たす', () => {
    const caster = {
      ...{ class: 'Bishop', level: 9, knownSpells: ['bolatu'] },
      mp: { Mage: Array.from({ length: 7 }, () => 3), Priest: Array.from({ length: 7 }, () => 3) },
      maxMp: { Mage: Array.from({ length: 7 }, () => 3), Priest: Array.from({ length: 7 }, () => 3) },
    } satisfies Parameters<typeof facing>[2]
    const { game: after } = perform(
      facing([group(8, ['Asleep']), other()], PLAIN, caster),
      round({ type: 'Cast', spell: 'bolatu', target: { monsterParty: FOE, group: 0 } }),
      { MemberInitiative: [0], FoeWithstands: [false], ...seen(1) },
      PLAIN,
    )
    expect(after.scenario?.status).toBe('GoalMet')
  })
  test('移動画面で、射撃か毒で倒しても、果たす', () => {
    const inField = (hp: number, poison?: { damage: number; remainingTurns: number }): Game => {
      const item = { curseKnown: false, quantity: 3 }
      const game = facing([group(hp, ['Asleep']), other()], PLAIN, {
        inventory: [
          { item: { ...item, id: 1700, definitionId: 'long-bow', quantity: 1 }, equipped: true },
          { item: { ...item, id: 1701, definitionId: 'arrow' }, equipped: false },
        ],
      })
      const field = structuredClone({ ...ready(game), mode: 'Exploration' as const, combat: null }) as Game
      const [found] = floorOf(field).monsters[0]?.groups ?? []
      if (poison) found?.members.forEach((member) => Object.assign(member, { poison }))
      return field
    }
    const shot = perform(
      inField(1),
      { type: 'Shoot', character: 1, direction: 'Right' },
      { MemberHits: [true], MemberDamage: [2] },
      PLAIN,
    )
    const poisoned = perform(inField(1, { damage: 3, remainingTurns: 5 }), { type: 'Wait' }, {}, PLAIN)
    for (const { game: after, events } of [shot, poisoned]) {
      expect(typesOf(events)).toContain('GoalFulfilled')
      expect(after.scenario).toMatchObject({ status: 'GoalMet', goal: { target: { defeated: true } } })
      expect(floorOf(after).monsters[0]?.groups.map(({ monsterId }) => monsterId)).toEqual(['m2'])
    }
  })
  test('戦闘を始めてから逃げても、標的のまま', () => {
    const game = facing([group(8, ['Asleep'])], PLAIN)
    const fled = perform(game, { type: 'Flee' }, { FleeSucceeds: [true], FleeCell: [0] }, PLAIN).game
    expect(fled).toMatchObject({ mode: 'Exploration', scenario: { status: 'Active' } })
    expect(floorOf(fled).monsters[0]?.target).toBe(true)
  })
})

describe('REQ-309: 標的の性質', () => {
  test('標的の種類は逃げ出さない。同じ組のほかの種類は逃げ出せる', () => {
    const rolls = (groups: Group[], monsterId: string) => {
      const { asked } = perform(
        facing(groups, COWARD, { level: 9 }, monsterId),
        round(DEFEND),
        {
          ...{ MonsterTarget: [0], MonsterInitiative: [9], MonsterHits: [false] },
          ...{ ...(monsterId === 'm2' && { MonsterRunsAway: [false] }), ...seen(1) },
        },
        COWARD,
      )
      return asked.filter(([kind]) => kind === 'MonsterRunsAway').length
    }
    expect(rolls([group(8)], 'm1')).toBe(0)
    expect(rolls([group(8), other()], 'm2')).toBe(1)
  })
  /** 隣にいる相手へ、移動画面で唱える */
  const cast = (spell: string): Command => ({
    ...{ type: 'CastInField', character: 1, spell, direction: 'Right' },
  })
  const inField = (spell: string): Game => {
    const game = facing([group(8, ['Ok']), other()], PLAIN, {
      class: 'Bishop',
      level: 13,
      knownSpells: [spell],
    })
    const mp = { Mage: [9, 9, 9, 9, 9, 9, 9], Priest: [9, 9, 9, 9, 9, 9, 9] }
    return freeze({
      ...withPhase(game, { kind: 'Input' }),
      ...{ mode: 'Exploration', combat: null },
      roster: game.roster.map((c) => ({ ...c, mp, maxMp: mp })),
    })
  }
  test('呪文を防ぐ確率は、標的でない組と同じ', () => {
    const chanceIn = (game: Game) => {
      const caster = game.roster.map((c) => ({ ...c, class: 'Bishop' as const, level: 9 }))
      const points = Array.from({ length: 7 }, () => 3)
      const mp = { Mage: points, Priest: points }
      const able = caster.map((c) => ({ ...c, knownSpells: ['bolatu'], mp, maxMp: mp })) as never
      const cast = round({ type: 'Cast', spell: 'bolatu', target: { monsterParty: FOE, group: 0 } })
      const answers = { MemberInitiative: [0], FoeWithstands: [true], ...seen(1) }
      const { asked } = perform({ ...game, roster: able }, cast, answers, PLAIN)
      return asked.filter(([kind]) => kind === 'FoeWithstands')
    }
    const groups = () => [group(8, ['Asleep'])]
    expect(chanceIn(facing(groups(), PLAIN))).toEqual(
      chanceIn(fighting([{}], { groups: groups(), using: PLAIN })),
    )
  })
  test('KATU でも友好的にならず、抽選もしない', () => {
    const { game: after, events, asked } = perform(inField('katu'), cast('katu'), {}, PLAIN)
    expect(events).toContainEqual({ type: 'PartyCharmed', outcome: 'Immune', seen: true })
    expect(asked.map(([kind]) => kind)).not.toContain('FoeCharmed')
    expect(floorOf(after).monsters[0]).toMatchObject({ friendly: false, target: true })
  })
})

test('REQ-143: 戦闘の後、街に戻る前は GoalMet のまま、残りの組とも戦える', () => {
  const game = facing([group(1, ['Asleep']), other(1)], PLAIN)
  const met = ready(perform(game, round(FIGHT), { ...KILL, ...seen(1) }, PLAIN).game)
  const reward = { ChestTrapKind: [0], ChestGold: [2, 3], ChestGoldMultiplier: [1], ChestHasItem: [false] }
  const { events, game: after } = perform(met, round(FIGHT), { ...KILL, ...reward }, PLAIN)
  expect(typesOf(events)).not.toContain('GoalFulfilled')
  expect(after.scenario?.status).toBe('GoalMet')
})
