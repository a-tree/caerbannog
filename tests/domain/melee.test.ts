import { describe, expect, test } from 'vitest'
import {
  attackOf,
  delayOf,
  memberHitChance,
  monsterHitChance,
  reachChance,
  type MemberAttack,
} from '../../src/domain/melee.ts'
import type { Character } from '../../src/generated/save-data.ts'
import { character } from '../schema/sample.ts'
import { tables } from './games.ts'

// T-12 の、行動順・命中・ダメージの式（Wizardry I）。期待する値は、逆コンパイルの式から手で計算した

const member = (change: Partial<Character>, strength = 10): Character => ({
  ...character(1, '見本'),
  ...{ class: 'Fighter', level: 1, inventory: [] },
  ...change,
  attributes: { strength, iq: 10, piety: 10, vitality: 10, agility: 10, luck: 10 },
})
const wearing = (...ids: string[]): Pick<Character, 'inventory'> => ({
  inventory: ids.map((definitionId, i) => ({
    item: { id: 100 + i, definitionId, quantity: 1, curseKnown: false },
    equipped: true,
  })),
})

describe('味方の攻撃', () => {
  test.each<[string, Partial<Character>, number, Partial<MemberAttack>]>([
    ['素手の FIGHTER', {}, 10, { hit: 2, attacks: 1, dice: { count: 2, sides: 2, bonus: 0 } }],
    ['レベル 10', { level: 10 }, 10, { hit: 5, attacks: 3 }],
    ['MAGE のレベル 10', { class: 'Mage', level: 10 }, 10, { hit: 2, attacks: 1 }],
    ['力 18', {}, 18, { hit: 5, dice: { count: 2, sides: 2, bonus: 3 } }],
    ['力 4', {}, 4, { hit: 0, dice: { count: 2, sides: 2, bonus: 0 } }],
    ['素手の NINJA', { class: 'Ninja' }, 10, { hit: 2, attacks: 2, dice: { count: 2, sides: 4, bonus: 0 } }],
    ['剣', wearing('long-sword'), 16, { hit: 7, dice: { count: 1, sides: 8, bonus: 1 } }],
    ['攻撃回数の多い剣', wearing('long-sword-plus-2'), 10, { attacks: 3 }],
    ['攻撃回数の多い剣と、レベル 20', { level: 20, ...wearing('long-sword-plus-2') }, 10, { attacks: 5 }],
    ['命中を下げる鎧', wearing('cursed-robe'), 10, { hit: 0 }],
    ['攻撃回数の上限', { level: 100 }, 10, { attacks: 10 }],
  ])('%s', (_name, change, strength, expected) => {
    expect(attackOf(member(change, strength), tables)).toMatchObject(expected)
  })
  test('装備していない武器は使わない', () => {
    const { inventory } = wearing('long-sword')
    const carried = member({ inventory: inventory.map((entry) => ({ ...entry, equipped: false })) })
    expect(attackOf(carried, tables)).toEqual(attackOf(member({}), tables))
  })
  test('属性の合わない武器は、命中が1下がり、素手と同じダメージになる', () => {
    const evil = tables.items.items.find(({ slot, alignment }) => slot === 'Weapon' && alignment === 'Evil')
    if (!evil) throw new Error('悪の武器がない')
    const attack = attackOf(member({ alignment: 'Good', ...wearing(evil.id) }), tables)
    expect(attack).toMatchObject({ hit: 1, attacks: 1, dice: { count: 2, sides: 2, bonus: 0 } })
  })
})

