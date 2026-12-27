import { isSamePlace } from '../domain/cells.ts'
import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import type { Reason } from '../domain/turn.ts'
import { warpPosition, warpTargets, type WarpTarget } from '../domain/warp.ts'
import type { MenuItem } from './menu.ts'
import { disabledBy } from './messages.ts'
import { markerName, warpName } from './scenarioText.ts'

// MALOR の行き先の選択肢（REQ-97, 161, 162）

export interface WarpItem extends MenuItem {
  readonly target: WarpTarget
}

/** 行き先の名前。どの階にあるかも示す */
export const targetName = (target: WarpTarget, game: Game, tables: Tables): string =>
  target.kind === 'Warp' ? warpName(target.id, game, tables) : markerName(target.position)

/** 今いるマスにある行き先か */
export function isHere(target: WarpTarget, game: Game): boolean {
  const position = warpPosition(game, target)
  return !!position && !!game.party.position && isSamePlace(position, game.party.position)
}

/** 設置済みの目印と、登録済みのワープ先。problemOf は、それを選べない理由 */
export const warpTargetItems = (
  game: Game,
  tables: Tables,
  problemOf: (target: WarpTarget) => Reason | null = () => null,
): WarpItem[] =>
  warpTargets(game).map((target, i) => ({
    ...{ id: String(i), key: String(i + 1), target },
    label: `${targetName(target, game, tables)}${isHere(target, game) ? '（今いるマス）' : ''}`,
    disabled: disabledBy(problemOf(target)),
  }))

/** 行き先を消す前の確認。取り戻し方が、目印とワープ先で違う */
export const confirmRemoval = (target: WarpTarget, game: Game, tables: Tables): string =>
  `${targetName(target, game, tables)}を消します。${
    target.kind === 'Marker'
      ? '目印は手元に戻りません。'
      : '登録し直すには、登録した場所へもう一度行く必要があります。'
  }よろしいですか？`
