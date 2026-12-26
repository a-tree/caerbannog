import { describe, expect, test } from 'vitest'
import type { Direction } from '../../src/domain/cells.ts'
import type { Command } from '../../src/domain/turn.ts'
import type { Character, CharacterClass } from '../../src/generated/save-data.ts'
import { lock, scenarioWith } from './dungeons.ts'
import { addMember, gameIn, MODES, noDice, queuedDice, rules, tables, withPhase } from './games.ts'
import { accepted, expectRejected } from './operate.ts'
import { floorOf, walkIn, type Parts } from './walks.ts'

// REQ-59, 60: 施錠ドアを、THIEF / NINJA の技能で開ける。DESTO は desto.test.ts

const unlock = (direction: Direction = 'Right', character = 1): Command => ({
  type: 'UnlockDoor',
  character,
  direction,
})
const MAP = ['--------', '|<>@+..|', '|...|..|', '--------']
const percentOf = (id: CharacterClass, level: number) => {
  const skill = tables.exploration.classes.find((c) => c.id === id)?.unlock
  if (!skill) throw new Error(`${id} は開けられない`)
  return skill.percent + skill.perLevel * level
}
const locked = (
  change: Partial<Character> = {},
  edit?: (parts: Parts) => void,
  scenario = scenarioWith({}),
) =>
  walkIn(
    MAP,
    (parts) => {
      Object.assign(parts.first, { class: 'Thief', level: 2 }, change)
      parts.floor.doors.forEach((door) => (door.locked = true))
      parts.save.consecutiveRests = 2
      edit?.(parts)
    },
    { scenario },
  ).game

describe('REQ-59: 解錠', () => {
  test.each(['Thief', 'Ninja'] as const)('%s が成功すると開き、turn が 1 進む。まだ動かない', (id) => {
    const game = locked({ class: id })
    const { dice, asked } = queuedDice({ UnlockSucceeds: [true] })
    const after = accepted(game, unlock(), dice, {}, [{ type: 'DoorUnlocked', character: 1 }])
    expect(asked).toEqual([['UnlockSucceeds', percentOf(id, 2) / 100]])
    expect(floorOf(after).doors).toEqual(floorOf(game).doors.map((door) => ({ ...door, locked: false })))
    expect(after).toMatchObject({ turn: game.turn + 1, phase: { kind: 'MonsterPhase' }, consecutiveRests: 0 })
    expect(after.party.position).toEqual(game.party.position)
  })
  test('確率は上限を超えない', () => {
    const { dice, asked } = queuedDice({ UnlockSucceeds: [true] })
    accepted(locked({ level: 99 }), unlock(), dice, {}, [{ type: 'DoorUnlocked', character: 1 }])
    expect(asked).toEqual([['UnlockSucceeds', rules.exploration.maxPercent / 100]])
  })
  test('選んだ者の腕で決まる', () => {
    const game = locked({ level: 9 }, ({ save }) => {
      addMember(save, { class: 'Ninja', level: 1 })
    })
    const { dice, asked } = queuedDice({ UnlockSucceeds: [true] })
    accepted(game, unlock('Right', 2), dice, {}, [{ type: 'DoorUnlocked', character: 2 }])
    expect(asked).toEqual([['UnlockSucceeds', percentOf('Ninja', 1) / 100]])
  })
  test('ほかの施錠ドアは開かない', () => {
    const { game } = walkIn(['--------', '|<>@+..|', '|...+..|', '--------'], ({ first, floor }) => {
      first.class = 'Thief'
      floor.doors.forEach((door) => (door.locked = true))
    })
    const { dice } = queuedDice({ UnlockSucceeds: [true] })
    const after = accepted(game, unlock(), dice, {}, [{ type: 'DoorUnlocked', character: 1 }])
    expect(floorOf(after).doors.map((door) => door.locked)).toEqual([false, true])
  })
  test('REQ-167: 通行条件の付いたドアも開く。条件は、通るまで達成にならない', () => {
    const game = locked(
      {},
      ({ dungeon, scenario, at }) => {
        lock(dungeon, at('+'), 'c1')
        scenario.keyItems.forEach((k) => (k.state = 'Held'))
      },
      scenarioWith({ c1: ['k1'] }),
    )
    const { dice } = queuedDice({ UnlockSucceeds: [true] })
    const after = accepted(game, unlock(), dice, {}, [{ type: 'DoorUnlocked', character: 1 }])
    expect(after.scenario).toEqual(game.scenario)
  })
})

describe('REQ-60: 開かない', () => {
  test('失敗すると施錠のまま。turn は進む', () => {
    const game = locked()
    const { dice } = queuedDice({ UnlockSucceeds: [false] })
    const after = accepted(game, unlock(), dice, {}, [{ type: 'UnlockFailed', character: 1 }])
    expect(floorOf(after).doors).toEqual(floorOf(game).doors)
    expect(after).toMatchObject({ turn: game.turn + 1, consecutiveRests: 0 })
  })
  test.each(['Fighter', 'Mage', 'Priest', 'Bishop', 'Samurai', 'Lord'] as const)(
    '%s は技能を持たない',
    (id) => {
      expectRejected(locked({ class: id }), unlock(), 'CannotUnlock')
    },
  )
  test('行動可能でない者と、パーティにいない者には頼めない', () => {
    const game = locked({}, ({ save, first }) => {
      addMember(save, { class: 'Thief', status: 'Paralyzed' })
      save.roster.push({ ...structuredClone(first), id: 3, name: '留守番', inventory: [] })
    })
    expectRejected(game, unlock('Right', 2), 'NotOk')
    expectRejected(game, unlock('Right', 3), 'NotInParty')
  })
  test.each<[string, Direction, ((parts: Parts) => void)?]>([
    ['床', 'Down'],
    ['壁', 'Up'],
    [
      '施錠されていないドア',
      'Right',
      ({ floor }) => {
        floor.doors.forEach((door) => (door.locked = false))
      },
    ],
    // 隠しドアがあると教えない
    [
      '見つけていない隠しドア',
      'Right',
      ({ floor }) => {
        floor.doors.forEach((door) => (door.hidden = true))
      },
    ],
    ['斜めにあるドア', 'UpRight', ({ save }) => (save.party.position = { depth: 1, x: 3, y: 2 })],
  ])('施錠ドアのない方向では拒否する: %s', (_name, direction, edit) => {
    expectRejected(locked({}, edit), unlock(direction), 'NotLocked')
  })
})

test.each(MODES.filter((mode) => mode !== 'Exploration'))('REQ-06: %s では解錠できない', (mode) => {
  expectRejected(gameIn(mode), unlock(), 'WrongMode')
})
test('REQ-07, 168: 処理の途中と、行動可能な者がいないときは解錠できない', () => {
  expectRejected(withPhase(locked(), { kind: 'MonsterPhase' }), unlock(), 'Busy')
  expectRejected(locked({ status: 'Asleep' }), unlock(), 'NoAbleMember')
})
test('REQ-59: 開けた後は通れる', () => {
  const { dice } = queuedDice({ UnlockSucceeds: [true] })
  const opened = accepted(locked(), unlock(), dice, {}, [{ type: 'DoorUnlocked', character: 1 }])
  const waiting = withPhase(opened, { kind: 'Input' })
  const after = accepted(waiting, { type: 'Move', direction: 'Right', pickUp: true }, noDice)
  expect(after.party.position).toEqual({ depth: 1, x: 4, y: 1 })
})
