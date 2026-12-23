import { describe, expect, test } from 'vitest'
import type { Game } from '../../src/domain/game.ts'
import type { Command, Reason } from '../../src/domain/turn.ts'
import type { Character, LifeStatus } from '../../src/generated/save-data.ts'
import { character } from '../schema/sample.ts'
import { addMember, gameIn, MODES, queuedDice } from './games.ts'
import { accepted, expectRejected, find } from './operate.ts'

// 寺院（Issue #20）。期待する値は、T-11 から手で計算したもの

/** 1人目（id 1）が払い、レベル3で生命力 8 の2人目（id 2）を治す街。2人目は inParty でなければ名簿にいるだけ */
const temple = (patient: Partial<Character>, gold = 5000, inParty = true): Game =>
  gameIn('Town', (g) => {
    Object.assign(g.roster[0] ?? {}, { gold })
    const second = { level: 3, maxHp: 12, age: 1000, gold: 7, ...patient }
    if (inParty) addMember(g, second)
    else g.roster.push({ ...character(2, '2人目'), ...second })
  })
const heal = (target = 2, payer = 1): Command => ({ type: 'HealAtTemple', target, payer })
const dead = { status: 'Dead', hp: 0 } as const
const ashes = { status: 'Ashes', hp: 0 } as const

describe('REQ-13: 麻痺と石化は必ず治る', () => {
  test.each<[LifeStatus, number]>([
    ['Paralyzed', 300],
    ['Petrified', 600],
  ])('%s: レベル3で %i G。HP は変わらず、年を取る', (status, cost) => {
    const before = temple({ status, hp: 5 })
    const { dice, asked } = queuedDice({ TreatmentWeeks: [52] })
    const after = accepted(before, heal(), dice)
    expect(find(after, 1)).toEqual({ ...find(before, 1), gold: 5000 - cost })
    // REQ-117: 1〜52 週
    expect(find(after, 2)).toEqual({ ...find(before, 2), status: 'Ok', age: 1052 })
    expect(asked).toEqual([['TreatmentWeeks', 1, 52]])
  })
})

describe('REQ-13, REQ-14: 蘇生', () => {
  test.each([
    { from: dead, cost: 750, hp: 1, chance: 0.75 },
    { from: ashes, cost: 1500, hp: 12, chance: 0.65 },
  ])('$from.status から成功すると HP $hp。年を取る', ({ from, cost, hp, chance }) => {
    const before = temple(from)
    const { dice, asked } = queuedDice({ TreatmentSucceeds: [true], TreatmentWeeks: [1] })
    const after = accepted(before, heal(), dice)
    expect(find(after, 1).gold).toBe(5000 - cost)
    expect(find(after, 2)).toEqual({ ...find(before, 2), status: 'Ok', hp, age: 1001 })
    expect(asked).toEqual([
      ['TreatmentSucceeds', chance],
      ['TreatmentWeeks', 1, 52],
    ])
  })
  test.each([
    { from: dead, cost: 750, to: 'Ashes' },
    { from: ashes, cost: 1500, to: 'Lost' },
  ])('$from.status から失敗すると $to。料金は戻らず、年は取らない', ({ from, cost, to }) => {
    const before = temple(from)
    const after = accepted(before, heal(), queuedDice({ TreatmentSucceeds: [false] }).dice)
    expect(find(after, 1).gold).toBe(5000 - cost)
    expect(find(after, 2)).toEqual({ ...find(before, 2), status: to })
  })
  test('生命力 18 の死亡者は、確率が 100% で頭打ちになる', () => {
    const { attributes } = character(2, '2人目')
    const before = temple({ ...dead, attributes: { ...attributes, vitality: 18 } })
    const { dice, asked } = queuedDice({ TreatmentSucceeds: [true], TreatmentWeeks: [1] })
    accepted(before, heal(), dice)
    expect(asked[0]).toEqual(['TreatmentSucceeds', 1])
  })
})

describe('REQ-13: 患者と払う者', () => {
  test('料金がちょうどあれば払える。1 G 足りなければ拒否し、何も変えない', () => {
    const { dice } = queuedDice({ TreatmentWeeks: [1] })
    const patient = { status: 'Paralyzed' } as const
    expect(find(accepted(temple(patient, 300), heal(), dice), 1).gold).toBe(0)
    expectRejected(temple(patient, 299), heal(), 'NoGold')
  })
  test('本人のお金でも払える。死亡していてもよい', () => {
    const before = temple({ ...dead, gold: 800 })
    const { dice } = queuedDice({ TreatmentSucceeds: [true], TreatmentWeeks: [1] })
    const after = accepted(before, heal(2, 2), dice)
    expect(find(after, 1)).toEqual(find(before, 1))
    expect(find(after, 2)).toMatchObject({ gold: 50, status: 'Ok', hp: 1, age: 1001 })
  })
  test('患者は、パーティにいなくてもよい', () => {
    const before = temple(dead, 5000, false)
    const { dice } = queuedDice({ TreatmentSucceeds: [true], TreatmentWeeks: [1] })
    const after = accepted(before, heal(), dice)
    expect(find(after, 2).status).toBe('Ok')
    expect(after.party).toEqual(before.party)
  })
  test.each<[string, Game, Command, Reason]>([
    ['患者が名簿にいない', temple(dead), heal(99), 'NoCharacter'],
    [
      '治せない患者で、払う者もパーティにいない（患者の理由が先）',
      temple({ gold: 5000 }, 5000, false),
      heal(1, 2),
      'NotTreatable',
    ],
    [
      '患者は治せるが、払う者がパーティにいない',
      temple({ ...dead, gold: 5000 }, 0, false),
      heal(2, 2),
      'NotInParty',
    ],
    ['行動可能な者', temple({}), heal(), 'NotTreatable'],
    ['消失した者', temple({ status: 'Lost', hp: 0 }), heal(), 'NotTreatable'],
    ['治す必要がなく、お金もない', temple({}, 0), heal(), 'NotTreatable'],
  ])('拒否する: %s', (_label, game, command, reason) => {
    expectRejected(game, command, reason)
  })
})

test.each(MODES.filter((mode) => mode !== 'Town'))('REQ-06: %s では使えない', (mode) => {
  expectRejected(gameIn(mode), heal(1, 1), 'WrongMode')
})
