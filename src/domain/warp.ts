import type { Rules } from '../generated/rules.ts'
import type { Position, Scenario } from '../generated/save-data.ts'
import { doorAt, isSamePlace, placeOf, type DungeonView } from './cells.ts'
import { definitionOf, memberOf, withCharacters } from './equipment.ts'
import type { DeepReadonly, Game, Phase } from './game.ts'
import { accept, reject, type Accepted, type Rejected } from './result.ts'
import type { Tables } from './tables.ts'

// MALOR の行き先の枠（設置済みの目印と、登録済みのワープ先）。置く・登録する・消す（REQ-136, 137, 139, 161, 162）

/** MALOR の行き先。id は、シナリオのワープ先のもの */
export type WarpTarget =
  | { readonly kind: 'Marker'; readonly position: DeepReadonly<Position> }
  | { readonly kind: 'Warp'; readonly id: string }

type WarpChoice = Extract<Phase, { kind: 'WarpChoice' }>
/** 枠が一杯のときの答え */
export type WarpCommand =
  | {
      readonly type: 'RegisterWarp'
      /** 代わりに消すもの */
      readonly replace: WarpTarget
    }
  | { readonly type: 'DeclineWarp' }

/** キャンプで、行き先を増やすか減らす */
export type MarkerCommand =
  /** item は、アイテムの番号 */
  | { readonly type: 'PlaceMarker'; readonly character: number; readonly item: number }
  | { readonly type: 'RemoveWarp'; readonly target: WarpTarget }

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
  const freed = without(game, command.replace)
  return freed ? registerWarp(freed, choice) : reject('NothingToRemove')
}

/** 目印か、ワープ先の登録を1つ消す。目印は手元に戻らない（REQ-162）。なければ undefined */
function without(game: Game, target: WarpTarget): Game | undefined {
  if (!warpPosition(game, target)) return undefined
  const { dungeon, scenario } = placeOf(game)
  if (target.kind === 'Marker') {
    const markers = dungeon.markers.filter((marker) => !isSamePlace(marker, target.position))
    return { ...game, dungeon: { ...dungeon, markers } }
  }
  const warpDestinations = scenario.warpDestinations.map((warp) =>
    warp.id === target.id ? { ...warp, registered: false } : warp,
  )
  return { ...game, scenario: { ...scenario, warpDestinations } }
}

/** 今ある行き先。目印、登録済みのワープ先の順 */
export function warpTargets(game: Game): readonly WarpTarget[] {
  const { dungeon, scenario } = placeOf(game)
  return [
    ...dungeon.markers.map((position) => ({ kind: 'Marker' as const, position })),
    ...scenario.warpDestinations
      .filter(({ registered }) => registered)
      .map(({ id }) => ({ kind: 'Warp' as const, id })),
  ]
}

/** 行き先の場所。設置も登録もしていなければ undefined */
export function warpPosition(game: Game, target: WarpTarget): DeepReadonly<Position> | undefined {
  const { dungeon, scenario } = placeOf(game)
  if (target.kind === 'Marker') return dungeon.markers.find((marker) => isSamePlace(marker, target.position))
  if (!scenario.warpDestinations.some(({ id, registered }) => registered && id === target.id))
    return undefined
  return dungeon.warpPoints.find(({ warpDestinationId }) => warpDestinationId === target.id)?.position
}

/** 呼ぶ側が、キャンプの入力待ちであることを確かめておく。turn は進まない */
export function executeMarker(
  game: Game,
  command: MarkerCommand,
  { rules, tables }: { readonly rules: DeepReadonly<Rules>; readonly tables: Tables },
): Accepted | Rejected {
  if (command.type === 'PlaceMarker') return placeMarker(game, command, rules, tables)
  const removed = without(game, command.target)
  return removed ? accept(removed) : reject('NothingToRemove')
}

/** 今いるマスに目印を置く（REQ-136, 137, 239）。置く者の状態は問わない */
function placeMarker(
  game: Game,
  { character, item }: Extract<MarkerCommand, { type: 'PlaceMarker' }>,
  rules: DeepReadonly<Rules>,
  tables: Tables,
): Accepted | Rejected {
  const member = memberOf(game, character)
  if (!member) return reject('NotInParty')
  const entry = member.inventory.find((e) => e.item.id === item)
  if (!entry) return reject('NoItem')
  if (definitionOf(entry.item.definitionId, tables).kind !== 'Marker') return reject('NotUsable')
  const { dungeon, floor, position } = placeOf(game)
  if (doorAt(floor, position)) return reject('OnDoor')
  if (dungeon.markers.some((marker) => isSamePlace(marker, position))) return reject('AlreadyPlaced')
  if (!hasFreeSlot(game, rules)) return reject('WarpSlotsFull')
  const inventory = member.inventory.flatMap((e) => {
    if (e !== entry) return [e]
    const quantity = e.item.quantity - 1
    return quantity === 0 ? [] : [{ ...e, item: { ...e.item, quantity } }]
  })
  const { depth, x, y } = position
  return accept({
    ...withCharacters(game, { ...member, inventory }),
    dungeon: { ...dungeon, markers: [...dungeon.markers, { depth, x, y }] },
  })
}

const close = (game: Game, { monstersNext }: WarpChoice): Game => ({
  ...game,
  phase: { kind: monstersNext ? 'MonsterPhase' : 'Input' },
})
