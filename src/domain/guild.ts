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

// 冒険者ギルド（ADR 0006）。依頼の一覧を作り、依頼を受け、報告して報酬を受け取る。報告を重ねると、信頼の段階が進む。
// 遷移のモデルは docs/models/quint/guild.qnt

export type GuildCommand =
  /** 一覧がなければ作り、条件を満たしていれば信頼の段階を進める（REQ-285, 295）。ギルドに入るときに1回だけ行う */
  | { readonly type: 'OpenGuild' }
  /** commission は、目的の ID。一覧の中で重ならない */
  | { readonly type: 'AcceptCommission'; readonly commission: string }
  /** receiver は、報酬の品を受け取る者。品がなければ使わない */
  | { readonly type: 'ReportCommission'; readonly receiver: number | null }
  | { readonly type: 'AbandonCommission'; readonly confirmed: boolean }

type Trust = Game['guildTrust']
type Stage = Trust['stage']
type Rank = NonNullable<Commission['rank']>

/** 段階ごとの一覧の依頼の格（glossary の「信頼の段階」）。1件目が、次の段階へ進むための依頼 */
export const BOARD_RANKS: Readonly<Record<Stage, readonly Rank[]>> = {
  Newcomer: ['Minor', 'Minor', 'Minor'],
  Trusted: ['Main', 'Minor', 'Minor'],
  Omens: ['Omen', 'Main', 'Minor'],
  WizardHunt: ['EvilWizard', 'Main', 'Minor'],
  RabbitHunt: ['RabbitSlaying', 'EvilWizard', 'Minor'],
  BeastHunt: ['BeastSlaying', 'RabbitSlaying', 'EvilWizard'],
  Legend: ['BeastSlaying', 'RabbitSlaying', 'EvilWizard'],
}
/** 信頼の段階。進む順（INV-40） */
export const STAGES = Object.keys(BOARD_RANKS) as readonly Stage[]
/** 格を持たない古い依頼を受けている間の一覧（REQ-285） */
export const LEGACY_BOARD_RANKS: readonly (Rank | null)[] = [null, 'Minor', 'Minor']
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
      return accept(open(game, context))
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

/** ギルドを開く。依頼を受けている間は、段階を進めない（REQ-295） */
function open(game: Game, context: Drawing): Game {
  const { scenario, commissionBoard } = game
  if (scenario && isOngoing(scenario)) {
    return commissionBoard.length > 0 ? game : openAround(game, scenario, context)
  }
  const advanced = advance(game, context.rules)
  if (advanced === game && commissionBoard.length > 0) return game
  return { ...advanced, commissionBoard: createBoard(advanced, context) }
}

// --- 信頼 ----------------------------------------------------------------------

/** 次の段階に進むのに要る報告が、揃っているか */
function hasEnoughReports({ stage, reports, solvedOmens }: Trust, { guild }: Drawing['rules']): boolean {
  const { minorReports, mainReports, omenReports } = guild.advance
  switch (stage) {
    case 'Newcomer':
      return reports.minor >= minorReports
    case 'Trusted':
      return reports.main >= mainReports
    case 'Omens':
      return solvedOmens.length >= omenReports
    case 'WizardHunt':
      return reports.evilWizard > 0
    case 'RabbitHunt':
      return reports.rabbitSlaying > 0
    case 'BeastHunt':
      return reports.beastSlaying > 0
    case 'Legend':
      return false
  }
}

const NEXT: Readonly<Record<Stage, Stage>> = {
  ...({ Newcomer: 'Trusted', Trusted: 'Omens', Omens: 'WizardHunt' } as const),
  ...({ WizardHunt: 'RabbitHunt', RabbitHunt: 'BeastHunt' } as const),
  ...({ BeastHunt: 'Legend', Legend: 'Legend' } as const),
}

/** パーティで最も高いレベル。死亡や Lost の者も数え、誰もいなければ 1 とする（REQ-295, 308） */
const highestLevel = (game: Game): number => Math.max(1, ...membersInOrder(game).map(({ level }) => level))

/** レベルを調べるのは、メイン依頼に進むときだけ */
const isSkilled = (game: Game, { guild }: Drawing['rules']): boolean =>
  game.guildTrust.stage !== 'Newcomer' || highestLevel(game) >= guild.advance.masterLevel

/** 条件を満たしていれば、段階を1つ進める（REQ-295）。一覧は呼ぶ側が作り直す */
function advance(game: Game, rules: Drawing['rules']): Game {
  const { guildTrust } = game
  if (!hasEnoughReports(guildTrust, rules) || !isSkilled(game, rules)) return game
  return { ...game, guildTrust: { ...guildTrust, stage: NEXT[guildTrust.stage] } }
}

/** レベルだけが足りず、メイン依頼に進めないでいるか。依頼を受けている間は促さない（REQ-296） */
export const needsTraining = (game: Game, rules: Drawing['rules']): boolean =>
  !(game.scenario && isOngoing(game.scenario)) &&
  hasEnoughReports(game.guildTrust, rules) &&
  !isSkilled(game, rules)

