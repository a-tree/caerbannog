import type { KeyItem, OneTimeEvent, PassageCondition, Scenario } from '../generated/save-data.ts'
import { shuffle } from './dice.ts'
import { ownedParts } from './elements.ts'
import { createLetterMap } from './encounters.ts'
import type { DeepReadonly, Game } from './game.ts'
import { renewDungeon } from './renewal.ts'
import { accept, reject, type Accepted, type Context, type Rejected } from './result.ts'

// シナリオの生成、開始と中断、目的の達成。題材は T-14 から選ぶ

export type ScenarioCommand =
  { readonly type: 'StartScenario' } | { readonly type: 'AbandonScenario'; readonly confirmed: boolean }

/** 呼ぶ側が、街の入力待ちであることを確かめておく */
export function executeScenario(game: Game, command: ScenarioCommand, context: Context): Accepted | Rejected {
  const isActive = game.scenario?.status === 'Active'
  switch (command.type) {
    // キーアイテムとワープ先はシナリオが持つので、置き換えれば前のものは消える（REQ-145）
    case 'StartScenario': {
      if (isActive) return reject('ScenarioActive')
      const scenario = createScenario(context)
      return accept({ ...game, scenario, ...renewDungeon(game, scenario, context) })
    }
    case 'AbandonScenario':
      if (!game.scenario || !isActive) return reject('NoActiveScenario')
      if (!command.confirmed) return reject('NeedsConfirmation')
      return accept({ ...game, scenario: { ...game.scenario, status: 'Abandoned' } })
  }
}

/** 新しいシナリオ（REQ-25, 30, 103） */
export function createScenario(context: Pick<Context, 'dice' | 'rules' | 'tables'>): Scenario {
  const { dice, rules, tables } = context
  const { warpDestinations } = tables.scenarioParts
  const goal = dice.pick({ kind: 'ScenarioGoal' }, tables.scenarioParts.goals)
  const { keyItems, events, conditions, goalNeeds } = createConditions(
    { canNeedPart: goal.boss === null },
    context,
  )
  const warps = dice.roll({ kind: 'WarpCount' }, rules.scenario.minWarps, rules.scenario.maxWarps)
  const floorCount = dice.roll({ kind: 'FloorCount' }, rules.floor.minCount, rules.floor.maxCount)
  return {
    status: 'Active',
    floorCount,
    goal: {
      definitionId: goal.id,
      requires: goalNeeds,
      boss: goal.boss && { monsterId: goal.boss.monster, defeated: false },
      treasure: goal.treasure === null ? null : { definitionId: goal.treasure, taken: false },
    },
    letterMap: createLetterMap(floorCount, context),
    keyItems,
    events,
    conditions,
    warpDestinations: shuffle({ kind: 'PartOrder' }, warpDestinations, dice)
      .slice(0, warps)
      .map(({ id }, i) => ({ id: `w${i + 1}`, definitionId: id, registered: false })),
  }
}

/**
 * 通行条件と、それに要る品とイベント。どの条件にも、そこで初めて要るものを1つ入れる。T-14 の行が足りなければ、条件を減らす。
 * ボスのいる目的には、揃える前に倒されることがないように、必要なものを付けない（canNeedPart が false）
 */
