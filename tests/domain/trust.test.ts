import { describe, expect, test } from 'vitest'
import realParts from '../../src/data/t14-scenario-parts.json' with { type: 'json' }
import { createDice } from '../../src/domain/dice.ts'
import type { Game } from '../../src/domain/game.ts'
import { createDungeon } from '../../src/domain/generation.ts'
import { createBoard, needsTraining } from '../../src/domain/guild.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { reservedIds, type Tables } from '../../src/domain/tables.ts'
import { execute, type Command, type Context } from '../../src/domain/turn.ts'
import type { Commission } from '../../src/generated/save-data.ts'
import type { ScenarioParts } from '../../src/generated/t14-scenario-parts.ts'
import { trustOf } from '../schema/sample.ts'
import { commissionOf, withCommission } from './commissions.ts'
import { data, gameIn, rules, tables } from './games.ts'
import { accepted } from './operate.ts'
import { spread } from './seeds.ts'

// 信頼の段階、予兆、悪い魔法使い、おまけ（REQ-295〜302, 305、INV-40〜43）。遷移のモデルは docs/models/quint/guild.qnt

type Stage = Game['guildTrust']['stage']
type Rank = NonNullable<Commission['rank']>
type Trust = Game['guildTrust']

const OPEN: Command = { type: 'OpenGuild' }
const REPORT: Command = { type: 'ReportCommission', receiver: 1 }
const ABANDON: Command = { type: 'AbandonCommission', confirmed: true }
const OMENS = ['omen-raven', 'omen-comet', 'omen-plague', 'omen-silence']
/** 段階ごとの一覧の3件（docs/requirements/glossary.md の「信頼の段階」） */
const BOARDS: Record<Stage, readonly Rank[]> = {
  Newcomer: ['Minor', 'Minor', 'Minor'],
  Trusted: ['Main', 'Minor', 'Minor'],
  Omens: ['Omen', 'Main', 'Minor'],
  WizardHunt: ['EvilWizard', 'Main', 'Minor'],
  RabbitHunt: ['RabbitSlaying', 'EvilWizard', 'Minor'],
  BeastHunt: ['BeastSlaying', 'RabbitSlaying', 'EvilWizard'],
  Legend: ['BeastSlaying', 'RabbitSlaying', 'EvilWizard'],
}
const STAGES = Object.keys(BOARDS) as Stage[]
const GOALS: Record<Rank, string> = {
  ...{ Minor: 'lost-ring', Main: 'captive-princess', Omen: 'omen-raven' },
  ...{ EvilWizard: 'wizard-hunt', RabbitSlaying: 'rabbit-hunt', BeastSlaying: 'beast-hunt' },
}
const ranksOf = ({ commissionBoard }: Game) => commissionBoard.map(({ rank }) => rank)
const dice = (seed: readonly number[] = [1, 2, 3, 4]) => createDice(seed)

/** 依頼を受けていない街。一覧は、段階の表のとおり */
const idle = (guildTrust: Trust, level = 1): Game => ({
  ...gameIn('Town', (g) => {
    g.roster.forEach((c) => (c.level = level))
  }),
  ...{ scenario: null, dungeon: null, guildTrust },
  commissionBoard: BOARDS[guildTrust.stage].map((rank, i) =>
    commissionOf(rank === 'Minor' ? (['herbs', 'lost-ring', 'stray-miner'][i] ?? '') : GOALS[rank]),
  ),
})
/** その格の依頼の、報告待ち。一覧には、その依頼と、表の残りを並べる */
const waiting = (rank: Rank | null, guildTrust: Trust, level = 1, goal = GOALS[rank ?? 'Main']): Game =>
  withCommission('Completed', (g) => {
    g.roster.forEach((c) => (c.level = level))
    g.guildTrust = structuredClone<unknown>(guildTrust) as typeof g.guildTrust
    const taken = commissionOf(goal, { rank, reward: { gold: 100, items: [] } })
    if (!g.scenario) throw new Error('見本に依頼がない')
    g.scenario.commission = taken
    g.scenario.goal.definitionId = goal
    const others = [...BOARDS[rank === null ? 'Newcomer' : guildTrust.stage]]
    others.splice(rank === null ? 0 : others.indexOf(rank), 1)
    g.commissionBoard = [
      structuredClone(taken),
      ...others.map((other, i) =>
        commissionOf(other === 'Minor' ? (['herbs', 'stray-miner'][i] ?? '') : GOALS[other]),
      ),
    ]
  })

