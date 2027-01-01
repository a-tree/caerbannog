import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { createDice } from '../../src/domain/dice.ts'
import type { Game } from '../../src/domain/game.ts'
import { createBoard } from '../../src/domain/guild.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { rowOf, type Tables } from '../../src/domain/tables.ts'
import { execute, type Command, type Context } from '../../src/domain/turn.ts'
import realParts from '../../src/data/t14-scenario-parts.json' with { type: 'json' }
import type { ScenarioParts } from '../../src/generated/t14-scenario-parts.ts'
import type { Commission, Dungeon } from '../../src/generated/save-data.ts'
import { achieveGoal, commissionOf, withCommission } from './commissions.ts'
import { addMember, freeze, gameIn, MODES, noDungeon, rules, tables } from './games.ts'
import { accepted, expectRejected, find } from './operate.ts'
import { seeds, spread } from './seeds.ts'

const OPEN: Command = { type: 'OpenGuild' }
const accept = (commission: string): Command => ({ type: 'AcceptCommission', commission })
const report = (receiver: number | null): Command => ({ type: 'ReportCommission', receiver })
const abandon = (confirmed: boolean): Command => ({ type: 'AbandonCommission', confirmed })
const COMMANDS = [OPEN, accept('stolen-relic'), report(1), abandon(true)]

const draw = (seed: readonly number[], changes: Partial<Pick<Context, 'rules' | 'tables'>> = {}) =>
  createBoard({ rules, tables, ...changes, dice: createDice(seed) })
const goalsOf = (board: Game['commissionBoard']) => board.map(({ goalId }) => goalId)
const dice = () => createDice([1, 2, 3, 4])
/** 依頼を受けていない、始めたばかりの街 */
const fresh = () => ({ ...gameIn('Town'), scenario: null, dungeon: null })
const TAKEN = ['Active', 'GoalMet', 'Completed'] as const

/** 作った一覧が、表と rules.json の範囲に合うか */
function expectBoard(board: Game['commissionBoard'], from: Tables): void {
  const { floor, guild } = rules
  expect(board).toHaveLength(3)
  expect(new Set(goalsOf(board)).size).toBe(3)
  for (const commission of board) {
    const goal = rowOf(from.scenarioParts.goals, commission.goalId)
    expect(goal.clients).toContain(commission.clientId)
    expect(goal.backgrounds.map(({ id }) => id)).toContain(commission.backgroundId)
    expect(commission.floorCount).toBeGreaterThanOrEqual(floor.minCount)
    expect(commission.floorCount).toBeLessThanOrEqual(floor.maxCount)
    expect(commission.strengthRange).toEqual(guild.strengthRange)
    expect(commission.recommendedLevel).toBe(guild.recommendedLevel)
    const { gold, items } = commission.reward
    const unit = commission.floorCount * guild.gold.unit
    expect(gold % unit).toBe(0)
    expect(gold / unit).toBeGreaterThanOrEqual(guild.gold.min)
    expect(gold / unit).toBeLessThanOrEqual(guild.gold.max)
    expect(items.length).toBeGreaterThanOrEqual(guild.minItems)
    expect(items.length).toBeLessThanOrEqual(guild.maxItems)
  }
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
    const all = spread.flatMap((seed) => draw(seed, { tables: real }))
    const { goals } = real.scenarioParts
    const pairs = new Set(all.map((c) => `${c.goalId}/${c.clientId}/${c.backgroundId}`))
    expect(pairs.size).toBe(
      goals.reduce((sum, { clients, backgrounds }) => sum + clients.length * backgrounds.length, 0),
    )
    const count = (min: number, max: number) => max - min + 1
    const { floor, guild } = rules
    expect(new Set(all.map((c) => c.floorCount)).size).toBe(count(floor.minCount, floor.maxCount))
    expect(new Set(all.map((c) => c.reward.gold / (c.floorCount * guild.gold.unit))).size).toBe(
      count(guild.gold.min, guild.gold.max),
    )
    expect(new Set(all.map((c) => c.reward.items.length)).size).toBe(count(guild.minItems, guild.maxItems))
  })

  /** 強さの範囲の最も深い値が deepest のときの、報酬の品 */
  const itemsAt = (deepest: number) => {
    const guild = { ...rules.guild, strengthRange: { shallowest: 1, deepest }, minItems: 8, maxItems: 8 }
    return spread.flatMap((seed) =>
      draw(seed, { rules: { ...rules, guild } }).flatMap(({ reward }) => reward.items),
    )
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
            const empty = { traps: [], chests: [], stairs: [], items: [], keyItems: [], doors: [] }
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
          expect(after.commissionBoard).toContainEqual(commission)
          expectBoard(after.commissionBoard, tables)
          const { commissionBoard, scenario } = after
          expect(after).toEqual({ ...before, commissionBoard, scenario })
        }
      }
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
      })
      const { scenario, ...rest } = take(before, 'stolen-relic')
      expect(rest).toEqual({ ...before, scenario: undefined, dungeon })
      expect(scenario?.status).toBe('Active')
      expect(scenario?.keyItems.every(({ state }) => state === 'NotFound')).toBe(true)
      expect(scenario?.warpDestinations.some(({ registered }) => registered)).toBe(false)
    }
  })
  test('INV-36: 中身は、一覧で示した目的と階数になり、示した内容を全て引き継ぐ', () => {
    const shown = commissionOf('stolen-relic', { floorCount: 9, reward: { gold: 7, items: ['dagger'] } })
    const before = withCommission('Abandoned', (g) => (g.commissionBoard[1] = structuredClone(shown)))
    expect(take(before, 'stolen-relic').scenario).toMatchObject({
      ...{ commission: shown, floorCount: 9, honors: true },
      goal: { definitionId: 'stolen-relic', treasure: { definitionId: 'temple-relic', taken: false } },
    })
  })
  test('INV-08〜10, 24, 33, 35: 本物の題材で作った一覧のどの依頼も受けられ、不変条件を満たす', async () => {
    const real = { rules, tables: { ...tables, scenarioParts: realParts as ScenarioParts } }
    const { createDungeon } = await import('../../src/domain/generation.ts')
    await fc.assert(
      fc.property(seeds, fc.nat({ max: 2 }), (seed, index) => {
        const context = { ...real, dice: createDice(seed), createDungeon }
        const opened = execute(fresh(), OPEN, context)
        if (opened.type === 'Rejected') throw new Error(opened.reason)
        const goal = opened.game.commissionBoard[index]?.goalId ?? ''
        const taken = execute(opened.game, accept(goal), context)
        if (taken.type === 'Rejected') throw new Error(taken.reason)
        expect(findViolations(taken.game, real)).toEqual([])
        expect(taken.game.scenario?.goal.definitionId).toBe(goal)
      }),
      { numRuns: 30 },
    )
  })
  test('受けている依頼があるか、一覧にない依頼なら拒否する', () => {
    for (const status of TAKEN)
      expectRejected(withCommission(status), accept('stolen-relic'), 'CommissionAccepted')
    expectRejected(withCommission('Abandoned'), accept('old-tomb'), 'NotOnBoard')
    expectRejected(fresh(), accept('stolen-relic'), 'NotOnBoard')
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
    const before = withCommission('Completed', (g) => (g.guildTrust.reports = 4))
    const after = accepted(before, report(1), dice())
    expect(after.guildTrust).toEqual({ reports: 5 })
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
    // 4つの目的から3つを選ぶ、全ての組が出る
    expect(new Set(sets).size).toBe(4)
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
