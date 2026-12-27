import { describe, expect, test } from 'vitest'
import { advance, type Command } from '../../src/domain/turn.ts'
import type { Character, LifeStatus } from '../../src/generated/save-data.ts'
import { addMember, gameIn, MODES, noDice, noDungeon, queuedDice, rules, tables, withPhase } from './games.ts'
import { accepted, expectRejected, find } from './operate.ts'
import { floorOf, scenarioWithMonsters, walkIn } from './walks.ts'

// REQ-46, 47: 休憩。祈り（REQ-147）は prayer.test.ts

const REST: Command = { type: 'Rest' }
const HALL = ['------', '|<@.>|', '------']
const rest = rules.rest
const context = { dice: noDice, rules, tables, createDungeon: noDungeon }

/** 1人目を書き換えた、休憩できるゲーム */
const tired = (change: Partial<Character>, more: Partial<Character>[] = []) =>
  walkIn(HALL, ({ save, first }) => {
    // MP が回復しないことも分かるように、使い切っておく
    first.mp.Mage[0] = 0
    Object.assign(first, { hp: 1, maxHp: 50 }, change)
    more.forEach((other) => {
      addMember(save, other)
    })
  }).game

describe('REQ-46: 休憩', () => {
  test('生命力に応じた確率で HP が回復し、turn が 1 進む。MP と位置と年齢は変わらない', () => {
    const before = tired({ attributes: { ...find(tired({}), 1).attributes, vitality: 9 } })
    const { dice, asked } = queuedDice({ RestHeals: [true] })
    const after = accepted(before, REST, dice)
    expect(asked).toEqual([['RestHeals', 9 / rest.vitalityDivisor]])
    expect(after).toMatchObject({ turn: before.turn + 1, phase: { kind: 'MonsterPhase' } })
    expect(after.party).toEqual(before.party)
    expect(find(after, 1)).toEqual({ ...find(before, 1), hp: 1 + rest.amountBase })
  })
  test('抽選に外れると回復しないが、turn は進む', () => {
    const before = tired({})
    const after = accepted(before, REST, queuedDice({ RestHeals: [false] }).dice)
    expect(after.roster).toEqual(before.roster)
    expect(after.turn).toBe(before.turn + 1)
  })
  test('レベルが上がると、1回の回復量が増える', () => {
    const level = rest.levelDivisor * 2
    const after = accepted(tired({ level }), REST, queuedDice({ RestHeals: [true] }).dice)
    expect(find(after, 1).hp).toBe(1 + rest.amountBase + 2)
    const almost = accepted(tired({ level: level - 1 }), REST, queuedDice({ RestHeals: [true] }).dice)
    expect(find(almost, 1).hp).toBe(1 + rest.amountBase + 1)
  })
  test('上限を超えない。上限なら抽選もしない', () => {
    const level = rest.levelDivisor * 5
    const after = accepted(tired({ level, hp: 49 }), REST, queuedDice({ RestHeals: [true] }).dice)
    expect(find(after, 1).hp).toBe(50)
    // noDice なので、抽選が起きただけで失敗する
    expect(find(accepted(tired({ hp: 50 }), REST), 1).hp).toBe(50)
  })
  test('並び順に1人ずつ判定する。パーティにいない者は回復しない', () => {
    const before = walkIn(HALL, ({ save, first }) => {
      Object.assign(first, { hp: 1 })
      addMember(save, { hp: 1 })
      save.roster.push({ ...structuredClone(first), id: 3, name: '留守番', inventory: [] })
    }).game
    const { dice, unused } = queuedDice({ RestHeals: [false, true] })
    const after = accepted(before, REST, dice)
    expect(after.roster.map(({ hp }) => hp)).toEqual([1, 1 + rest.amountBase, 1])
    expect(unused()).toBe(0)
  })
  test.each<[LifeStatus, boolean]>([
    ['Asleep', true],
    ['Paralyzed', true],
    ['Petrified', true],
    ['Dead', false],
    ['Ashes', false],
    ['Lost', false],
  ])('%s の者が回復するか: %s。状態は変わらない', (status, heals) => {
    const hp = heals ? 1 : 0
    const before = tired({ hp: 50 }, [{ status, hp, maxHp: 50 }])
    const { dice, unused } = queuedDice({ RestHeals: heals ? [true] : [] })
    const after = accepted(before, REST, dice)
    expect(find(after, 2)).toMatchObject({ status, hp: heals ? 1 + rest.amountBase : 0 })
    expect(unused()).toBe(0)
  })
})

test('REQ-47: 続けて休憩しても、新しいモンスターは現れない', () => {
  let game = walkIn(HALL, () => undefined, { scenario: scenarioWithMonsters() }).game
  for (let i = 0; i < 100; i++) {
    // HP は満ちていて、モンスターもいないので、抽選は1つも起きない
    game = advance(accepted(game, REST), context).game
  }
  expect(floorOf(game).monsters).toEqual([])
})

test('REQ-168: 行動可能な者がいなくても、休憩はできる', () => {
  const before = tired({ status: 'Asleep' })
  expect(accepted(before, REST, queuedDice({ RestHeals: [false] }).dice).turn).toBe(before.turn + 1)
})

test.each(MODES.filter((mode) => mode !== 'Exploration'))('REQ-06: %s では休憩できない', (mode) => {
  expectRejected(gameIn(mode), REST, 'WrongMode')
})
test('REQ-07: 処理の途中には休憩できない', () => {
  expectRejected(withPhase(tired({}), { kind: 'MonsterPhase' }), REST, 'Busy')
})
