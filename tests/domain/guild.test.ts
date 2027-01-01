import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { createDice } from '../../src/domain/dice.ts'
import type { Game } from '../../src/domain/game.ts'
import { createBoard } from '../../src/domain/guild.ts'
import { createDungeon } from '../../src/domain/generation.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { rowOf, type Tables } from '../../src/domain/tables.ts'
import { execute, type Command, type Context } from '../../src/domain/turn.ts'
import realParts from '../../src/data/t14-scenario-parts.json' with { type: 'json' }
import type { ScenarioParts } from '../../src/generated/t14-scenario-parts.ts'
import type { Commission, Dungeon } from '../../src/generated/save-data.ts'
import { achieveGoal, commissionOf, withCommission } from './commissions.ts'
import { addMember, freeze, gameIn, MODES, noDungeon, rules, tables } from './games.ts'
import { trustOf } from '../schema/sample.ts'
import { accepted, expectRejected, find } from './operate.ts'
import { seeds, spread } from './seeds.ts'

const OPEN: Command = { type: 'OpenGuild' }
const accept = (commission: string): Command => ({ type: 'AcceptCommission', commission })
const report = (receiver: number | null): Command => ({ type: 'ReportCommission', receiver })
const abandon = (confirmed: boolean): Command => ({ type: 'AbandonCommission', confirmed })
const COMMANDS = [OPEN, accept('lost-ring'), report(1), abandon(true)]

const draw = (
  seed: readonly number[],
  changes: Partial<Pick<Context, 'rules' | 'tables'>> = {},
  stage: Game['guildTrust']['stage'] = 'Trusted',
) =>
  createBoard(
    { ...gameIn('Town'), guildTrust: trustOf(stage) },
    { rules, tables, ...changes, dice: createDice(seed) },
  )
const goalsOf = (board: Game['commissionBoard']) => board.map(({ goalId }) => goalId)
const dice = () => createDice([1, 2, 3, 4])
/** 依頼を受けていない、始めたばかりの街 */
const fresh = () => ({ ...gameIn('Town'), scenario: null, dungeon: null })
const STAGES = [
  ...(['Newcomer', 'Trusted', 'Omens', 'WizardHunt'] as const),
  ...(['RabbitHunt', 'BeastHunt', 'Legend'] as const),
]
const TAKEN = ['Active', 'GoalMet', 'Completed'] as const

type Difficulty = (typeof rules.guild)['main'] | (typeof rules.guild)['minor'][number]
/** 格ごとの難易度。小さな依頼では、目安のレベルごとに1つある。格のない古い依頼は、メイン依頼と同じ */
function difficultyOf({ rank, recommendedLevel }: Commission): Difficulty {
  const { minor, main, omen, evilWizard, rabbitSlaying, beastSlaying } = rules.guild
  const found =
    rank === 'Minor'
      ? minor.find((row) => row.recommendedLevel === recommendedLevel)
      : {
          ...{ Main: main, Omen: omen, EvilWizard: evilWizard },
          ...{ RabbitSlaying: rabbitSlaying, BeastSlaying: beastSlaying },
        }[rank ?? 'Main']
  if (!found) throw new Error(`目安のレベル ${recommendedLevel} の難易度がない`)
  return found
}
const expectWithin = (value: number, { min, max }: { min: number; max: number }) => {
  expect(value).toBeGreaterThanOrEqual(min)
  expect(value).toBeLessThanOrEqual(max)
}
const ranksOf = (board: Game['commissionBoard']) => board.map(({ rank }) => rank)

