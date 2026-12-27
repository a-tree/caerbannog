import { knownConditions } from '../domain/conditions.ts'
import { ownedParts } from '../domain/elements.ts'
import type { DeepReadonly, Game } from '../domain/game.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import type { Position, ScenarioStatus } from '../generated/save-data.ts'

// シナリオの表示に使う文。題材の名前は T-14

const STATUS: Record<ScenarioStatus, string> = {
  Active: '進行中',
  GoalMet: '目的を果たした。街に戻れば達成',
  Completed: '達成',
  Abandoned: '中断',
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

/** シナリオの画面の文。まだ見つけていない条件は明かさない */
export function scenarioLines(game: Game, tables: Tables): string[] {
  const { scenario, dungeon } = game
  if (!scenario) return ['まだシナリオを始めていません']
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
  const items = scenario.keyItems.filter(({ state }) => state !== 'NotFound')
  const warps = [
    ...(dungeon?.markers ?? []).map(markerName),
    ...scenario.warpDestinations
      .filter(({ registered }) => registered)
      .map(({ id }) => warpName(id, game, tables)),
  ]
  return [
    `目的: ${goal.name}（${STATUS[scenario.status]}）`,
    goal.request,
    `階数: 地下${scenario.floorCount}階まで`,
    ...(scenario.goal.requires.length > 0
      ? [`目的を果たすのに必要なもの: ${needs(scenario.goal.requires)}`]
      : []),
    ...(treasure?.taken
      ? [`手に入れた宝: ${rowOf(tables.scenarioParts.treasures, treasure.definitionId).name}`]
      : []),
    `キーアイテム: ${items.map(({ id }) => partName(id, game, tables)).join('、') || 'なし'}`,
    ...scenario.conditions.flatMap(({ id, achieved, requires }, i) =>
      known.has(id) ? [`通行条件${i + 1}: ${needs(requires)}${progress(achieved, requires)}`] : [],
    ),
    `MALOR の行き先: ${warps.join('、') || 'なし'}`,
  ]
}