/** 報告を数える。格を持たない古い依頼は、小さな依頼とみなす */
function countReport(
  { reports, solvedOmens, stage }: Trust,
  { rank, goalId }: DeepReadonly<Commission>,
): Trust {
  if (rank === 'Omen') return { stage, reports, solvedOmens: [...solvedOmens, goalId] }
  const key = REPORT_KEYS[rank ?? 'Minor']
  return { stage, reports: { ...reports, [key]: reports[key] + 1 }, solvedOmens }
}
const REPORT_KEYS = {
  ...({ Minor: 'minor', Main: 'main', EvilWizard: 'evilWizard' } as const),
  ...({ RabbitSlaying: 'rabbitSlaying', BeastSlaying: 'beastSlaying' } as const),
}

// --- 一覧 ----------------------------------------------------------------------

/** 今の段階の、新しい一覧（REQ-284, 299〜301, 306） */
export const createBoard = (game: Game, context: Drawing): DeepReadonly<Commission>[] =>
  drawCommissions(game, BOARD_RANKS[game.guildTrust.stage], context)

/** 格ごとに、違う目的を選ぶ。taken は、一覧に残す依頼の目的で、重ねて選ばない（REQ-306）。小さな依頼の1件目は、今のパーティに合わせる（REQ-308） */
function drawCommissions(
  game: Game,
  ranks: readonly Rank[],
  context: Drawing,
  taken?: string,
): DeepReadonly<Commission>[] {
  const { dice, rules, tables } = context
  const { solvedOmens } = game.guildTrust
  const drawn = new Map<Rank, string[]>()
  const nextGoal = (rank: Rank): string => {
    const fitting = tables.scenarioParts.goals.filter(
      (goal) => goal.rank === rank && !solvedOmens.includes(goal.id) && goal.id !== taken,
    )
    const ids = drawn.get(rank) ?? shuffle({ kind: 'GoalOrder' }, fitting, dice).map(({ id }) => id)
    drawn.set(rank, ids.slice(1))
    const [id] = ids
    if (id === undefined) throw new Error(`T-14 に、格が ${rank} の目的が足りない`)
    return id
  }
  return ranks.map((rank, i) => {
    const goalId = nextGoal(rank)
    if (rank !== 'Minor') return createCommission(goalId, rank, difficultyOf(rank, rules), context)
    const { minor } = rules.guild
    const isFirst = ranks.indexOf('Minor') === i
    return createCommission(
      goalId,
      rank,
      isFirst ? suitedFor(game, minor) : dice.pick({ kind: 'Difficulty' }, minor),
      context,
    )
  })
}

function difficultyOf(rank: Exclude<Rank, 'Minor'>, { guild }: Drawing['rules']): DeepReadonly<Difficulty> {
  switch (rank) {
    case 'Main':
      return guild.main
    case 'Omen':
      return guild.omen
    case 'EvilWizard':
      return guild.evilWizard
    case 'RabbitSlaying':
      return guild.rabbitSlaying
    case 'BeastSlaying':
      return guild.beastSlaying
  }
}

/** パーティで最も高いレベル以下の、最も高い難易度（REQ-308） */
function suitedFor(game: Game, difficulties: DeepReadonly<Difficulty[]>): DeepReadonly<Difficulty> {
  const highest = highestLevel(game)
  const suited = difficulties.findLast(({ recommendedLevel }) => recommendedLevel <= highest)
  if (!suited) throw new Error('rules.json に、目安のレベルが 1 の難易度がない')
  return suited
}

/**
 * 受けている依頼を1件に含めて、一覧を作る（REQ-285）。一覧がないのは古いセーブデータだけなので、残りは小さな依頼にする。
 * ギルドができる前に受けたものなら、依頼者と報酬もここで決める
 */
function openAround(game: Game, scenario: DeepReadonly<Scenario>, context: Drawing): Game {
  const { goal, floorCount } = scenario
  const commission =
    scenario.commission ??
    createCommission(goal.definitionId, null, context.rules.guild.main, context, floorCount)
  return {
    ...game,
    scenario: { ...scenario, commission },
    commissionBoard: [commission, ...drawCommissions(game, ['Minor', 'Minor'], context, commission.goalId)],
  }
}

/** 依頼文に示すことを、全て決める（REQ-25, 283, 306）。ギルドができる前に受けたものは、格を持たない。floorCount は、階数が決まっているとき */
function createCommission(
  goalId: string,
  rank: Rank | null,
  { floors, gold, minItems, maxItems, strengthRange, recommendedLevel }: DeepReadonly<Difficulty>,
  context: Drawing,
  floorCount = context.dice.roll({ kind: 'FloorCount' }, floors.min, floors.max),
): Commission {
  const { dice, rules, tables } = context
  const goal = rowOf(tables.scenarioParts.goals, goalId)
  const count = dice.roll({ kind: 'RewardItemCount' }, minItems, maxItems)
  // 小さな依頼では、強い徘徊者も深い報酬も、範囲の上限で止める（REQ-293）
  const capsStrength = rank === 'Minor'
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
    rank,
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
  const reported: Game = {
    ...shareAmongAll(supplied, gold, chosen.id),
    nextId: game.nextId + items.length,
    scenario: { ...scenario, status: 'Reported' },
    guildTrust: countReport(game.guildTrust, scenario.commission),
  }
  const advanced = advance(reported, context.rules)
  return accept({ ...advanced, commissionBoard: createBoard(advanced, context) })
}
