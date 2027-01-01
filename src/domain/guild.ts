import type { Commission } from '../generated/save-data.ts'
import { itemAt } from './arrays.ts'
import { shuffle } from './dice.ts'
import { definitionOf, withCharacters } from './equipment.ts'
import type { DeepReadonly, Game } from './game.ts'
import { membersInOrder } from './party.ts'
import { renewDungeon } from './renewal.ts'
import { accept, reject, type Accepted, type Context, type Reason, type Rejected } from './result.ts'
import { createTarget } from './encounters.ts'
import { createScenario } from './scenario.ts'
import { shareAmongAll } from './shop.ts'
import { strengthAt } from './strength.ts'
import { hasTarget, rowOf } from './tables.ts'

// 冒険者ギルド（ADR 0006）。依頼の一覧を作り、依頼を受け、報告して報酬を受け取る

export type GuildCommand =
  /** 一覧がなければ作る（REQ-285）。ギルドに入るときに1回だけ行う */
  | { readonly type: 'OpenGuild' }
  /** commission は、目的の ID。一覧の中で重ならない */
  | { readonly type: 'AcceptCommission'; readonly commission: string }
  /** receiver は、報酬の品を受け取る者。品がなければ使わない */
  | { readonly type: 'ReportCommission'; readonly receiver: number | null }
  | { readonly type: 'AbandonCommission'; readonly confirmed: boolean }

/** 一覧に載せる依頼の数（INV-35） */
export const BOARD_SIZE = 3

type Drawing = Pick<Context, 'dice' | 'rules' | 'tables'>
type Scenario = NonNullable<Game['scenario']>
type Member = Game['roster'][number]

/** 受けていて、まだ報告も中止もしていないか（INV-33） */
export const isOngoing = ({ status }: Pick<Scenario, 'status'>): boolean =>
  status === 'Active' || status === 'GoalMet' || status === 'Completed'

/** 呼ぶ側が、街の入力待ちであることを確かめておく */
export function executeGuild(game: Game, command: GuildCommand, context: Context): Accepted | Rejected {
  const { scenario } = game
  switch (command.type) {
    case 'OpenGuild':
      return accept(game.commissionBoard.length > 0 ? game : openBoard(game, context))
    // キーアイテムとワープ先はシナリオが持つので、置き換えれば前のものは消える（REQ-145）
    case 'AcceptCommission': {
      if (scenario && isOngoing(scenario)) return reject('CommissionAccepted')
      const commission = game.commissionBoard.find(({ goalId }) => goalId === command.commission)
      if (!commission) return reject('NotOnBoard')
      const accepted = createScenario(commission, context)
      return accept({ ...game, scenario: accepted, ...renewDungeon(game, accepted, context) })
    }
    case 'ReportCommission':
      return report(game, command.receiver, context)
    case 'AbandonCommission':
      if (scenario?.status !== 'Active') return reject('NoActiveCommission')
      if (!command.confirmed) return reject('NeedsConfirmation')
      return accept({
        ...game,
        scenario: { ...scenario, status: 'Abandoned' },
        commissionBoard: createBoard(game, context),
      })
  }
}

type Difficulty = Drawing['rules']['guild']['main']

// --- 一覧 ----------------------------------------------------------------------

/** 一覧に並べる、小さな依頼の数。1件目は、今のパーティに合わせる（REQ-308） */
const MINOR_COUNT = 2

/** 新しい一覧（REQ-306, 308）。小さな依頼と、そのほかの依頼を並べる。kept があれば、そのほかの依頼の代わりに残す */
export function createBoard(
  game: Game,
  context: Drawing,
  kept?: DeepReadonly<Commission>,
): DeepReadonly<Commission>[] {
  const { dice, rules, tables } = context
  const drawGoals = (rank: 'Minor' | 'Main', count: number) => {
    const goals = tables.scenarioParts.goals.filter((goal) => goal.rank === rank && goal.id !== kept?.goalId)
    return shuffle({ kind: 'GoalOrder' }, goals, dice).slice(0, count)
  }
  const { main, minor } = rules.guild
  const minors = drawGoals('Minor', MINOR_COUNT).map(({ id }, i) =>
    createCommission(
      id,
      i === 0 ? suitedFor(game, minor) : dice.pick({ kind: 'Difficulty' }, minor),
      context,
    ),
  )
  if (kept) return [kept, ...minors]
  return [...minors, ...drawGoals('Main', 1).map(({ id }) => createCommission(id, main, context))]
}

/** パーティで最も高いレベル以下の、最も高い難易度（REQ-308）。死亡や Lost の者も数え、誰もいなければ 1 とする */
function suitedFor(game: Game, difficulties: DeepReadonly<Difficulty[]>): DeepReadonly<Difficulty> {
  const highest = Math.max(1, ...membersInOrder(game).map(({ level }) => level))
  const suited = difficulties.findLast(({ recommendedLevel }) => recommendedLevel <= highest)
  if (!suited) throw new Error('rules.json に、目安のレベルが 1 の難易度がない')
  return suited
}