describe('REQ-295, 299〜301、INV-41, 43: 段階ごとの一覧', () => {
  test.each(STAGES)('%s の一覧は、用語集の表のとおりで、同じ目的は並ばない', (stage) => {
    for (const seed of spread) {
      const game = { ...gameIn('Town'), guildTrust: trustOf(stage) }
      const board = createBoard(game, { rules, tables, dice: dice(seed) })
      expect(board.map(({ rank }) => rank)).toEqual(BOARDS[stage])
      expect(new Set(board.map(({ goalId }) => goalId)).size).toBe(3)
    }
  })
  test('REQ-308: どの段階でも、最初の小さな依頼をパーティのレベルに合わせる', () => {
    for (const stage of ['Trusted', 'Omens', 'WizardHunt', 'RabbitHunt'] as const)
      for (const seed of spread.slice(0, 30)) {
        const board = createBoard(idle(trustOf(stage), 5), { rules, tables, dice: dice(seed) })
        expect(board.find(({ rank }) => rank === 'Minor')?.recommendedLevel).toBe(5)
      }
  })
})

describe('REQ-295、INV-40: 信頼の段階', () => {
  const { minorReports, mainReports, masterLevel, omenReports } = rules.guild.advance
  test('件数とレベルは、用語集のとおり', () => {
    expect([minorReports, masterLevel, mainReports, omenReports]).toEqual([5, 13, 2, 3])
  })
  /** 段階ごとの、あと1件の報告で進むときの、報告する依頼と、報告の前後の信頼 */
  const STEPS: readonly [Rank, Trust, Trust][] = [
    ['Minor', trustOf('Newcomer', { minor: 4 }), trustOf('Trusted', { minor: 5 })],
    ['Main', trustOf('Trusted', { main: 1 }), trustOf('Omens', { main: 2 })],
    [
      'Omen',
      trustOf('Omens', {}, ['omen-comet', 'omen-plague']),
      trustOf('WizardHunt', {}, ['omen-comet', 'omen-plague', 'omen-raven']),
    ],
    ['EvilWizard', trustOf('WizardHunt'), trustOf('RabbitHunt', { evilWizard: 1 })],
    ['RabbitSlaying', trustOf('RabbitHunt'), trustOf('BeastHunt', { rabbitSlaying: 1 })],
    ['BeastSlaying', trustOf('BeastHunt'), trustOf('Legend', { beastSlaying: 1 })],
  ]
  test.each(STEPS)(
    '%s の報告で、条件を満たすと1つ進み、一覧は新しい段階のものになる',
    (rank, before, after) => {
      const game = accepted(waiting(rank, before, 13), REPORT, dice())
      expect(game.guildTrust).toEqual(after)
      expect(ranksOf(game)).toEqual(BOARDS[after.stage])
      // レベルを調べるのは、メイン依頼に進むときだけ
      const low = accepted(waiting(rank, before, 1), REPORT, dice()).guildTrust.stage
      expect(low).toBe(rank === 'Minor' ? 'Newcomer' : after.stage)
    },
  )
  test('件数が足りなければ、数だけ増えて、段階は進まない', () => {
    for (const [rank, before, after] of [
      ['Minor', trustOf('Newcomer', { minor: 3 }), trustOf('Newcomer', { minor: 4 })],
      ['Main', trustOf('Trusted'), trustOf('Trusted', { main: 1 })],
      ['Omen', trustOf('Omens', {}, ['omen-comet']), trustOf('Omens', {}, ['omen-comet', 'omen-raven'])],
      // 段階を進めない依頼の報告
      ['Minor', trustOf('Trusted', { minor: 5 }), trustOf('Trusted', { minor: 6 })],
      ['Main', trustOf('Omens', { main: 2 }), trustOf('Omens', { main: 3 })],
      ['EvilWizard', trustOf('RabbitHunt', { evilWizard: 1 }), trustOf('RabbitHunt', { evilWizard: 2 })],
      ['BeastSlaying', trustOf('Legend', { beastSlaying: 1 }), trustOf('Legend', { beastSlaying: 2 })],
    ] as const) {
      const game = accepted(waiting(rank, before, 13), REPORT, dice())
      expect(game.guildTrust, rank).toEqual(after)
      expect(ranksOf(game), rank).toEqual(BOARDS[after.stage])
    }
  })
  test('1回の報告で進むのは、1つだけ', () => {
    const before = trustOf('Newcomer', { minor: 4, main: 9 })
    expect(accepted(waiting('Minor', before, 13), REPORT, dice()).guildTrust.stage).toBe('Trusted')
  })
  test('格を持たない古い依頼の報告は、小さな依頼として数える', () => {
    const game = accepted(waiting(null, trustOf('Newcomer', { minor: 4 }), 13), REPORT, dice())
    expect(game.guildTrust).toEqual(trustOf('Trusted', { minor: 5 }))
    expect(ranksOf(game)).toEqual(BOARDS.Trusted)
  })
  test('REQ-296: レベルが足りなければ進まず、腕を上げるよう促す', () => {
    const game = accepted(waiting('Minor', trustOf('Newcomer', { minor: 4 }), 12), REPORT, dice())
    expect(game.guildTrust).toEqual(trustOf('Newcomer', { minor: 5 }))
    expect(needsTraining(game, rules)).toBe(true)
    // 受けている間と、件数が足りない間と、ほかの段階では促さない
    expect(needsTraining(waiting('Minor', trustOf('Newcomer', { minor: 5 }), 12), rules)).toBe(false)
    expect(needsTraining(idle(trustOf('Newcomer', { minor: 4 })), rules)).toBe(false)
    expect(needsTraining(idle(trustOf('Newcomer', { minor: 5 }), 13), rules)).toBe(false)
    expect(needsTraining(idle(trustOf('Trusted', { minor: 5 })), rules)).toBe(false)
  })
  test('REQ-295: 報告の後で腕を上げれば、次に開いたときに進む。件数は超えていてもよい', () => {
    for (const minor of [5, 9]) {
      const low = accepted(waiting('Minor', trustOf('Newcomer', { minor: minor - 1 }), 12), REPORT, dice())
      const grown = { ...low, roster: low.roster.map((c) => ({ ...c, level: 13 })) }
      expect(accepted(grown, OPEN, dice()).guildTrust).toEqual(trustOf('Trusted', { minor }))
    }
  })
  test.each(['Ok', 'Lost'] as const)('1人でもマスターレベルなら進む（2人目が %s）', (status) => {
    const before = idle(trustOf('Newcomer', { minor: 5 }), 1)
    const [hero] = before.roster
    if (!hero) throw new Error('見本に名簿がない')
    const hp = status === 'Ok' ? 1 : 0
    const second = { ...hero, id: 2, name: '二人目', level: 13, inventory: [], status, hp }
    const game: Game = {
      ...before,
      roster: [hero, second, ...before.roster.slice(1).filter(({ id }) => id !== 2)],
      party: { ...before.party, members: [hero.id, 2] },
    }
    expect(needsTraining(game, rules)).toBe(false)
    expect(accepted(game, OPEN, dice()).guildTrust.stage).toBe('Trusted')
  })
  test('REQ-302: 条件を満たしていても、中止では進まず、次に開いたときに進む', () => {
    const before = waiting('Minor', trustOf('Newcomer', { minor: 5 }), 13)
    if (!before.scenario) throw new Error('見本に依頼がない')
    const active: Game = { ...before, scenario: { ...before.scenario, status: 'Active' } }
    const run = (game: Game, command: Command) => {
      const result = execute(game, command, { ...data, dice: dice() })
      if (result.type === 'Rejected') throw new Error(result.reason)
      return result.game
    }
    const ended = run(active, ABANDON)
    expect([ended.guildTrust.stage, ranksOf(ended)]).toEqual(['Newcomer', BOARDS.Newcomer])
    expect(run(ended, OPEN).guildTrust.stage).toBe('Trusted')
  })
  test('REQ-284: 出し続ける依頼も、報告のたびに中身を作り直す', () => {
    const before = waiting('BeastSlaying', trustOf('Legend', { beastSlaying: 1 }))
    const boards = spread.slice(0, 30).map((seed) => accepted(before, REPORT, dice(seed)).commissionBoard)
    for (const i of [0, 1, 2]) expect(new Set(boards.map((b) => b[i]?.reward.gold)).size).toBeGreaterThan(1)
  })
  test('依頼を受けていなければ、ギルドを開いたときにも進み、一覧を作り直す', () => {
    const before = idle(trustOf('Newcomer', { minor: 5 }), 13)
    for (const commissionBoard of [before.commissionBoard, []]) {
      const after = accepted({ ...before, commissionBoard }, OPEN, dice())
      expect(after.guildTrust).toEqual(trustOf('Trusted', { minor: 5 }))
      expect(ranksOf(after)).toEqual(BOARDS.Trusted)
      // もう一度開いても、変わらない
      expect(accepted(after, OPEN)).toEqual(after)
    }
  })
  test('依頼を受けている間は、ギルドを開いても進まない', () => {
    const before = waiting('Minor', trustOf('Newcomer', { minor: 5 }), 13)
    expect(accepted(before, OPEN)).toEqual(before)
  })
  test.each(['Ok', 'Dead', 'Ashes', 'Lost'] as const)('%s の者のレベルも数える', (status) => {
    const before = idle(trustOf('Newcomer', { minor: 5 }), 13)
    const hp = status === 'Ok' ? 1 : 0
    const roster = before.roster.map((c) => ({ ...c, status, hp }))
    expect(accepted({ ...before, roster }, OPEN, dice()).guildTrust.stage).toBe('Trusted')
  })
  test('パーティにいない者のレベルは数えない', () => {
    const before = idle(trustOf('Newcomer', { minor: 5 }), 13)
    const alone = { ...before, party: { ...before.party, members: [] } }
    expect(accepted(alone, OPEN)).toEqual(alone)
  })
  test('REQ-302: 中止しても、段階と報告の数は変わらない', () => {
    for (const [rank, trust] of STEPS) {
      const before = waiting(rank, trust)
      if (!before.scenario) throw new Error('見本に依頼がない')
      const active: Game = { ...before, scenario: { ...before.scenario, status: 'Active' } }
      // 見本の中身はボスを倒した後なので、不変条件は調べない
      const result = execute(active, ABANDON, { ...data, dice: dice() })
      if (result.type === 'Rejected') throw new Error(result.reason)
      expect(result.game.guildTrust).toEqual(trust)
      expect(ranksOf(result.game)).toEqual(BOARDS[trust.stage])
    }
  })
})