/** 作った依頼が、表と rules.json の範囲に合うか */
function expectCommission(commission: Game['commissionBoard'][number], from: Tables): void {
  const goal = rowOf(from.scenarioParts.goals, commission.goalId)
  const difficulty = difficultyOf(commission as Commission)
  const { floors, strengthRange, recommendedLevel, gold, minItems, maxItems } = difficulty
  // 格は、T-14 の行のとおり。古い依頼は格を持たない
  if (commission.rank !== null) expect(commission.rank).toBe(goal.rank)
  expect(goal.clients).toContain(commission.clientId)
  expect(goal.backgrounds.map(({ id }) => id)).toContain(commission.backgroundId)
  expectWithin(commission.floorCount, floors)
  expect(commission).toMatchObject({ strengthRange, recommendedLevel })
  // REQ-293: 報酬を上限で止めるのは、小さな依頼だけ
  expect(commission.capsStrength).toBe(commission.rank === 'Minor')
  expect(commission.collection !== null).toBe(goal.kind === 'Collection')
  expect(commission.target !== null).toBe(goal.kind === 'Slaying' && goal.boss === null)
  const { reward, floorCount } = commission
  const unit = floorCount * gold.unit
  expect(reward.gold % unit).toBe(0)
  expectWithin(reward.gold / unit, gold)
  expectWithin(reward.items.length, { min: minItems, max: maxItems })
  // REQ-307: 品は、範囲の最も深い段階の区分のもの
  const tier = from.treasures.chests[strengthRange.deepest - 1]
  const allowed = tier?.items.flatMap(({ group }) => rowOf(from.treasures.itemGroups, group).items) ?? []
  for (const id of reward.items) expect(allowed).toContain(id)
}
function expectBoard(board: Game['commissionBoard'], from: Tables): void {
  expect(board).toHaveLength(3)
  expect(new Set(goalsOf(board)).size).toBe(3)
  for (const commission of board) expectCommission(commission, from)
}

describe('REQ-306, 307: 依頼を作る', () => {
  const real: Tables = { ...tables, scenarioParts: realParts as ScenarioParts }
  test('違う目的の3件で、依頼者と背景は目的に合い、階数と報酬は決めた範囲に収まる', async () => {
    await fc.assert(
      fc.property(seeds, (seed) => {
        expectBoard(draw(seed, { tables: real }), real)
      }),
    )
  })
  test('目的、依頼者、背景、階数、お金、品の数は、どの値も出てくる', () => {
    const all = spread.flatMap((seed) =>
      // 全ての格が、この3つの段階で出そろう
      (['Trusted', 'Omens', 'Legend'] as const).flatMap((stage) => draw(seed, { tables: real }, stage)),
    )
    // もう使わない行は、どの段階でも選ばれない
    const goals = real.scenarioParts.goals.filter(({ rank }) => rank !== 'Retired')
    const pairs = new Set(all.map((c) => `${c.goalId}/${c.clientId}/${c.backgroundId}`))
    expect(pairs.size).toBe(
      goals.reduce((sum, { clients, backgrounds }) => sum + clients.length * backgrounds.length, 0),
    )
    const count = ({ min, max }: { min: number; max: number }) => max - min + 1
    const { minor, ...others } = rules.guild
    const expectAll = (own: readonly Game['commissionBoard'][number][], difficulty: Difficulty) => {
      const { floors, gold, minItems, maxItems } = difficulty
      const values = (of: (c: (typeof own)[number]) => number) => new Set(own.map(of)).size
      expect(values((c) => c.floorCount)).toBe(count(floors))
      expect(values((c) => c.reward.gold / (c.floorCount * gold.unit))).toBe(count(gold))
      expect(values((c) => c.reward.items.length)).toBe(maxItems - minItems + 1)
    }
    for (const [rank, difficulty] of [
      ['Main', others.main],
      ['Omen', others.omen],
      ['EvilWizard', others.evilWizard],
      ['RabbitSlaying', others.rabbitSlaying],
      ['BeastSlaying', others.beastSlaying],
    ] as const)
      expectAll(
        all.filter((c) => c.rank === rank),
        difficulty,
      )
    // 難易度を1つずつにして、どれも多く引く
    for (const difficulty of minor) {
      const guild = { ...rules.guild, minor: [{ ...difficulty, recommendedLevel: 1 }] }
      const own = spread.flatMap((seed) => draw(seed, { rules: { ...rules, guild }, tables: real }).slice(1))
      expectAll(own, difficulty)
    }
  })

  /** 強さの範囲の最も深い値が deepest のときの、報酬の品 */
  const itemsAt = (deepest: number) => {
    const main = {
      ...rules.guild.main,
      strengthRange: { shallowest: 1, deepest },
      minItems: 24,
      maxItems: 24,
    }
    const guild = { ...rules.guild, main }
    return spread.flatMap((seed) => draw(seed, { rules: { ...rules, guild } })[0]?.reward.items ?? [])
  }
  const { chests, itemGroups } = tables.treasures
  test.each([1, 5, 10])('品は、最も深い値 %i に当たる T-13 の段階から、呪われた品を除いて選ぶ', (deepest) => {
    const groups = chests[deepest - 1]?.items.map(({ group }) => group) ?? []
    const allowed = groups.flatMap((group) =>
      rowOf(itemGroups, group).items.filter((id) => !rowOf(tables.items.items, id).cursed),
    )
    expect(new Set(itemsAt(deepest))).toEqual(new Set(allowed))
  })
  test('品の区分は、T-13 の確率の比で選ぶ', () => {
    // 段階 10 の区分は 100 : 50 : 10。区分に共通の品もあるので、1つの区分にしかない品で数える
    const won = itemsAt(10)
    const share = (group: string, other: string) => {
      const others = rowOf(itemGroups, other).items
      const own = rowOf(itemGroups, group).items.filter((id) => !others.includes(id))
      return won.filter((id) => own.includes(id)).length / won.length
    }
    expect(share('superior', 'rare')).toBeCloseTo(100 / 160, 1)
    expect(share('rare', 'superior')).toBeCloseTo(50 / 160, 1)
  })
})

