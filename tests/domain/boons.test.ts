import { describe, expect, test } from 'vitest'
import type { Boon } from '../../src/domain/boons.ts'
import type { Command, GameEvent } from '../../src/domain/turn.ts'
import type { Attributes, Character } from '../../src/generated/save-data.ts'
import { addMember, gameIn, queuedDice, tables } from './games.ts'
import { accepted, expectRejected, find, resumed } from './operate.ts'

// REQ-231: IHALON の恩恵（Issue #112）

const full = () => Array.from({ length: 7 }, () => 2)
const YEAR = tables.races.aging.weeksPerYear
const attributes = (change: Partial<Attributes> = {}): Attributes => ({
  ...{ strength: 18, iq: 18, piety: 18, vitality: 18, agility: 18, luck: 18 },
  ...change,
})
const cursed = tables.items.items.find((item) => item.cursed && item.slot === 'Weapon')
const plain = tables.items.items.find((item) => !item.cursed && item.slot === 'Armor')
if (!cursed || !plain) throw new Error('見本にする品がない')
const entry = (id: number, definitionId: string, equipped: boolean, curseKnown: boolean) => ({
  ...{ item: { id, definitionId, quantity: 1, curseKnown }, equipped },
})

/** 1人目が IHALON を覚えていて、2人目がいるキャンプ */
const camp = (ally: Partial<Character> = {}, caster: Partial<Character> = {}) =>
  gameIn('Camp', (save) => {
    Object.assign(save.roster[0] ?? {}, {
      ...{ class: 'Priest', knownSpells: ['ihalon'] },
      ...{ mp: { Mage: full(), Priest: full() }, maxMp: { Mage: full(), Priest: full() } },
      ...caster,
    })
    addMember(save, { hp: 20, maxHp: 20, ...ally })
  })
const cast = (boon?: Boon, ally = 2): Command => ({
  ...{ type: 'CastInCamp', character: 1, spell: 'ihalon', ally },
  ...(boon && { boon }),
})
const told: GameEvent = { type: 'SpellCast', character: 1, spell: 'ihalon' }
const SPENT = [2, 2, 2, 2, 2, 2, 1]
const ATTRIBUTE: Boon = { type: 'Attribute' }
const YOUTH: Boon = { type: 'Youth' }
const unbind = (item: number): Boon => ({ type: 'Unbind', item })

describe('能力値を上げる', () => {
  test('18 未満のものから無作為に1つが 1 増える。MP は減り、呪文は忘れない', () => {
    const before = camp({ attributes: attributes({ iq: 17, luck: 5 }) })
    const { dice, asked } = queuedDice({ AttributeBlessed: [1] })
    const after = accepted(before, cast(ATTRIBUTE), dice, {}, [
      told,
      { type: 'AttributeChanged', character: 2, attribute: 'luck', change: 1 },
    ])
    expect(asked).toEqual([['AttributeBlessed', 2]])
    expect(find(after, 2)).toEqual({ ...find(before, 2), attributes: attributes({ iq: 17, luck: 6 }) })
    expect(find(after, 1).mp.Priest).toEqual(SPENT)
    expect(find(after, 1).knownSpells).toEqual(['ihalon'])
    expect(after.turn).toBe(before.turn + 1)
  })
  test('自分にかけても、MP は減ったまま', () => {
    const before = camp({}, { attributes: attributes({ iq: 17 }) })
    const { dice } = queuedDice({ AttributeBlessed: [0] })
    const after = accepted(before, cast(ATTRIBUTE, 1), dice, {}, [
      told,
      { type: 'AttributeChanged', character: 1, attribute: 'iq', change: 1 },
    ])
    expect(find(after, 1)).toMatchObject({ attributes: attributes(), mp: { Priest: SPENT } })
  })
  test('全て 18 なら選べない', () => {
    expectRejected(camp({ attributes: attributes() }), cast(ATTRIBUTE), 'AttributesAtMax')
  })
})

describe('若返る', () => {
  test.each([1, 3])('27歳ちょうどから選べる。5 ＋ %i 歳若返り、年に満たない週は変わらない', (roll) => {
    const before = camp({ age: 27 * YEAR + 3 })
    const { dice, asked } = queuedDice({ YearsShed: [roll] })
    const after = accepted(before, cast(YOUTH), dice, {}, [
      told,
      { type: 'GrewYounger', character: 2, years: 5 + roll },
    ])
    expect(asked).toEqual([['YearsShed', 1, 3]])
    expect(find(after, 2)).toEqual({ ...find(before, 2), age: (22 - roll) * YEAR + 3 })
  })
  test('27歳になる前の週までは選べない', () => {
    expectRejected(camp({ age: 27 * YEAR - 1 }), cast(YOUTH), 'TooYoung')
    const { dice } = queuedDice({ YearsShed: [1] })
    accepted(camp({ age: 27 * YEAR }), cast(YOUTH), dice, {}, [
      told,
      { type: 'GrewYounger', character: 2, years: 6 },
    ])
  })
})

