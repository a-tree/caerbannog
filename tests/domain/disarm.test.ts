import { describe, expect, test } from 'vitest'
import type { Command, GameEvent } from '../../src/domain/turn.ts'
import type { Character, CharacterClass, Dungeon, Trap } from '../../src/generated/save-data.ts'
import { digPit, putEvent, scenarioWith } from './dungeons.ts'
import { addMember, gameIn, MODES, queuedDice, rules, tables, withPhase } from './games.ts'
import { accepted, expectRejected, find } from './operate.ts'
import { floorOf, monster, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// 床の罠の解除（REQ-57, 58）。罠の効果そのものは traps.test.ts

type Target = Extract<Command, { type: 'DisarmTrap' }>['target']
const disarm = (target: Target = 'Right', character = 1): Command => ({
  type: 'DisarmTrap',
  character,
  target,
})
const MAP = ['-------', '|<@.>.|', '|.....|', '-------']
const HERE = { x: 2, y: 1 }
const SPOT = { x: 3, y: 1 }
const trapAt = (cell: { x: number; y: number }, trapType: string, state: Trap['state'] = 'Discovered') => ({
  ...{ ...cell, trapType, state },
  dropsTo: null,
})
const sprung = (trapType: string): GameEvent => ({ type: 'TrapSprung', trapType })
const succeeded: GameEvent = { type: 'TrapDisarmed', character: 1, trapType: 'bear-trap' }
const failed: GameEvent = { type: 'DisarmFailed', character: 1 }

/** 右隣に、見つけた罠があるゲーム */
const beside = (
  trapType = 'bear-trap',
  change: Partial<Character> = {},
  edit: (parts: Parts) => void = () => undefined,
  scenario = scenarioWith({}),
) =>
  walkIn(
    MAP,
    (parts) => {
      Object.assign(parts.first, { class: 'Thief', level: 1, hp: 9, maxHp: 9 }, change)
      parts.floor.traps = [trapAt(SPOT, trapType)]
      parts.save.consecutiveRests = 2
      edit(parts)
    },
    { scenario },
  ).game
/** 失敗して作動するときの抽選。素早さの判定は、最も大きい目で必ず作動する */
const springing = (more: Parameters<typeof queuedDice>[0] = {}) =>
  queuedDice({ DisarmSucceeds: [false], DisarmSlips: [19], ...more })
const chanceOf = (game: ReturnType<typeof beside>) => {
  const { dice, asked } = queuedDice({ DisarmSucceeds: [true] })
  accepted(game, disarm(), dice, {}, [succeeded])
  return asked[0]?.[1]
}

describe('REQ-57: 罠の解除', () => {
  test('成功すると解除済みになり、turn が 1 進む。動かない', () => {
    const game = beside()
    const { dice } = queuedDice({ DisarmSucceeds: [true] })
    const after = accepted(game, disarm(), dice, {}, [succeeded])
    expect(floorOf(after).traps).toEqual([trapAt(SPOT, 'bear-trap', 'Disarmed')])
    expect(after).toMatchObject({ turn: game.turn + 1, phase: { kind: 'MonsterPhase' }, consecutiveRests: 0 })
    expect(after.party).toEqual(game.party)
  })
  test('解除した罠は、入っても作動しない', () => {
    const { dice } = queuedDice({ DisarmSucceeds: [true] })
    const opened = accepted(beside(), disarm(), dice, {}, [succeeded])
    const waiting = withPhase(opened, { kind: 'Input' })
    const after = accepted(waiting, { type: 'Move', direction: 'Right', pickUp: true })
    expect(after.party.position).toEqual({ depth: 1, ...SPOT })
  })
  test('成功率は (レベル − 階 ＋ 技能) ÷ 70。技能は THIEF 50、NINJA 35、その他 0', () => {
    expect(chanceOf(beside())).toBe(50 / 70)
    expect(chanceOf(beside('bear-trap', { class: 'Ninja' }))).toBe(35 / 70)
    expect(chanceOf(beside('bear-trap', { class: 'Thief', level: 8 }))).toBe(57 / 70)
    for (const id of ['Fighter', 'Mage', 'Priest', 'Bishop', 'Samurai', 'Lord'] as CharacterClass[]) {
      expect(chanceOf(beside('bear-trap', { class: id })), id).toBe(0)
      expect(chanceOf(beside('bear-trap', { class: id, level: 8 })), id).toBe(7 / 70)
    }
  })
  test('深い階ほど難しい。0 を下回らず、上限も超えない', () => {
    const deep = (change: Partial<Character>) =>
      beside('bear-trap', change, ({ save, dungeon }) => {
        save.party.position = { depth: 4, x: 1, y: 1 }
        dungeon.floors[3]?.traps.push(trapAt({ x: 2, y: 1 }, 'bear-trap'))
      })
    expect(chanceOf(deep({ level: 1 }))).toBe(47 / 70)
    expect(chanceOf(deep({ class: 'Fighter', level: 1 }))).toBe(0)
    expect(chanceOf(beside('bear-trap', { level: 99 }))).toBe(rules.exploration.maxPercent / 100)
  })
  test('選んだ者の腕で決まる', () => {
    const game = beside('bear-trap', {}, ({ save }) => {
      addMember(save, { class: 'Ninja', level: 1 })
    })
    const { dice, asked } = queuedDice({ DisarmSucceeds: [true] })
    accepted(game, disarm('Right', 2), dice, {}, [{ ...succeeded, character: 2 }])
    expect(asked).toEqual([['DisarmSucceeds', 35 / 70]])
  })
  test.each<[Target, { x: number; y: number }]>([
    ['Here', HERE],
    ['Left', { x: 1, y: 1 }],
    ['Down', { x: 2, y: 2 }],
    ['DownRight', { x: 3, y: 2 }],
  ])('足元と、隣の8方向の罠を選べる: %s。ほかの罠は変わらない', (target, cell) => {
    const other = trapAt({ x: 5, y: 2 }, 'arrow')
    const game = beside('bear-trap', {}, ({ floor }) => (floor.traps = [other, trapAt(cell, 'bear-trap')]))
    const { dice } = queuedDice({ DisarmSucceeds: [true] })
    const after = accepted(game, disarm(target), dice, {}, [succeeded])
    expect(floorOf(after).traps).toEqual([other, trapAt(cell, 'bear-trap', 'Disarmed')])
  })
  test('REQ-191: トラバサミに挟まれていても解除でき、残りの回数は変わらない', () => {
    const game = beside('bear-trap', {}, ({ save, floor }) => {
      floor.traps = [trapAt(HERE, 'bear-trap')]
      save.party.heldTurns = 2
    })
    const { dice } = queuedDice({ DisarmSucceeds: [true] })
    expect(accepted(game, disarm('Here'), dice, {}, [succeeded]).party.heldTurns).toBe(2)
  })
})

describe('REQ-58: 解除の失敗', () => {
  test('0〜19 の乱数が素早さより小さければ、失敗だけで済む。罠は残り、turn は進む', () => {
    const agile = beside('bear-trap', { attributes: { ...find(beside(), 1).attributes, agility: 12 } })
    const slip = (roll: number) => queuedDice({ DisarmSucceeds: [false], DisarmSlips: [roll] })
    const { dice, asked } = slip(11)
    const after = accepted(agile, disarm(), dice, {}, [failed])
    expect(asked[1]).toEqual(['DisarmSlips', 0, 19])
    expect(floorOf(after).traps).toEqual(floorOf(agile).traps)
    expect(after).toMatchObject({ turn: agile.turn + 1, consecutiveRests: 0 })
    expect(after.party.heldTurns).toBeUndefined()
    accepted(agile, disarm(), slip(12).dice, {}, [failed, sprung('bear-trap')])
  })
  test('作動しても、パーティは動かず、罠は残る', () => {
    const game = beside()
    const after = accepted(game, disarm(), springing().dice, {}, [failed, sprung('bear-trap')])
    expect(after.party).toEqual({ ...game.party, heldTurns: 3 })
    expect(floorOf(after).traps).toEqual(floorOf(game).traps)
  })
  test('矢は、担当者でなく、無作為に1人を狙う', () => {
    const game = beside('arrow', {}, ({ save }) => {
      addMember(save, {})
    })
    const { dice, asked } = springing({ TrapTarget: [1], TrapHits: [false] })
    accepted(game, disarm(), dice, {}, [failed, sprung('arrow'), { type: 'ArrowMissed', character: 2 }])
    expect(asked[2]).toEqual(['TrapTarget', 2])
  })
  test.each<[Target, { x: number; y: number }]>([
    ['Right', SPOT],
    ['Here', HERE],
  ])('REQ-125: 落とし穴は、%s でもパーティ全体が落ち、着いたマスの罠も作動する', (target, cell) => {
    const game = beside('pit', {}, ({ floor, dungeon, save }) => {
      floor.traps = []
      digPit(dungeon, { depth: 1, ...cell }, { depth: 2, x: 2, y: 1 })
      floor.traps.forEach((trap) => (trap.state = 'Discovered'))
      dungeon.floors[1]?.traps.push(trapAt({ x: 2, y: 1 }, 'bear-trap', 'Hidden'))
      save.party.heldTurns = 1
    })
    const after = accepted(game, disarm(target), springing().dice, {}, [
      ...[failed, sprung('pit'), sprung('bear-trap')],
    ])
    expect(after.party).toMatchObject({ position: { depth: 2, x: 2, y: 1 }, heldTurns: 3 })
  })
  test('REQ-175: テレポーターは、パーティ全体を移す', () => {
    // 今いるマスと、罠のマスは選ばない。候補は左上から並ぶ
    const cells = [1, 4, 5].map((x) => ({ x, y: 1 })).concat([1, 2, 3, 4, 5].map((x) => ({ x, y: 2 })))
    cells.forEach((cell, i) => {
      const { dice, asked } = springing({ TeleportCell: [i] })
      const after = accepted(beside('teleporter'), disarm(), dice, {}, [failed, sprung('teleporter')])
      expect(after.party.position).toEqual({ depth: 1, ...cell })
      expect(asked[2]).toEqual(['TeleportCell', cells.length])
    })
  })
  test('REQ-166: テレポーターの行き先がなければ移らず、今いるマスの罠もイベントも起きない', () => {
    const { game } = walkIn(
      ['------', '|<@.>|', '------'],
      ({ first, floor, dungeon }) => {
        first.class = 'Thief'
        floor.traps = [trapAt(SPOT, 'teleporter'), trapAt(HERE, 'bear-trap')]
        floor.monsters = [monster(1600, 1, 1), monster(1601, 4, 1)]
        putEvent(dungeon, { depth: 1, ...HERE }, 'e1')
      },
      { scenario: { ...scenarioWith({}, { goal: ['e1'] }), letterMap: scenarioWithMonsters().letterMap } },
    )
    const after = accepted(game, disarm(), springing().dice, {}, [failed, sprung('teleporter')])
    expect(after.party).toEqual(game.party)
  })
  test('眠りガスは、担当者のほかの者にも及ぶ', () => {
    const game = beside('sleeping-gas', {}, ({ save }) => {
      addMember(save, {})
    })
    const { dice } = springing({ Resist: [false, false], Wake: [false, false] })
    accepted(game, disarm(), dice, {}, [
      ...[failed, sprung('sleeping-gas')],
      { type: 'FellAsleep', characters: [1, 2] },
    ])
  })
  test('REQ-166: 動いていないので、今いるマスの罠もイベントも起きない', () => {
    const game = beside(
      'bear-trap',
      {},
      ({ floor, dungeon }) => {
        floor.traps.push(trapAt(HERE, 'arrow'))
        putEvent(dungeon, { depth: 1, ...HERE }, 'e1')
      },
      scenarioWith({}, { goal: ['e1'] }),
    )
    const after = accepted(game, disarm(), springing().dice, {}, [failed, sprung('bear-trap')])
    expect(after.scenario).toEqual(game.scenario)
  })
  test('REQ-56: LITOFEIT が有効なら、失敗しても作動しない', () => {
    const game = beside('bear-trap', {}, ({ save }) => {
      save.party.activeEffects = [{ spell: 'litofeit', duration: 'WholeExpedition', remainingTurns: null }]
    })
    accepted(game, disarm(), queuedDice({ DisarmSucceeds: [false] }).dice, {}, [failed])
  })
  test('REQ-110: 作動した罠で全滅したら、街に戻る', () => {
    const game = beside('arrow', { hp: 1 })
    const remade = structuredClone(game.dungeon) as Dungeon
    const { dice } = springing({ TrapTarget: [0], TrapHits: [true], TrapDamage: [1] })
    const after = accepted(game, disarm(), dice, { createDungeon: () => remade }, [
      ...[failed, sprung('arrow')],
      { type: 'Hurt', damages: [{ character: 1, amount: 1 }] },
      ...[{ type: 'Died', character: 1 } as const, { type: 'PartyWiped' } as const],
    ])
    expect(after.mode).toBe('Town')
  })
})

describe('REQ-06: 解除できない', () => {
  test('見つけていない罠と、解除済みの罠と、罠のない所は、同じ理由で拒否する', () => {
    for (const state of ['Hidden', 'Disarmed'] as const) {
      const game = beside('bear-trap', {}, ({ floor }) => (floor.traps = [trapAt(SPOT, 'bear-trap', state)]))
      expectRejected(game, disarm(), 'NoTrap')
    }
    expectRejected(beside(), disarm('Down'), 'NoTrap')
    expectRejected(beside(), disarm('Up'), 'NoTrap')
    expectRejected(beside(), disarm('Here'), 'NoTrap')
  })
  test('壁の角の向こうの罠には届かない', () => {
    const { game } = walkIn(['-----', '|<@-|', '|.>.|', '-----'], ({ floor }) => {
      floor.traps = [trapAt({ x: 3, y: 2 }, 'bear-trap')]
    })
    expectRejected(game, disarm('DownRight'), 'NoTrap')
  })
  test('行動可能でない者と、パーティにいない者には頼めない', () => {
    const game = beside('bear-trap', {}, ({ save, first }) => {
      addMember(save, { class: 'Thief', status: 'Paralyzed' })
      save.roster.push({ ...structuredClone(first), id: 3, name: '留守番', inventory: [] })
    })
    expectRejected(game, disarm('Right', 2), 'NotOk')
    expectRejected(game, disarm('Right', 3), 'NotInParty')
  })
  test.each(MODES.filter((mode) => mode !== 'Exploration'))('%s では解除できない', (mode) => {
    expectRejected(gameIn(mode), disarm(), 'WrongMode')
  })
  test('REQ-07, 168: 処理の途中と、行動可能な者がいないときは解除できない', () => {
    expectRejected(withPhase(beside(), { kind: 'MonsterPhase' }), disarm(), 'Busy')
    expectRejected(beside('bear-trap', { status: 'Asleep' }), disarm(), 'NoAbleMember')
  })
})

test('T-15: 解除の技能は THIEF > NINJA > ほかのクラス', () => {
  const skills = Object.fromEntries(tables.exploration.classes.map((c) => [c.id, c.disarm]))
  const { Thief: thief = 0, Ninja: ninja = 0, ...others } = skills
  expect(thief).toBeGreaterThan(ninja)
  expect(ninja).toBeGreaterThan(Math.max(...Object.values(others)))
})