test('REQ-285, 306: 版6で受けた小さな依頼を含めて一覧を作っても、同じ目的は並ばない', () => {
  const before = waiting(null, trustOf('Newcomer', { minor: 2 }), 1, 'lost-ring')
  for (const seed of spread) {
    // accepted は、不変条件も調べる
    const { commissionBoard } = accepted({ ...before, commissionBoard: [] }, OPEN, dice(seed))
    expect(new Set(commissionBoard.map(({ goalId }) => goalId)).size).toBe(3)
    expect(commissionBoard.map(({ rank }) => rank)).toEqual([null, 'Minor', 'Minor'])
  }
})

describe('REQ-297: 予兆', () => {
  test('まだ解決していない題材だけを、どれも選ぶ', () => {
    for (const solved of [[], ['omen-raven'], ['omen-comet', 'omen-silence']]) {
      const game = idle(trustOf('Omens', {}, solved))
      const drawn = spread.map(
        (seed) => createBoard(game, { rules, tables, dice: dice(seed) })[0]?.goalId ?? '',
      )
      expect(new Set(drawn)).toEqual(new Set(OMENS.filter((id) => !solved.includes(id))))
    }
  })
  test('中止した予兆は、また出ることがある', () => {
    const before = withCommission('Active', (g) => {
      g.guildTrust = trustOf('Omens')
      const taken = commissionOf('omen-raven')
      if (!g.scenario) throw new Error('見本に依頼がない')
      g.scenario.commission = taken
      g.scenario.goal.definitionId = 'omen-raven'
      g.commissionBoard = [structuredClone(taken), commissionOf('old-tomb'), commissionOf('herbs')]
    })
    const drawn = spread.map((seed) => accepted(before, ABANDON, dice(seed)).commissionBoard[0]?.goalId)
    expect(drawn).toContain('omen-raven')
  })
})