describe('REQ-291〜294, 308: 小さな依頼', () => {
  const { minor } = rules.guild
  /** パーティの3人のレベルと状態を変える。4人目はパーティにいない */
  const partyOf = (...levels: number[]): Game =>
    gameIn('Town', (g) => {
      const [hero] = g.roster
      if (!hero) throw new Error('見本に名簿がない')
      g.roster = [...levels, 13].map((level, i) => ({
        ...hero,
        id: i + 1,
        name: `${i}`,
        level,
        inventory: [],
      }))
      g.party.members = levels.map((_, i) => i + 1)
    })
  const levelsOn = (game: Game, index: number) =>
    spread.map(
      (seed) => createBoard(game, { rules, tables, dice: createDice(seed) })[index]?.recommendedLevel,
    )

  test('REQ-308: 小さな依頼の1件目は、パーティで最も高いレベル以下の、最も高い難易度になる', () => {
    for (const [levels, expected] of [
      [[1, 1], 1],
      [[2, 1], 1],
      [[3, 5, 1], 5],
      [[6, 4], 5],
      [[30], 13],
      // 誰もいなければ 1。パーティにいない者は数えない
      [[], 1],
    ] as const)
      expect(new Set(levelsOn(partyOf(...levels), 0)), levels.join()).toEqual(new Set([expected]))
  })
  test('REQ-308: 死亡や Lost の者のレベルも数える', () => {
    for (const status of ['Dead', 'Ashes', 'Lost', 'Petrified'] as const) {
      const game = partyOf(7, 1)
      const roster = game.roster.map((c, i) =>
        i === 0 ? { ...c, status, hp: status === 'Petrified' ? 1 : 0 } : c,
      )
      expect(new Set(levelsOn({ ...game, roster }, 0)), status).toEqual(new Set([7]))
    }
  })
  test('REQ-292, 308: 2件目は、低いレベルのパーティにも、全ての難易度から選ぶ', () => {
    expect(new Set(levelsOn(partyOf(1), 1))).toEqual(new Set(minor.map((row) => row.recommendedLevel)))
  })
  test('REQ-292: 目安のレベルより低いパーティでも、受けられる', () => {
    const before = { ...withCommission('Abandoned'), ...partyOf(1), scenario: null, dungeon: null }
    const commissionBoard = [
      commissionOf('herbs', { recommendedLevel: 13 }),
      ...before.commissionBoard.slice(1),
    ]
    const { dungeon } = gameIn('Town')
    const using = { rules, tables, dice: dice(), createDungeon: () => structuredClone(dungeon) as Dungeon }
    expect(execute({ ...before, commissionBoard }, accept('herbs'), using).type).toBe('Accepted')
  })
  test('REQ-291: 集める数は、難しい依頼ほど増やせる範囲に収まり、いろいろな数になる', () => {
    const { min, max, perFloor } = rules.guild.collection
    const found = spread.flatMap((seed) => draw(seed).filter(({ collection }) => collection !== null))
    for (const { collection, floorCount } of found) {
      expect(collection?.definitionId).toBe('herb')
      const extra = (floorCount - 1) * perFloor
      expectWithin(collection?.count ?? 0, { min: min + extra, max: max + extra })
    }
    expect(new Set(found.map(({ collection }) => collection?.count)).size).toBeGreaterThan(max - min)
  })

  /** 依頼を1件受けて、その中身と形状を見る */
  const real = { rules, tables: { ...tables, scenarioParts: realParts as ScenarioParts } }
  const begin = (seed: readonly number[], index: number, stage: Game['guildTrust']['stage'] = 'Newcomer') => {
    const context = { ...real, dice: createDice(seed), createDungeon }
    const opened = execute(
      { ...partyOf(13), guildTrust: trustOf(stage), scenario: null, dungeon: null },
      OPEN,
      context,
    )
    if (opened.type === 'Rejected') throw new Error(opened.reason)
    const commission = opened.game.commissionBoard[index]
    if (!commission) throw new Error('一覧が足りない')
    const taken = execute(opened.game, accept(commission.goalId), context)
    if (taken.type === 'Rejected') throw new Error(taken.reason)
    const { scenario, dungeon } = taken.game
    if (!scenario || !dungeon) throw new Error('中身がない')
    expect(findViolations(taken.game, real)).toEqual([])
    return { commission, scenario, dungeon, game: taken.game }
  }
  const rowsOf = (kind: string) => real.tables.scenarioParts.goals.filter((goal) => goal.kind === kind)
  test('INV-07, 37, 38, REQ-294: 受けた中身は、階数より条件が少なく、ワープ先と、それを登録するイベントがない', () => {
    for (const seed of spread.slice(0, 40)) {
      const { scenario, dungeon, commission } = begin(seed, 1)
      expect(dungeon.floors).toHaveLength(commission.floorCount)
      expect(scenario.conditions.length).toBeLessThanOrEqual(commission.floorCount - 1)
      expect(scenario.warpDestinations).toEqual([])
      const events = dungeon.floors.flatMap(({ repeatableEvents }) => repeatableEvents)
      expect(events.filter(({ effect }) => effect === 'WarpRegistration')).toEqual([])
    }
  })
  test('小さな依頼でない依頼には、ワープ先があり、条件の数も変わらない', () => {
    const { minConditions, minWarps } = rules.scenario
    for (const seed of spread.slice(0, 20)) {
      const { scenario } = begin(seed, 0, 'Trusted')
      expect(scenario.conditions.length).toBeGreaterThanOrEqual(minConditions)
      expect(scenario.warpDestinations.length).toBeGreaterThanOrEqual(minWarps)
      expect(scenario).toMatchObject({ collectionItems: [], honors: false })
    }
  })
  test('INV-39, REQ-155, 291: 収集の依頼は、示した数だけ収集品を置き、目的の場所に要るものがない', () => {
    const ids = rowsOf('Collection').map(({ id }) => id)
    const all = spread.slice(0, 40).map((seed) => begin(seed, 1))
    const found = all.filter(({ commission }) => ids.includes(commission.goalId))
    expect(found.length).toBeGreaterThan(5)
    for (const { commission, scenario, dungeon } of found) {
      const { collectionItems, goal, conditions } = scenario
      expect(collectionItems).toHaveLength(commission.collection?.count ?? 0)
      for (const row of collectionItems)
        expect(row).toMatchObject({ definitionId: commission.collection?.definitionId, taken: false })
      const placed = dungeon.floors.flatMap((floor) => floor.collectionItems)
      expect(placed.map(({ collectionItemId }) => collectionItemId).sort()).toEqual(
        collectionItems.map(({ id }) => id).sort(),
      )
      expect(goal).toMatchObject({ requires: [], boss: null, target: null, treasure: null })
      const collected = new Set(collectionItems.map(({ id }) => id))
      expect(conditions.flatMap(({ requires }) => requires).some((id) => collected.has(id))).toBe(false)
    }
  })
})

