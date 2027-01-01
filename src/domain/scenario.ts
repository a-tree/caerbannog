import type { Commission, KeyItem, OneTimeEvent, PassageCondition, Scenario } from '../generated/save-data.ts'
import { itemAt } from './arrays.ts'
import { shuffle } from './dice.ts'
import { ownedParts } from './elements.ts'
import { createLetterMap, pickTargetLetter } from './encounters.ts'
import type { DeepReadonly, Game } from './game.ts'
import { accept, type Accepted, type Context } from './result.ts'
import { rowOf } from './tables.ts'

// 依頼の中身であるシナリオの生成と、目的の達成。題材は T-14 から選ぶ。受けるのと中止は guild.ts

/** 依頼の中身（REQ-30, 103）。目的と階数は、依頼で示したものにする */
export function createScenario(
  commission: DeepReadonly<Commission>,
  context: Pick<Context, 'dice' | 'rules' | 'tables'>,
): Scenario {
  const { dice, rules, tables } = context
  const { warpDestinations } = tables.scenarioParts
  const { floorCount, collection, target } = commission
  const goal = rowOf(tables.scenarioParts.goals, commission.goalId)
  const { keyItems, events, conditions, goalNeeds } = createConditions(
    {
      // 条件は、それぞれ別の階の間に付ける（INV-37）
      most: floorCount - 1,
      canNeedPart: goal.boss === null && target === null && collection === null,
    },
    context,
  )
  // 小さな依頼には、ワープ先を置かない（REQ-294）
  const warps = commission.capsStrength
    ? 0
    : dice.roll({ kind: 'WarpCount' }, rules.scenario.minWarps, rules.scenario.maxWarps)
  const quarry = target && {
    monsterId: itemAt(target.formation, 0).monsterId,
    letter: pickTargetLetter(target.isLarge, context),
    defeated: false,
  }
  return {
    status: 'Active',
    commission: copyOf(commission),
    // 称号と ABRIEL を得られるのは、悪い魔法使いの討伐だけ（REQ-141, 256）
    honors: commission.rank === 'EvilWizard',
    floorCount,
    goal: {
      definitionId: goal.id,
      requires: goalNeeds,
      boss: goal.boss && { monsterId: goal.boss.monster, defeated: false },
      target: quarry,
      treasure: goal.treasure === null ? null : { definitionId: goal.treasure, taken: false },
    },
    letterMap: createLetterMap({ floorCount, commission }, context, {
      taken: quarry ? [quarry.letter] : [],
      // この依頼にだけ現れる編成を、全ての階で使う（REQ-305）
      only: commission.rank === 'BeastSlaying' ? tables.monsters.beastTier : undefined,
    }),
    keyItems,
    collectionItems: collection
      ? Array.from({ length: collection.count }, (_, i) => ({
          id: `i${i + 1}`,
          definitionId: collection.definitionId,
          taken: false,
        }))
      : [],
    events,
    conditions,
    warpDestinations: shuffle({ kind: 'PartOrder' }, warpDestinations, dice)
      .slice(0, warps)
      .map(({ id }, i) => ({ id: `w${i + 1}`, definitionId: id, registered: false })),
  }
}

/** 受けた依頼を、一覧が新しくなっても残るように写す */
const copyOf = ({
  strengthRange,
  collection,
  target,
  reward,
  ...rest
}: DeepReadonly<Commission>): Commission => ({
  ...rest,
  strengthRange: { ...strengthRange },
  collection: collection && { ...collection },
  target: target && { ...target, formation: target.formation.map((group) => ({ ...group })) },
  reward: { ...reward, items: [...reward.items] },
})

/**
 * 通行条件と、それに要る品とイベント。どの条件にも、そこで初めて要るものを1つ入れる。T-14 の行が足りなければ、条件を減らす。
 * 条件は most 個まで。ボスか標的のいる目的と、収集の目的には、揃える前に果たされることがないように、必要なものを付けない（canNeedPart が false）
 */
function createConditions(
  { most, canNeedPart }: { readonly most: number; readonly canNeedPart: boolean },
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

  const count = dice.roll(
    { kind: 'ConditionCount' },
    Math.min(most, odds.minConditions),
    Math.min(most, odds.maxConditions),
  )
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

/** 着くだけで果たせる場所が、まだあるか。ボスか標的のいる目的と、収集の目的にはない */
export const isGoalOpen = ({ status, goal, collectionItems }: DeepReadonly<Scenario>): boolean =>
  status === 'Active' && !goal.boss && !goal.target && collectionItems.length === 0

/** 目的の場所に着いた。必要なものが揃っていれば、果たしたことにする（REQ-187） */
export function reachGoal(game: Game): Accepted {
  const { scenario } = game
  if (!scenario || !isGoalOpen(scenario)) return accept(game)
  if (missingForGoal(scenario).length > 0) return accept(game, [{ type: 'GoalIncomplete' }])
  return fulfill(game, scenario)
}

/** 収集品が全て揃っていれば、その場で目的を果たしたことにする（REQ-291） */
export function settleCollection(game: Game): Accepted {
  const { scenario } = game
  if (scenario?.status !== 'Active' || scenario.collectionItems.length === 0) return accept(game)
  return scenario.collectionItems.every(({ taken }) => taken) ? fulfill(game, scenario) : accept(game)
}

/**
 * ボス自身か、標的の種類の全てが倒れていれば、その時点で目的を果たしたことにし、残った者を普通の組に戻す（REQ-143, 244, 310）。
 * 1つの行動か、1回の遠隔攻撃のたびに調べる。ラウンドの途中では、倒した者を hp 0 で残している
 */
export function settleQuarry(game: Game): Accepted {
  const { scenario, dungeon } = game
  const mark = scenario?.goal.boss ? 'boss' : 'target'
  const quarry = scenario?.goal[mark]
  if (!dungeon || !quarry || quarry.defeated) return accept(game)
  const stands = dungeon.floors.some(({ monsters }) =>
    monsters.some(
      (party) =>
        party[mark] &&
        party.groups.some((g) => g.monsterId === quarry.monsterId && g.members.some(({ hp }) => hp > 0)),
    ),
  )
  if (stands) return accept(game)
  const floors = dungeon.floors.map((floor) =>
    floor.monsters.some((party) => party[mark])
      ? { ...floor, monsters: floor.monsters.map(({ target: _, ...party }) => ({ ...party, boss: false })) }
      : floor,
  )
  const defeated = { ...scenario, goal: { ...scenario.goal, [mark]: { ...quarry, defeated: true } } }
  return fulfill({ ...game, dungeon: { ...dungeon, floors } }, defeated)
}

function fulfill(game: Game, scenario: DeepReadonly<Scenario>): Accepted {
  const { goal } = scenario
  const treasure = goal.treasure && { ...goal.treasure, taken: true }
  return accept({ ...game, scenario: { ...scenario, status: 'GoalMet', goal: { ...goal, treasure } } }, [
    { type: 'GoalFulfilled' },
  ])
}
