import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import type { Reason } from '../domain/turn.ts'
import { warpTargets, type WarpTarget } from '../domain/warp.ts'
import type { MenuItem } from './menu.ts'
import { disabledBy } from './messages.ts'
import { warpName } from './scenarioText.ts'

// MALOR の行き先の選択肢（REQ-97, 161, 162）

export interface WarpItem extends MenuItem {
  readonly target: WarpTarget
}

/** 行き先の名前。どの階にあるかも示す */
export const targetName = (target: WarpTarget, game: Game, tables: Tables): string =>
  target.kind === 'Warp'
    ? warpName(target.id, game, tables)
    : `目印（地下${target.position.depth}階の ${target.position.x}, ${target.position.y}）`

/** 設置済みの目印と、登録済みのワープ先。problemOf は、それを選べない理由 */
export const warpTargetItems = (
  game: Game,
  tables: Tables,
  problemOf: (target: WarpTarget) => Reason | null = () => null,
): WarpItem[] =>
  warpTargets(game).map((target, i) => ({
    ...{ id: String(i), key: String(i + 1), label: targetName(target, game, tables), target },
    disabled: disabledBy(problemOf(target)),
  }))

/** 行き先を消す前の確認。取り戻し方が、目印とワープ先で違う */
export const confirmRemoval = (target: WarpTarget, game: Game, tables: Tables): string =>
  `${targetName(target, game, tables)}を消します。${
    target.kind === 'Marker'
      ? '目印は手元に戻りません。'
      : '登録し直すには、登録した場所へもう一度行く必要があります。'
  }よろしいですか？`