describe('REQ-285: ギルドを開く', () => {
  test('初めて開くと、一覧ができる。ほかは変わらない', () => {
    const before = fresh()
    const after = accepted(before, OPEN, dice())
    expect(after.commissionBoard).toHaveLength(3)
    expect({ ...after, commissionBoard: [] }).toEqual(before)
  })
  test('もう一度開いても、依頼を受けていても、何も変わらず、抽選もしない', () => {
    for (const status of ['Active', 'Completed', 'Reported', 'Abandoned'] as const) {
      const before = withCommission(status)
      expect(accepted(before, OPEN), status).toEqual(before)
    }
  })
  test.each(['Active', 'Completed'] as const)(
    '古いセーブデータの受けている依頼（%s）は、中身を変えずに、依頼者と報酬を決めて一覧に含める',
    (status) => {
      for (const floorCount of [5, 7]) {
        const before = gameIn('Town', (g) => {
          if (status === 'Completed') achieveGoal(g)
          if (!g.scenario || !g.dungeon) throw new Error('見本がおかしい')
          g.scenario.status = status
          g.scenario.floorCount = floorCount
          const last = g.dungeon.floors.at(-1)
          for (let depth = 6; last && depth <= floorCount; depth++) {
            const empty = {
              traps: [],
              chests: [],
              stairs: [],
              items: [],
              keyItems: [],
              collectionItems: [],
              doors: [],
            }
            g.dungeon.floors.push({
              ...{ ...structuredClone(last), ...empty, depth },
              ...{ oneTimeEvents: [], repeatableEvents: [], monsters: [] },
            })
          }
        })
        for (const seed of spread.slice(0, 50)) {
          // 階を足しただけの形状は、合否判定に通らないので、不変条件は 5 階のときだけ調べる
          const result = execute(before, OPEN, {
            rules,
            tables,
            dice: createDice(seed),
            createDungeon: noDungeon,
          })
          if (result.type === 'Rejected') throw new Error(result.reason)
          const after = floorCount === 5 ? accepted(before, OPEN, createDice(seed)) : result.game
          const { commission } = after.scenario ?? {}
          expect(after.scenario).toEqual({ ...before.scenario, commission })
          expect(commission).toMatchObject({ goalId: 'captive-princess', floorCount })
          expect(after.commissionBoard[0]).toEqual(commission)
          expect(ranksOf(after.commissionBoard)).toEqual([null, 'Minor', 'Minor'])
          expectBoard(after.commissionBoard, tables)
          const { commissionBoard, scenario } = after
          expect(after).toEqual({ ...before, commissionBoard, scenario })
        }
      }
    },
  )
  test.each(['Active', 'Completed'] as const)(
    '版6までに受けた依頼（%s）は、中身も報酬も変えずに残し、残りの2件を小さな依頼にする',
    (status) => {
      const before = withCommission(status, (g) => {
        g.commissionBoard = []
        g.guildTrust = trustOf('Newcomer', { minor: 9 })
        if (g.scenario?.commission) g.scenario.commission.rank = null
      })
      const after = accepted(before, OPEN, dice())
      expect(after.scenario).toEqual(before.scenario)
      expect(after.guildTrust).toEqual(before.guildTrust)
      expect(after.commissionBoard[0]).toEqual(before.scenario?.commission)
      expect(ranksOf(after.commissionBoard)).toEqual([null, 'Minor', 'Minor'])
    },
  )
  test('古いセーブデータで終わっている依頼は、一覧に含めず、中身も決めない', () => {
    for (const status of ['Reported', 'Abandoned'] as const) {
      const before = gameIn('Town', (g) => {
        if (status === 'Reported') achieveGoal(g)
        if (g.scenario) g.scenario.status = status
      })
      const after = accepted(before, OPEN, dice())
      expect(after.scenario).toEqual(before.scenario)
      expect(after.commissionBoard).toHaveLength(3)
    }
  })
})