// --- 本物の題材 ------------------------------------------------------------------

const real: Tables = { ...tables, scenarioParts: realParts as ScenarioParts }
const own = { rules, tables: real }
/** その段階の1件目を受ける */
function begin(stage: Stage, seed: readonly number[], index = 0): Game {
  const context: Context = { ...own, dice: dice(seed), createDungeon }
  const opened = execute({ ...idle(trustOf(stage)), commissionBoard: [] }, OPEN, context)
  if (opened.type === 'Rejected') throw new Error(opened.reason)
  const commission = opened.game.commissionBoard[index]?.goalId ?? ''
  const taken = execute(opened.game, { type: 'AcceptCommission', commission }, context)
  if (taken.type === 'Rejected') throw new Error(taken.reason)
  expect(findViolations(taken.game, own)).toEqual([])
  return taken.game
}
const monstersIn = ({ scenario, dungeon }: Game) =>
  new Set([
    ...(scenario?.letterMap ?? []).flatMap(({ formation }) => formation.map(({ monsterId }) => monsterId)),
    ...(dungeon?.floors ?? []).flatMap(({ monsters }) =>
      monsters.flatMap(({ groups }) => groups.map(({ monsterId }) => monsterId)),
    ),
  ])
const { beastTier } = tables.monsters
const SPECIAL = new Set(beastTier.encounters.flatMap(({ monsters }) => monsters))