describe('呪われた装備を外す', () => {
  const inventory = [entry(901, cursed.id, true, true), entry(902, plain.id, true, false)]
  test('選んだ品だけが外れ、呪われたまま持ち物に残る。装備し直すと、また外せない', () => {
    const before = camp({ inventory, class: 'Fighter' })
    const after = accepted(before, cast(unbind(901)), undefined, {}, [
      told,
      { type: 'Unbound', character: 2, item: 901 },
    ])
    expect(find(after, 2)).toEqual({
      ...find(before, 2),
      inventory: [entry(901, cursed.id, false, true), entry(902, plain.id, true, false)],
    })
    const again = accepted(resumed(after), { type: 'EquipItem', character: 2, item: 901 }, undefined, {}, [
      { type: 'CursedItemEquipped', character: 2, item: 901 },
    ])
    expectRejected(again, { type: 'UnequipItem', character: 2, item: 901 }, 'Stuck')
  })
  test('2つあっても、選んだ1つだけが外れる', () => {
    // 鎧は、属性が合わずに呪われた品と同じ状態
    const both = [entry(901, cursed.id, true, true), entry(902, plain.id, true, true)]
    const after = accepted(camp({ inventory: both }), cast(unbind(902)), undefined, {}, [
      told,
      { type: 'Unbound', character: 2, item: 902 },
    ])
    expect(find(after, 2).inventory.map(({ equipped }) => equipped)).toEqual([true, false])
  })
  test('属性が合わずに呪われた品は、外すと呪いが消え、属性の合う者は普通に着脱できる', () => {
    const armor = 'neutral-plate-plus-2'
    const before = gameIn('Camp', (save) => {
      const points = { Mage: full(), Priest: full() }
      Object.assign(save.roster[0] ?? {}, {
        ...{ class: 'Fighter', alignment: 'Neutral', inventory: [] },
        ...{ knownSpells: ['ihalon'], mp: points, maxMp: points },
      })
      addMember(save, { class: 'Fighter', alignment: 'Good', inventory: [entry(901, armor, false, false)] })
    })
    const curse = (game: typeof before) =>
      accepted(game, { type: 'EquipItem', character: 2, item: 901 }, undefined, {}, [
        { type: 'CursedItemEquipped', character: 2, item: 901 },
      ])
    const freed = resumed(
      accepted(curse(before), cast(unbind(901)), undefined, {}, [
        told,
        { type: 'Unbound', character: 2, item: 901 },
      ]),
    )
    expect(find(freed, 2).inventory).toEqual([entry(901, armor, false, false)])
    // 元の者が装備し直せば、また呪われる
    expectRejected(curse(freed), { type: 'UnequipItem', character: 2, item: 901 }, 'Stuck')
    const given = accepted(freed, { type: 'GiveItem', from: 2, to: 1, item: 901 })
    const worn = accepted(given, { type: 'EquipItem', character: 1, item: 901 })
    accepted(worn, { type: 'UnequipItem', character: 1, item: 901 })
  })
  test('呪われていない装備、装備していない品、持っていない品は選べない', () => {
    expectRejected(camp({ inventory }), cast(unbind(902)), 'NotStuck')
    const loose = [entry(901, cursed.id, false, true)]
    expectRejected(camp({ inventory: loose }), cast(unbind(901)), 'NotStuck')
    expectRejected(camp(), cast(unbind(999)), 'NotStuck')
  })
})

describe('唱えられる相手', () => {
  test.each(['Dead', 'Ashes', 'Lost'] as const)('%s の者には唱えられない', (status) => {
    expectRejected(camp({ status, hp: 0, age: 40 * YEAR }), cast(YOUTH), 'AllyDead')
  })
  test('石化した者にも唱えられ、石化は治らない', () => {
    const { dice } = queuedDice({ YearsShed: [1] })
    const after = accepted(camp({ status: 'Petrified', age: 40 * YEAR }), cast(YOUTH), dice, {}, [
      told,
      { type: 'GrewYounger', character: 2, years: 6 },
    ])
    expect(find(after, 2)).toMatchObject({ status: 'Petrified', age: 34 * YEAR })
  })
  test('恩恵を選んでいないか、パーティにいない者なら拒否する', () => {
    expectRejected(camp(), cast(), 'NoBoon')
    expectRejected(camp(), cast(ATTRIBUTE, 9), 'NotInParty')
  })
})
