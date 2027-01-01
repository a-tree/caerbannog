import { knownConditions } from '../domain/conditions.ts'
import { ownedParts } from '../domain/elements.ts'
import type { DeepReadonly, Game } from '../domain/game.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import { clientName, fillIn, floorsText, rewardText } from './guildText.ts'
import type { Position, ScenarioStatus } from '../generated/save-data.ts'

// 受けた依頼の進み具合を示す文。題材の名前は T-14

const STATUS: Record<ScenarioStatus, string> = {
  Active: '進行中',
  GoalMet: '目的を果たした。街に戻って報告しよう',
  Completed: '目的を果たした。ギルドに報告しよう',
  Reported: '報告済み',
  Abandoned: '中止',
}

/** シナリオ内の ID から、キーアイテムかイベントA の名前を引く。イベントは、持ってくる品と間違えないように添え書きする */
export function partName(id: string, { scenario }: Game, { scenarioParts }: Tables): string {
  const item = scenario?.keyItems.find((candidate) => candidate.id === id)
  if (item) return rowOf(scenarioParts.keyItems, item.definitionId).name
  const event = scenario?.events.find((candidate) => candidate.id === id)
  if (event) return `${rowOf(scenarioParts.events, event.definitionId).name}（イベント）`
  throw new Error(`シナリオに ${id} がない`)
}
/** ワープ先の名前。どの階にあるかも示す */
export function warpName(id: string, { dungeon, scenario }: Game, { scenarioParts }: Tables): string {
  const warp = scenario?.warpDestinations.find((candidate) => candidate.id === id)
  if (!warp) throw new Error(`シナリオに ${id} がない`)
  const { name } = rowOf(scenarioParts.warpDestinations, warp.definitionId)
  const point = dungeon?.warpPoints.find(({ warpDestinationId }) => warpDestinationId === id)
  return point ? `${name}（地下${point.position.depth}階）` : name
}

/** 目印の名前。同じ名前の物がいくつもあるので、場所で見分ける */
export const markerName = ({ depth, x, y }: DeepReadonly<Position>): string =>
  `目印（地下${depth}階の ${x}, ${y}）`

/** 依頼の進み具合（REQ-289）。まだ見つけていない条件は明かさない */
export function scenarioLines(game: Game, tables: Tables): string[] {
  const { scenario, dungeon } = game
  if (!scenario) return ['依頼を受けていません']
  const goal = rowOf(tables.scenarioParts.goals, scenario.goal.definitionId)
  const owned = ownedParts(scenario)
  const needs = (ids: readonly string[]) =>
    ids.map((id) => `${partName(id, game, tables)}${owned.has(id) ? '（済み）' : ''}`).join('、')
  const known = knownConditions(game)
  /** 揃っていても、その場所に着くまでは達成にならない（REQ-167） */
  const progress = (achieved: boolean, requires: readonly string[]) => {
    if (achieved) return ' → 通れる'
    return requires.every((id) => owned.has(id)) ? ' → 揃った。その場所へ行けば通れる' : ''
  }
  const { treasure } = scenario.goal
  const [gathered] = scenario.collectionItems
  const collected =
    gathered &&
    `${rowOf(tables.scenarioParts.collectionItems, gathered.definitionId).name} ${scenario.collectionItems.filter(({ taken }) => taken).length}/${scenario.collectionItems.length}`
  const items = scenario.keyItems.filter(({ state }) => state !== 'NotFound')
  const events = scenario.events
    .filter(({ occurred }) => occurred)
    .map(({ definitionId }) => rowOf(tables.scenarioParts.events, definitionId).name)
  const warps = [
    ...(dungeon?.markers ?? []).map(markerName),
    ...scenario.warpDestinations
      .filter(({ registered }) => registered)
      .map(({ id }) => warpName(id, game, tables)),
  ]
  return [
    `目的: ${fillIn(goal.name, scenario.commission, tables)}（${STATUS[scenario.status]}）`,
    fillIn(goal.request, scenario.commission, tables),
    // ギルドができる前に始めたものは、ギルドを開くまで決まっていない
    ...(scenario.commission
      ? [
          `依頼者: ${clientName(scenario.commission, tables)}`,
          `報酬: ${rewardText(scenario.commission, tables)}`,
        ]
      : []),
    `階数: ${floorsText(scenario.floorCount)}`,
    ...(scenario.goal.requires.length > 0
      ? [`目的を果たすのに必要なもの: ${needs(scenario.goal.requires)}`]
      : []),
    ...(treasure?.taken
      ? [`手に入れた宝: ${rowOf(tables.scenarioParts.treasures, treasure.definitionId).name}`]
      : []),
    ...(collected ? [`集めた品: ${collected}`] : []),
    `キーアイテム: ${items.map(({ id }) => partName(id, game, tables)).join('、') || 'なし'}`,
    `起きたイベント: ${events.join('、') || 'なし'}`,
    ...scenario.conditions.flatMap(({ id, achieved, requires }, i) =>
      known.has(id) ? [`通行条件${i + 1}: ${needs(requires)}${progress(achieved, requires)}`] : [],
    ),
    `MALOR の行き先: ${warps.join('、') || 'なし'}`,
  ]
}