test('REQ-141, 256: 称号と ABRIEL を得られるのは、悪い魔法使いの討伐だけ', () => {
  for (const [stage, index, expected] of [
    ['Newcomer', 0, false],
    ['Trusted', 0, false],
    ['Omens', 0, false],
    ['WizardHunt', 0, true],
    ['RabbitHunt', 0, false],
    ['RabbitHunt', 1, true],
    ['BeastHunt', 0, false],
  ] as const)
    expect(begin(stage, [1, 2, 3, 4], index).scenario?.honors, `${stage} ${index}`).toBe(expected)
})
test('REQ-300, 301: おまけの依頼者、依頼文、階数、ボスは決まっている', () => {
  for (const [stage, clientId, floorCount, monsterId] of [
    ['RabbitHunt', 'tim', 3, 'caerbannog-rabbit'],
    ['BeastHunt', 'kingdom', 6, 'legendary-black-beast'],
  ] as const) {
    const letters = new Set<string>()
    for (const seed of spread.slice(0, 20)) {
      const { scenario } = begin(stage, seed)
      expect(scenario).toMatchObject({
        ...{ floorCount, commission: { clientId, floorCount } },
        goal: { boss: { monsterId } },
      })
      letters.add(`${scenario?.commission?.goalId}/${scenario?.commission?.backgroundId}`)
    }
    expect(letters.size).toBe(1)
  }
})
test('REQ-305: Legendary Black Beast of Arrrghhh 討伐では、特別なモンスターの編成を、全ての階に割り当てる', () => {
  for (const seed of spread.slice(0, 20)) {
    const { scenario } = begin('BeastHunt', seed)
    const rows = scenario?.letterMap ?? []
    expect(new Set(rows.map(({ depth }) => depth)).size).toBe(6)
    for (const { formation } of rows)
      for (const { monsterId } of formation) expect(SPECIAL).toContain(monsterId)
    for (let depth = 1; depth <= 6; depth++) {
      const here = rows.filter((row) => row.depth === depth && !row.strongWanderer)
      expect(here).toHaveLength(rules.monster.formations)
    }
  }
})
test('INV-42: 特別なモンスターと最後のボスは、ほかの依頼に現れない', () => {
  const allowed: Partial<Record<Rank, string>> = {
    ...{ EvilWizard: 'great-wizard', RabbitSlaying: 'caerbannog-rabbit' },
    BeastSlaying: 'legendary-black-beast',
  }
  const last = Object.values(allowed)
  for (const stage of STAGES)
    for (const [index, rank] of BOARDS[stage].entries())
      for (const seed of spread.slice(0, 4)) {
        const found = monstersIn(begin(stage, seed, index))
        expect(
          last.filter((id) => found.has(id)),
          rank,
        ).toEqual(last.filter((id) => id === allowed[rank]))
        if (rank !== 'BeastSlaying') expect([...found].filter((id) => SPECIAL.has(id))).toEqual([])
      }
})
test('REQ-246: 特別なモンスターと、全てのボスは、召喚と ABRIEL の増援に使わない', () => {
  const reserved = [...reservedIds(real)]
  expect(reserved).toEqual(expect.arrayContaining([...SPECIAL]))
  expect(reserved).toEqual(
    expect.arrayContaining(real.scenarioParts.goals.flatMap(({ boss }) => boss?.monster ?? [])),
  )
})