describe('REQ-106, 145, 286: 依頼を受ける', () => {
  const { dungeon } = gameIn('Town')
  const using = { createDungeon: () => structuredClone(dungeon) as Dungeon }
  /** 見本の形状は、シナリオの中身に合わないので、不変条件は下のテストで調べる */
  const take = (before: Game, goal: string) => {
    const result = execute(freeze(before), accept(goal), { rules, tables, dice: dice(), ...using })
    if (result.type === 'Rejected') throw new Error(result.reason)
    expect(result.events).toEqual([])
    return result.game
  }
  test('前の依頼の品とワープ先が消え、形状ができる。一覧、名簿、パーティ、お金、turn は変わらない', () => {
    for (const status of ['Reported', 'Abandoned'] as const) {
      const before = withCommission(status, ({ scenario }) => {
        scenario?.keyItems.forEach((item) => (item.state = 'Held'))
        scenario?.warpDestinations.forEach((warp) => (warp.registered = true))
        scenario?.collectionItems.push({ id: 'i1', definitionId: 'herb', taken: true })
      })
      const { scenario, ...rest } = take(before, 'lost-ring')
      expect(rest).toEqual({ ...before, scenario: undefined, dungeon })
      expect(scenario?.status).toBe('Active')
      expect(scenario?.keyItems.every(({ state }) => state === 'NotFound')).toBe(true)
      expect(scenario?.warpDestinations.some(({ registered }) => registered)).toBe(false)
      expect(scenario?.collectionItems).toEqual([])
    }
  })
  test('INV-36: 中身は、一覧で示した目的と階数になり、示した内容を全て引き継ぐ', () => {
    const shown = commissionOf('lost-ring', { floorCount: 4, reward: { gold: 7, items: ['dagger'] } })
    const before = withCommission('Abandoned', (g) => (g.commissionBoard[1] = structuredClone(shown)))
    expect(take(before, 'lost-ring').scenario).toMatchObject({
      ...{ commission: shown, floorCount: 4, honors: false },
      goal: { definitionId: 'lost-ring', treasure: { definitionId: 'ring', taken: false } },
    })
  })
  test('INV-08〜10, 24, 33, 35: 本物の題材で作った一覧のどの依頼も受けられ、不変条件を満たす', async () => {
    const real = { rules, tables: { ...tables, scenarioParts: realParts as ScenarioParts } }
    await fc.assert(
      fc.property(seeds, fc.nat({ max: 2 }), fc.constantFrom(...STAGES), (seed, index, stage) => {
        const context = { ...real, dice: createDice(seed), createDungeon }
        const opened = execute({ ...fresh(), guildTrust: trustOf(stage) }, OPEN, context)
        if (opened.type === 'Rejected') throw new Error(opened.reason)
        const goal = opened.game.commissionBoard[index]?.goalId ?? ''
        const taken = execute(opened.game, accept(goal), context)
        if (taken.type === 'Rejected') throw new Error(taken.reason)
        expect(findViolations(taken.game, real)).toEqual([])
        expect(taken.game.scenario?.goal.definitionId).toBe(goal)
      }),
      { numRuns: 60 },
    )
  })
  test('受けている依頼があるか、一覧にない依頼なら拒否する', () => {
    for (const status of TAKEN)
      expectRejected(withCommission(status), accept('lost-ring'), 'CommissionAccepted')
    expectRejected(withCommission('Abandoned'), accept('old-tomb'), 'NotOnBoard')
    expectRejected(fresh(), accept('lost-ring'), 'NotOnBoard')
  })
})

