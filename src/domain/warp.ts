import type { Rules } from '../generated/rules.ts'
import type { Position, Scenario } from '../generated/save-data.ts'
import { isSameCell, placeOf, type DungeonView } from './cells.ts'
import type { DeepReadonly, Game, Phase } from './game.ts'
import { accept, reject, type Accepted, type Rejected } from './result.ts'

// MALOR の行き先の枠（設置済みの目印と、登録済みのワープ先）と、ワープ先の登録（REQ-139, 161）

type WarpChoice = Extract<Phase, { kind: 'WarpChoice' }>
/** 枠が一杯のときの答え */
export type WarpCommand =
  | {
      readonly type: 'RegisterWarp'
      /** 代わりに消すもの */
      readonly replace:
        | { readonly kind: 'Marker'; readonly position: DeepReadonly<Position> }
        | { readonly kind: 'Warp'; readonly id: string }
    }
  | { readonly type: 'DeclineWarp' }

/** 使っている枠の数（INV-27） */
export const usedSlots = ({ markers }: DungeonView, { warpDestinations }: DeepReadonly<Scenario>): number =>
  markers.length + warpDestinations.filter(({ registered }) => registered).length

export function hasFreeSlot(game: Game, { limits }: DeepReadonly<Rules>): boolean {
  const { dungeon, scenario } = placeOf(game)
  return usedSlots(dungeon, scenario) < limits.warpSlots
}

/** 登録し、続きの処理に進む */
export function registerWarp(game: Game, choice: WarpChoice): Accepted {
  const { scenario } = placeOf(game)
  return accept(
    {
      ...close(game, choice),
      scenario: {
        ...scenario,
        warpDestinations: scenario.warpDestinations.map((warp) =>
          warp.id === choice.warp ? { ...warp, registered: true } : warp,
        ),
      },
    },
    [{ type: 'WarpRegistered', warp: choice.warp }],
  )
}

/** 行動可能な者がいなくても、答えられる（REQ-168）。枠に空きがあれば自動で登録するので、答えられない */
export function answerWarpChoice(
  game: Game,
  choice: WarpChoice,
  command: WarpCommand,
  rules: DeepReadonly<Rules>,
): Accepted | Rejected {
  if (hasFreeSlot(game, rules)) return reject('Busy')
  if (command.type === 'DeclineWarp') return accept(close(game, choice))
  const { dungeon, scenario } = placeOf(game)
  const { replace } = command
  if (replace.kind === 'Marker') {
    const { position } = replace
    const markers = dungeon.markers.filter((m) => m.depth !== position.depth || !isSameCell(m, position))
    if (markers.length === dungeon.markers.length) return reject('NothingToRemove')
    return registerWarp({ ...game, dungeon: { ...dungeon, markers } }, choice)
  }
  if (!scenario.warpDestinations.some(({ id, registered }) => registered && id === replace.id)) {
    return reject('NothingToRemove')
  }
  const warpDestinations = scenario.warpDestinations.map((warp) =>
    warp.id === replace.id ? { ...warp, registered: false } : warp,
  )
  return registerWarp({ ...game, scenario: { ...scenario, warpDestinations } }, choice)
}

const close = (game: Game, { monstersNext }: WarpChoice): Game => ({
  ...game,
  phase: { kind: monstersNext ? 'MonsterPhase' : 'Input' },
})