function createConditions(
  { canNeedPart }: { readonly canNeedPart: boolean },
  { dice, rules, tables }: Pick<Context, 'dice' | 'rules' | 'tables'>,
) {
  const { scenario: odds, generation } = rules
  const chance = (
    kind: 'ExtraPart' | 'PartReused' | 'PartIsEvent' | 'PartIsGift' | 'GoalPart',
    percent: number,
  ) => dice.chance({ kind }, percent / 100)
  const mixed = <T>(rows: readonly T[]) => shuffle({ kind: 'PartOrder' }, rows, dice)
  const items = mixed(tables.scenarioParts.keyItems)
  const plainEvents = mixed(tables.scenarioParts.events.filter(({ givesKeyItem }) => !givesKeyItem))
  const gifts = mixed(tables.scenarioParts.events.filter(({ givesKeyItem }) => givesKeyItem))

  const keyItems: KeyItem[] = []
  const events: OneTimeEvent[] = []
  const conditions: PassageCondition[] = []
  /** 条件に要るものの ID。品を渡すイベントは、品の方だけを数える */
  const parts: string[] = []
  const addEvent = (definitionId: string, grants: string[]): string => {
    const id = `e${events.length + 1}`
    events.push({ id, definitionId, grants, occurred: false })
    return id
  }
  /** 新しいものを1つ足し、その ID を返す。上限に達したか、T-14 の行を使い切ったら undefined */
  const addPart = (): string | undefined => {
    if (parts.length >= generation.maxElements) return undefined
    const isEvent = plainEvents.length > 0 && (items.length === 0 || chance('PartIsEvent', odds.eventPercent))
    const row = isEvent ? plainEvents.shift() : items.shift()
    if (!row) return undefined
    let id: string
    if (isEvent) id = addEvent(row.id, [])
    else {
      id = `k${keyItems.length + 1}`
      keyItems.push({ id, definitionId: row.id, state: 'NotFound' })
      const giver = gifts[0]
      if (giver && chance('PartIsGift', odds.giftPercent)) {
        gifts.shift()
        addEvent(giver.id, [id])
      }
    }
    parts.push(id)
    return id
  }

  const count = dice.roll({ kind: 'ConditionCount' }, odds.minConditions, odds.maxConditions)
  for (let i = 1; i <= count; i++) {
    const earlier = [...parts]
    const first = addPart()
    if (first === undefined) break
    const requires = [first]
    if (chance('ExtraPart', odds.extraPartPercent)) {
      const reuses = earlier.length > 0 && chance('PartReused', odds.reusePercent)
      const second = reuses ? dice.pick({ kind: 'ReusedPart' }, earlier) : addPart()
      if (second !== undefined) requires.push(second)
    }
    conditions.push({ id: `c${i}`, requires, achieved: false })
  }
  const last = canNeedPart && chance('GoalPart', odds.goalPartPercent) ? addPart() : undefined
  return { keyItems, events, conditions, goalNeeds: last === undefined ? [] : [last] }
}

// --- 目的 ----------------------------------------------------------------------

/** 目的を果たすのに、まだ足りない品とイベントの ID */
export function missingForGoal(scenario: DeepReadonly<Scenario>): string[] {
  const owned = ownedParts(scenario)
  return scenario.goal.requires.filter((id) => !owned.has(id))
}

/** ボスのいない目的を、これから果たせる場所があるか。果たした後は消える */
export const isGoalOpen = (scenario: DeepReadonly<Scenario>): boolean =>
  scenario.status === 'Active' && !scenario.goal.boss

/** 目的の場所に着いた。必要なものが揃っていれば、果たしたことにする（REQ-187） */
export function reachGoal(game: Game): Accepted {
  const { scenario } = game
  if (!scenario || !isGoalOpen(scenario)) return accept(game)
  if (missingForGoal(scenario).length > 0) return accept(game, [{ type: 'GoalIncomplete' }])
  return fulfill(game, scenario)
}

/**
 * ボス自身が倒れていれば、その時点で目的を果たしたことにし、残った手下を普通の組に戻す（REQ-143, 244）。
 * 1つの行動か、1回の遠隔攻撃のたびに調べる。ラウンドの途中では、倒した者を hp 0 で残している
 */
export function settleBoss(game: Game): Accepted {
  const { scenario, dungeon } = game
  const boss = scenario?.goal.boss
  if (!dungeon || !boss || boss.defeated) return accept(game)
  const stands = dungeon.floors.some(({ monsters }) =>
    monsters.some(
      (party) =>
        party.boss &&
        party.groups.some((g) => g.monsterId === boss.monsterId && g.members.some(({ hp }) => hp > 0)),
    ),
  )
  if (stands) return accept(game)
  const floors = dungeon.floors.map((floor) =>
    floor.monsters.some((party) => party.boss)
      ? { ...floor, monsters: floor.monsters.map((party) => ({ ...party, boss: false })) }
      : floor,
  )
  const defeated = { ...scenario, goal: { ...scenario.goal, boss: { ...boss, defeated: true } } }
  return fulfill({ ...game, dungeon: { ...dungeon, floors } }, defeated)
}

function fulfill(game: Game, scenario: DeepReadonly<Scenario>): Accepted {
  const { goal } = scenario
  const treasure = goal.treasure && { ...goal.treasure, taken: true }
  return accept({ ...game, scenario: { ...scenario, status: 'GoalMet', goal: { ...goal, treasure } } }, [
    { type: 'GoalFulfilled' },
  ])
}