describe('REQ-128, 195: 弓と射程', () => {
  const NEAR = { front: 2, back: 0 }
  test('武器の射程と使う弾。素手と、属性の合わない武器は、近接と同じ', () => {
    const of = (...ids: string[]) => attackOf(member({ alignment: 'Good', ...wearing(...ids) }), tables)
    expect(of()).toMatchObject({ range: NEAR, ammo: null })
    expect(of('long-bow')).toMatchObject({ range: { front: 4, back: 4 }, ammo: 'arrow' })
    expect(of('heavy-crossbow')).toMatchObject({ range: { front: 4, back: 4 }, ammo: 'bolt' })
    const items = tables.items.items.map((row) =>
      row.id === 'long-bow' ? { ...row, alignment: 'Evil' as const } : row,
    )
    const good = member({ alignment: 'Good', ...wearing('long-bow') })
    expect(attackOf(good, { ...tables, items: { items } })).toMatchObject({ range: NEAR, ammo: null })
  })
  test('弓の命中は SAMURAI > FIGHTER = NINJA >> その他。弓のほかの武器では変わらない', () => {
    const hitOf = (job: Character['class'], id: string) =>
      attackOf(member({ class: job, ...wearing(id) }), tables).hit
    const bonus = (job: Character['class']) => hitOf(job, 'long-bow') - hitOf(job, 'long-sword')
    expect((['Samurai', 'Fighter', 'Ninja', 'Lord', 'Thief', 'Mage'] as const).map(bonus)).toEqual([
      ...[2, 0, 0],
      ...[-3, -3, -3],
    ])
    expect(hitOf('Thief', 'light-crossbow') - hitOf('Thief', 'long-sword-plus-1')).toBe(-3)
  })
})

describe('REQ-259, 260: 投げたときの命中とダメージ', () => {
  const thrownBy = (job: Character['class'], level: number, id = 'dagger') =>
    attackOf(member({ class: job, level, ...wearing(id) }), tables).thrown
  test('クラスの基本値とレベルの伸びに、武器の命中と力の修正を足す', () => {
    // 短刀の命中は +1
    expect(thrownBy('Ninja', 1)).toEqual({ hit: 7, multiplier: 1.2, returns: false })
    expect(thrownBy('Thief', 13)).toEqual({ hit: 9, multiplier: 1, returns: false })
    expect(thrownBy('Fighter', 13)).toEqual({ hit: 7, multiplier: 0.8, returns: false })
    expect(thrownBy('Mage', 13)).toEqual({ hit: 1, multiplier: 0.5, returns: false })
    expect(attackOf(member(wearing('dagger'), 18), tables).thrown?.hit).toBe(6)
  })
  test('戻る武器と、投げられない武器', () => {
    expect(thrownBy('Thief', 1, 'thieves-dagger')?.returns).toBe(true)
    expect(thrownBy('Fighter', 1, 'long-sword')).toBeNull()
    expect(attackOf(member({}), tables).thrown).toBeNull()
    // 属性の合わない手裏剣は、素手とみなす
    expect(attackOf(member({ alignment: 'Good', ...wearing('shuriken') }), tables).thrown).toBeNull()
  })
})

describe('命中の確率', () => {
  const strike = (hit: number, ac: number, groupNumber: number) =>
    memberHitChance(hit, ac, groupNumber, tables)
  test('味方: 必要な値は 21 − AC − 命中 ＋ 3 ×（何番目か）− 6', () => {
    // 21 − 10 − 2 − 3 = 6 以上
    expect(strike(2, 10, 1)).toBeCloseTo(14 / 20)
    expect(strike(2, 10, 2)).toBeCloseTo(11 / 20)
    expect(strike(2, 10, 4)).toBeCloseTo(5 / 20)
    expect(strike(50, 10, 1)).toBeCloseTo(19 / 20)
    expect(strike(0, -20, 1)).toBeCloseTo(1 / 20)
  })
  test('敵: 必要な値は 20 − AC − レベル。防御していれば ＋ 2', () => {
    expect(monsterHitChance(1, 10, false, tables)).toBeCloseTo(11 / 20)
    expect(monsterHitChance(1, 10, true, tables)).toBeCloseTo(9 / 20)
    expect(monsterHitChance(50, 10, false, tables)).toBeCloseTo(19 / 20)
    expect(monsterHitChance(1, -20, false, tables)).toBeCloseTo(1 / 20)
  })
})

test('届く確率: 後ろのグループほど、必ず打撃を行える数が減る', () => {
  const row = (groupNumber: number) => [0, 1, 2, 3, 4].map((i) => reachChance(groupNumber, i, tables))
  expect(row(1)).toEqual([1, 1, 1, 1, 0.5])
  expect(row(4)).toEqual([1, 0.8, 0.8, 0.8, 0.8])
})

test('素早さによる、行動の順番の修正', () => {
  const delays = Array.from({ length: 19 }, (_, agility) => delayOf(agility, tables))
  expect(delays).toEqual([3, 3, 3, 3, 2, 2, 1, 1, 0, 0, 0, 0, 0, 0, 0, -1, -2, -3, -4])
})
