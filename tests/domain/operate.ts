import { expect } from 'vitest'
import type { Dice } from '../../src/domain/dice.ts'
import type { Game } from '../../src/domain/game.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { DEFAULT_SETTINGS, toSaveData } from '../../src/domain/save.ts'
import { execute, type Command, type Context, type GameEvent, type Reason } from '../../src/domain/turn.ts'
import validate from '../../src/generated/validate-save-data.js'
import { freeze, noDice, noDungeon, rules, tables } from './games.ts'

/** 操作が受理され、結果が保存できる正しい状態であることも確かめる */
export function accepted(
  game: Game,
  command: Command,
  dice: Dice = noDice,
  using: Partial<Context> = {},
  events: GameEvent[] = [],
): Game {
  const context = { dice, rules, tables, createDungeon: noDungeon, ...using }
  const result = execute(freeze(game), command, context)
  if (result.type === 'Rejected') throw new Error(`拒否された: ${result.reason}`)
  expect(result.events).toEqual(events)
  expect(findViolations(result.game, context)).toEqual([])
  const { game: after } = result
  if (after.phase.kind === 'Input' || after.mode === 'Exploration') {
    // 移動中は保存できないので、キャンプに入ったものとして形式を調べる
    const mode = after.mode === 'Exploration' ? 'Camp' : after.mode
    const save = toSaveData({ ...after, mode, phase: { kind: 'Input' } }, DEFAULT_SETTINGS)
    expect(validate(save), JSON.stringify(validate.errors)).toBe(true)
  }
  return result.game
}
/** キャンプで呪文か品を使い、turn が 1 進んだ後（REQ-277）。続けて、モンスターが行動する */
export const passed = (game: Game): Game => ({
  ...{ ...game, turn: game.turn + 1, phase: { kind: 'MonsterPhase' } },
})
/** モンスターの行動を省いて、次の操作を待つ状態にする */
export const resumed = (game: Game): Game => ({ ...game, phase: { kind: 'Input' } })
/** 理由を返すだけで、抽選もしない（REQ-06） */
export function expectRejected(game: Game, command: Command, reason: Reason, limits = rules.limits): void {
  const context = { dice: noDice, rules: { ...rules, limits }, tables, createDungeon: noDungeon }
  expect(execute(freeze(game), command, context)).toEqual({ type: 'Rejected', reason })
}
export function find(game: Game, id: number): Game['roster'][number] {
  const found = game.roster.find((c) => c.id === id)
  if (!found) throw new Error(`${id} が名簿にいない`)
  return found
}