/** 最初の一覧を作る。受けている依頼があれば残す。ギルドができる前に受けたものなら、依頼者と報酬を決める（REQ-285） */
function openBoard(game: Game, context: Drawing): Game {
  const { scenario } = game
  if (!scenario || !isOngoing(scenario)) return { ...game, commissionBoard: createBoard(game, context) }
  const { goal, floorCount } = scenario
  const commission =
    scenario.commission ?? createCommission(goal.definitionId, context.rules.guild.main, context, floorCount)
  return {
    ...game,
    scenario: { ...scenario, commission },
    commissionBoard: createBoard(game, context, commission),
  }
}

/** 依頼文に示すことを、全て決める（REQ-25, 283, 306）。floorCount は、階数が決まっているとき */
function createCommission(
  goalId: string,
  { floors, gold, minItems, maxItems, strengthRange, recommendedLevel }: DeepReadonly<Difficulty>,
  context: Drawing,
  floorCount = context.dice.roll({ kind: 'FloorCount' }, floors.min, floors.max),
): Commission {
  const { dice, rules, tables } = context
  const goal = rowOf(tables.scenarioParts.goals, goalId)
  const count = dice.roll({ kind: 'RewardItemCount' }, minItems, maxItems)
  // 小さな依頼では、強い徘徊者も深い報酬も、範囲の上限で止める（REQ-293）
  const capsStrength = goal.rank === 'Minor'
  const { min, max, perFloor } = rules.guild.collection
  const more = (floorCount - 1) * perFloor
  // 標的は、最下階より1段深い編成。どの依頼でも、範囲の上限まで（REQ-304）
  const targetStrength = strengthAt(
    { floorCount, commission: { strengthRange, capsStrength: true } },
    floorCount,
    1,
  )
  return {
    goalId,
    clientId: dice.pick({ kind: 'Client' }, goal.clients),
    backgroundId: dice.pick({ kind: 'Background' }, goal.backgrounds).id,
    floorCount,
    strengthRange: { ...strengthRange },
    capsStrength,
    recommendedLevel,
    collection:
      goal.collects === null
        ? null
        : {
            definitionId: goal.collects,
            count: dice.roll({ kind: 'CollectionCount' }, min + more, max + more),
          },
    target: hasTarget(goal) ? createTarget(targetStrength, context) : null,
    reward: {
      gold: dice.roll({ kind: 'RewardGold' }, gold.min, gold.max) * floorCount * gold.unit,
      items: drawRewardItems(strengthRange.deepest, count, context),
    },
  }
}

/** 報酬の品（REQ-307）。T-13 の段階の区分を、確率の比で選ぶ。受け取ってすぐ困らないように、呪われた品は除く */
function drawRewardItems(tier: number, count: number, { dice, tables }: Drawing): string[] {
  const { chests, itemGroups } = tables.treasures
  const groups = itemAt(chests, tier - 1).items.flatMap(({ group, percent }) => {
    const items = rowOf(itemGroups, group).items.filter((id) => !definitionOf(id, tables).cursed)
    return items.length > 0 ? [{ items, percent }] : []
  })
  const total = groups.reduce((sum, { percent }) => sum + percent, 0)
  return Array.from({ length: count }, () => {
    let left = dice.roll({ kind: 'RewardItemGroup' }, 1, total)
    const chosen = groups.find(({ percent }) => (left -= percent) <= 0)
    if (!chosen) throw new Error('報酬の品の区分がない')
    return dice.pick({ kind: 'RewardItem' }, chosen.items)
  })
}

// --- 報告 ----------------------------------------------------------------------

/** 報告できない理由。受け取る者を選ぶ前に分かるもの（REQ-289, 290）。報告できるなら null */
export function reportObstacle(game: Game): Reason | null {
  const { scenario } = game
  if (!scenario || !isOngoing(scenario)) return 'NothingToReport'
  if (scenario.status !== 'Completed') return 'NotCompleted'
  const members = membersInOrder(game)
  if (members.length === 0) return 'NobodyInParty'
  if (!scenario.commission) return 'RewardUndecided'
  const hasItems = scenario.commission.reward.items.length > 0
  return hasItems && !members.some(canReceive) ? 'InvalidReceiver' : null
}

/** 報酬の品を受け取れるか。空きは見ない（REQ-288） */
export const canReceive = ({ status }: Pick<Member, 'status'>): boolean => status !== 'Lost'

function report(game: Game, receiver: number | null, context: Context): Accepted | Rejected {
  const obstacle = reportObstacle(game)
  if (obstacle) return reject(obstacle)
  const { scenario } = game
  if (!scenario?.commission) throw new Error('報告する依頼がない')
  const { gold, items } = scenario.commission.reward
  const members = membersInOrder(game)
  const chosen = items.length === 0 ? members[0] : members.find(({ id }) => id === receiver)
  if (!chosen || (items.length > 0 && !canReceive(chosen))) return reject('InvalidReceiver')
  if (chosen.inventory.length + items.length > context.rules.limits.inventory) return reject('NoRoom')

  const received = items.map((definitionId, i) => ({
    item: { id: game.nextId + i, definitionId, quantity: 1, curseKnown: false },
    equipped: false,
  }))
  const supplied = withCharacters(game, { ...chosen, inventory: [...chosen.inventory, ...received] })
  return accept({
    ...shareAmongAll(supplied, gold, chosen.id),
    nextId: game.nextId + items.length,
    scenario: { ...scenario, status: 'Reported' },
    guildTrust: { reports: game.guildTrust.reports + 1 },
    commissionBoard: createBoard(game, context),
  })
}
