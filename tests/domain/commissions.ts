import type { Game } from '../../src/domain/game.ts'
import { createBoard } from '../../src/domain/guild.ts'
import { createScenario } from '../../src/domain/scenario.ts'
import { execute, type Context } from '../../src/domain/turn.ts'
import type { Commission, Floor, SaveData, Scenario } from '../../src/generated/save-data.ts'
import { trustOf } from '../schema/sample.ts'
import { gameIn, tables } from './games.ts'

// 冒険者ギルドの依頼の見本

/** 段階が Trusted の一覧を作り、1件目のメイン依頼の中身を作る */
export const drawScenario = (context: Pick<Context, 'dice' | 'rules' | 'tables'>): Scenario =>
  createScenario(must(createBoard(trusted(gameIn('Town')), context)[0]), context)

const trusted = (game: Game): Game => ({ ...game, guildTrust: trustOf('Trusted') })

/** 段階が Trusted のギルドを開いて、1件目のメイン依頼を受ける */
export function takeCommission(before: Game, context: Context): Game {
  const opened = execute(
    { ...trusted(before), scenario: null, dungeon: null },
    { type: 'OpenGuild' },
    context,
  )
  if (opened.type === 'Rejected') throw new Error(opened.reason)
  const commission = must(opened.game.commissionBoard[0]).goalId
  const taken = execute(opened.game, { type: 'AcceptCommission', commission }, context)
  if (taken.type === 'Rejected') throw new Error(taken.reason)
  return taken.game
}

type Saved = SaveData['game']

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('見本にない')
  return value
}
const floor = (g: Saved, depth = 1): Floor => must(g.dungeon?.floors[depth - 1])
const scenario = (g: Saved): Scenario => must(g.scenario)

/** イベントA が起きて、与えられたキーアイテムを持っている */
export function giveKeyItem(g: Saved): void {
  must(scenario(g).events[0]).occurred = true
  floor(g).oneTimeEvents = []
  must(scenario(g).keyItems[0]).state = 'Held'
}
/** 通行条件を達成して、キーアイテムを使った */
export function openPassage(g: Saved): void {
  giveKeyItem(g)
  must(scenario(g).keyItems[0]).state = 'Used'
  must(scenario(g).conditions[0]).achieved = true
}
/** ボスを倒して、目的を果たした */
export function achieveGoal(g: Saved): void {
  openPassage(g)
  floor(g, 5).monsters.pop()
  must(scenario(g).goal.boss).defeated = true
  scenario(g).status = 'GoalMet'
}

/** 集める品か倒す相手の要る依頼の、見本の値 */
function quarryOf(goalId: string): Pick<Commission, 'collection' | 'target'> {
  const goal = tables.scenarioParts.goals.find(({ id }) => id === goalId)
  const isHunt = goal?.kind === 'Slaying' && goal.boss === null
  const formation = [{ monsterId: 'm1', min: 1, max: 2 }]
  return {
    collection: goal?.collects ? { definitionId: goal.collects, count: 3 } : null,
    target: isHunt ? { formation, isLarge: false } : null,
  }
}
/** 依頼の格。もう使わない行の依頼は、格を持たない */
function rankOf(goalId: string): Commission['rank'] {
  const rank = tables.scenarioParts.goals.find(({ id }) => id === goalId)?.rank
  return rank === undefined || rank === 'Retired' ? null : rank
}
/** 一覧に載せる依頼 */
export const commissionOf = (goalId: string, change: Partial<Commission> = {}): Commission => ({
  ...{
    goalId,
    rank: rankOf(goalId),
    clientId: `${goalId}-guard`,
    backgroundId: `${goalId}-rumor`,
    floorCount: 5,
  },
  ...{ strengthRange: { shallowest: 1, deepest: 10 }, recommendedLevel: 13 },
  ...{ capsStrength: false, ...quarryOf(goalId) },
  reward: { gold: 100, items: ['staff'] },
  ...change,
})

/** 受けている依頼と、それを含む一覧を持たせる */
export function giveCommission(g: Saved): void {
  scenario(g).commission = commissionOf('captive-princess')
  g.commissionBoard = ['captive-princess', 'lost-ring', 'stray-miner'].map((goal) => commissionOf(goal))
  g.guildTrust = trustOf('Trusted', { minor: 5, main: 1 })
}

/** 一覧があり、その1件目を受けて status になったゲーム。Reported と Abandoned でも、一覧に残しておく */
export const withCommission = (
  status: Scenario['status'],
  edit: (save: Saved) => void = () => undefined,
  reward: Commission['reward'] = { gold: 100, items: ['staff'] },
  mode: 'Town' | 'Camp' = 'Town',
): Game =>
  gameIn(mode, (g) => {
    if (status === 'GoalMet' || status === 'Completed' || status === 'Reported') achieveGoal(g)
    scenario(g).status = status
    const taken = () => commissionOf('captive-princess', { reward: structuredClone(reward) })
    scenario(g).commission = taken()
    g.commissionBoard = [taken(), commissionOf('lost-ring'), commissionOf('stray-miner')]
    g.guildTrust = trustOf('Trusted', { minor: 5 })
    edit(g)
  })