describe('REQ-287, 288, 290, 303: 報告して報酬を受け取る', () => {
  /** 1人目は 100 G、2人目は死亡していて 10 G、3人目は Lost で 0 G、パーティにいない4人目は 5 G。並びは 2、1、3 */
  const party = (reward: Commission['reward']) =>
    withCommission(
      'Completed',
      (g) => {
        addMember(g, { status: 'Dead', hp: 0, gold: 10, inventory: [] })
        const [, second] = g.roster
        if (!second) throw new Error('2人目がいない')
        g.roster.push({ ...second, id: 3, name: '3人目', status: 'Lost', gold: 0 })
        g.roster.push({ ...second, id: 4, name: '留守番', status: 'Ok', hp: 1, gold: 5 })
        g.party.members = [2, 1, 3]
      },
      reward,
    )
  const goldOf = (game: Game) => game.roster.map(({ gold }) => gold)

  test('お金は、死亡や消失の者も含む全員に等しく分け、端数と品は選ばれた者に渡す', () => {
    const before = party({ gold: 101, items: ['dagger', 'staff'] })
    const after = accepted(before, report(1), dice())
    // 101 = 33 × 3 + 2
    expect(goldOf(after)).toEqual([100 + 35, 10 + 33, 33, 5])
    expect(find(after, 1).inventory).toEqual([
      ...find(before, 1).inventory,
      ...['dagger', 'staff'].map((definitionId, i) => ({
        item: { id: before.nextId + i, definitionId, quantity: 1, curseKnown: false },
        equipped: false,
      })),
    ])
    expect(after.nextId).toBe(before.nextId + 2)
    expect(after.scenario).toEqual({ ...before.scenario, status: 'Reported' })
  })
  test('品がなければ、受け取る者を選ばず、端数は先頭の者に渡す', () => {
    const before = party({ gold: 101, items: [] })
    for (const receiver of [null, 1]) {
      const after = accepted(before, report(receiver), dice())
      expect(goldOf(after)).toEqual([133, 45, 33, 5])
      expect(after.nextId).toBe(before.nextId)
    }
  })
  test('REQ-284: 報告の数が1つ増え、一覧が新しくなる。ほかは変わらない', () => {
    const before = withCommission('Completed', (g) => (g.guildTrust = trustOf('Trusted', { minor: 5 })))
    const after = accepted(before, report(1), dice())
    expect(after.guildTrust).toEqual(trustOf('Trusted', { minor: 5, main: 1 }))
    expect(after.commissionBoard).toHaveLength(3)
    for (const old of before.commissionBoard) expect(after.commissionBoard).not.toContainEqual(old)
    const { turn, mode, party: members, shopStock, dungeon } = before
    expect(after).toMatchObject({ turn, mode, party: members, shopStock, dungeon })
    const keep = ({ gold, inventory, ...rest }: Game['roster'][number]) => ({
      ...rest,
      gold: !gold,
      inventory: !inventory,
    })
    expect(after.roster.map(keep)).toEqual(before.roster.map(keep))
  })
  test('INV-34: 2回は受け取れない', () => {
    const after = accepted(withCommission('Completed'), report(1), dice())
    expectRejected(after, report(1), 'NothingToReport')
  })
  test('REQ-303: 空きが足りなければ、お金も品も渡さずに拒否する。ちょうど足りれば渡す', () => {
    const holding = (count: number) =>
      withCommission(
        'Completed',
        (g) => {
          const [hero] = g.roster
          if (!hero) throw new Error('見本に名簿がない')
          hero.inventory = Array.from({ length: count }, (_, i) => ({
            item: { id: 500 + i, definitionId: 'dagger', quantity: 1, curseKnown: false },
            equipped: false,
          }))
        },
        { gold: 100, items: ['staff', 'staff'] },
      )
    const { inventory } = rules.limits
    expectRejected(holding(inventory - 1), report(1), 'NoRoom')
    expect(find(accepted(holding(inventory - 2), report(1), dice()), 1).inventory).toHaveLength(inventory)
  })
  test('REQ-290: 報告できない状態なら、理由を返して拒否する', () => {
    const items = { gold: 1, items: ['staff'] }
    for (const status of ['Reported', 'Abandoned'] as const)
      expectRejected(withCommission(status), report(1), 'NothingToReport')
    expectRejected(fresh(), report(1), 'NothingToReport')
    expectRejected(withCommission('Active'), report(1), 'NotCompleted')
    expectRejected(
      withCommission('Completed', (g) => (g.party.members = [])),
      report(1),
      'NobodyInParty',
    )
    // 受け取る者が、選ばれていない、Lost、パーティにいない、名簿にいない
    for (const receiver of [null, 3, 4, 9]) expectRejected(party(items), report(receiver), 'InvalidReceiver')
  })
  test.each(['Paralyzed', 'Petrified', 'Dead', 'Ashes'] as const)(
    'REQ-290: %s の者も受け取れる',
    (status) => {
      const before = withCommission('Completed', (g) => {
        const hp = status === 'Dead' || status === 'Ashes' ? 0 : 1
        g.roster.forEach((c) => Object.assign(c, { status, hp, inventory: [] }))
      })
      expect(find(accepted(before, report(1), dice()), 1).inventory).toHaveLength(1)
    },
  )
  test('REQ-290: 全員が Lost でも、品がなければ報告できる', () => {
    const lost = (reward: Commission['reward']) =>
      withCommission(
        'Completed',
        (g) => {
          g.roster.forEach((c) => Object.assign(c, { status: 'Lost', hp: 0 }))
        },
        reward,
      )
    expect(goldOf(accepted(lost({ gold: 50, items: [] }), report(null), dice()))).toEqual([150])
    expectRejected(lost({ gold: 50, items: ['staff'] }), report(1), 'InvalidReceiver')
  })
  test('古いセーブデータの報酬は、ギルドを開いて決めるまで受け取れない', () => {
    const before = gameIn('Town', (g) => {
      achieveGoal(g)
      if (g.scenario) g.scenario.status = 'Completed'
    })
    expectRejected(before, report(1), 'RewardUndecided')
    expect(accepted(accepted(before, OPEN, dice()), report(1), dice()).scenario?.status).toBe('Reported')
  })
})

