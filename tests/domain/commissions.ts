import type { Game } from '../../src/domain/game.ts'
import { createBoard } from '../../src/domain/guild.ts'
import { createScenario } from '../../src/domain/scenario.ts'
import { execute, type Context } from '../../src/domain/turn.ts'
import type { Commission, Floor, SaveData, Scenario } from '../../src/generated/save-data.ts'
import { gameIn } from './games.ts'

// 冒険者ギルドの依頼の見本

/** 一覧を作り、その1件目の依頼の中身を作る */
export const drawScenario = (context: Pick<Context, 'dice' | 'rules' | 'tables'>): Scenario =>
  createScenario(must(createBoard(context)[0]), context)

/** ギルドを開いて、一覧の1件目を受ける */
export function takeCommission(before: Game, context: Context): Game {
  const opened = execute({ ...before, scenario: null, dungeon: null }, { type: 'OpenGuild' }, context)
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

/** 一覧に載せる依頼 */
export const commissionOf = (goalId: string, change: Partial<Commission> = {}): Commission => ({
  ...{ goalId, clientId: `${goalId}-guard`, backgroundId: `${goalId}-rumor`, floorCount: 5 },
  ...{ strengthRange: { shallowest: 1, deepest: 10 }, recommendedLevel: 13 },
  reward: { gold: 100, items: ['staff'] },
  ...change,
})

/** 受けている依頼と、それを含む一覧を持たせる */
export function giveCommission(g: Saved): void {
  scenario(g).commission = commissionOf('captive-princess')
  g.commissionBoard = ['captive-princess', 'stolen-relic', 'lost-child'].map((goal) => commissionOf(goal))
  g.guildTrust = { reports: 4 }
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
    g.commissionBoard = [taken(), commissionOf('stolen-relic'), commissionOf('lost-child')]
    edit(g)
  })