describe('REQ-144, 284: 依頼の中止', () => {
  test('確認すると中止になり、一覧が新しくなる。ほかは変わらず、別の依頼を受けられる', () => {
    const before = withCommission('Active')
    const after = accepted(before, abandon(true), dice())
    const { commissionBoard } = after
    expect(after).toEqual({
      ...before,
      commissionBoard,
      scenario: { ...before.scenario, status: 'Abandoned' },
    })
    expect(commissionBoard).toHaveLength(3)
    for (const old of before.commissionBoard) expect(commissionBoard).not.toContainEqual(old)
    expectRejected(after, { type: 'EnterDungeon' }, 'NoActiveCommission')
    expectRejected(after, abandon(true), 'NoActiveCommission')
  })
  test('確認していないか、受領中の依頼がなければ拒否する', () => {
    expectRejected(withCommission('Active'), abandon(false), 'NeedsConfirmation')
    for (const status of ['Completed', 'Reported', 'Abandoned'] as const)
      expectRejected(withCommission(status), abandon(true), 'NoActiveCommission')
    expectRejected(fresh(), abandon(true), 'NoActiveCommission')
  })
})

test('REQ-284: 報告でも中止でも、目的から選び直す', () => {
  for (const [before, command] of [
    [withCommission('Completed'), report(1)],
    [withCommission('Active'), abandon(true)],
  ] as const) {
    const sets = spread.slice(0, 50).map((seed) => {
      const { commissionBoard } = accepted(before, command, createDice(seed))
      expectBoard(commissionBoard, tables)
      return goalsOf(commissionBoard).sort().join()
    })
    // 小さな依頼は4つから2つ、メイン依頼は4つから1つ
    expect(new Set(sets).size).toBeGreaterThan(15)
  }
})
test('REQ-17: 報告待ちの間はダンジョンに入れず、先に報告するよう示す', () => {
  expectRejected(withCommission('Completed'), { type: 'EnterDungeon' }, 'NotReported')
  expectRejected(withCommission('Reported'), { type: 'EnterDungeon' }, 'NoActiveCommission')
})
test('街でなければ、どの操作も使えない', () => {
  for (const mode of MODES.filter((m) => m !== 'Town'))
    for (const command of COMMANDS) expectRejected(gameIn(mode), command, 'WrongMode')
})
