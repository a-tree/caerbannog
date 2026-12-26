import { describe, expect, test } from 'vitest'
import { revivalOf } from '../../src/domain/spells.ts'
import type { Command, GameEvent } from '../../src/domain/turn.ts'
import type { Attributes, Character } from '../../src/generated/save-data.ts'
import { addMember, gameIn, queuedDice, tables } from './games.ts'
import { accepted, expectRejected, find } from './operate.ts'

// REQ-14, 49, 93, 101: 蘇生の呪文 DI と KADORTO。値は Wizardry I（CAMP の DIKADORT）

const full = () => Array.from({ length: 7 }, () => 2)
const attributes = (vitality: number): Attributes => ({
  ...{ strength: 10, iq: 10, piety: 10, vitality, agility: 10, luck: 10 },
})
/** 1人目が2つの呪文を覚えていて、2人目が倒れているキャンプ */
const camp = (status: Character['status'], vitality = 10, change: Partial<Character> = {}) =>
  gameIn('Camp', (save) => {
    Object.assign(save.roster[0] ?? {}, {
      ...{ class: 'Priest', knownSpells: ['di', 'kadorto'] },
      ...{ mp: { Mage: full(), Priest: full() }, maxMp: { Mage: full(), Priest: full() } },
    })
    const hp = ['Dead', 'Ashes', 'Lost'].includes(status) ? 0 : 20
    addMember(save, { status, hp, maxHp: 50, attributes: attributes(vitality), ...change })
  })
const cast = (spell: string, ally?: number): Command => ({
  ...{ type: 'CastInCamp', character: 1, spell },
  ...(ally !== undefined && { ally }),
})
const told = (spell: string): GameEvent => ({ type: 'SpellCast', character: 1, spell })
const WEAKENED: GameEvent = {
  ...{ type: 'AttributeChanged', character: 2, attribute: 'vitality', change: -1 },
}
const revived = (spell: string): GameEvent[] => [told(spell), { type: 'Revived', character: 2 }, WEAKENED]
const failed = (spell: string, status: 'Ashes' | 'Lost'): GameEvent[] => [
  told(spell),
  { type: 'RevivalFailed', character: 2, status },
]

describe('生き返る', () => {
  test.each([
    ['di', 'Dead', 1, 4],
    ['kadorto', 'Dead', 50, 6],
    ['kadorto', 'Ashes', 50, 6],
  ] as const)(
    '%s は %s の者を HP %i で生き返らせる。確率は 生命力 × 4 ＋ 1（%%）で、生命力が1下がる',
    (spell, status, hp, index) => {
      const before = camp(status)
      const { dice, asked } = queuedDice({ RevivalSucceeds: [true] })
      const after = accepted(before, cast(spell, 2), dice, {}, revived(spell))
      expect(asked).toEqual([['RevivalSucceeds', 0.41]])
      expect(find(after, 2)).toEqual({ ...find(before, 2), status: 'Ok', hp, attributes: attributes(9) })
      expect(find(after, 1).mp.Priest).toEqual(full().map((left, i) => (i === index ? left - 1 : left)))
      // 寺院と違い、年は取らない。キャンプなので turn も進まない
      expect(after.turn).toBe(before.turn)
    },
  )
  // 原典では、毒は HP がなくなったときに消え、沈黙は戦闘の間だけ。残すと、DI の HP 1 では次のターンに必ず死ぬ
  test('毒も沈黙も残らない', () => {
    const { dice } = queuedDice({ RevivalSucceeds: [true] })
    const after = accepted(
      camp('Dead', 10, { poisoned: true, silenced: true }),
      cast('di', 2),
      dice,
      {},
      revived('di'),
    )
    expect(find(after, 2)).toMatchObject({ status: 'Ok', hp: 1, poisoned: false, silenced: false })
  })
  test('生命力 4 なら、3 になって生き返る', () => {
    const { dice } = queuedDice({ RevivalSucceeds: [true] })
    const after = accepted(camp('Dead', 4), cast('di', 2), dice, {}, revived('di'))
    expect(find(after, 2)).toMatchObject({ status: 'Ok', attributes: attributes(3) })
  })
})

describe('REQ-14: 失敗する', () => {
  test.each([
    ['di', 'Dead', 'Ashes'],
    ['kadorto', 'Dead', 'Ashes'],
    ['kadorto', 'Ashes', 'Lost'],
  ] as const)('%s に失敗すると、%s は %s になる。MP は減り、生命力は下がらない', (spell, from, to) => {
    const before = camp(from)
    const { dice } = queuedDice({ RevivalSucceeds: [false] })
    const after = accepted(before, cast(spell, 2), dice, {}, failed(spell, to))
    expect(find(after, 2)).toEqual({ ...find(before, 2), status: to })
    expect(find(after, 1).mp.Priest[spell === 'di' ? 4 : 6]).toBe(1)
  })
  test.each([
    ['di', 'Dead'],
    ['kadorto', 'Ashes'],
  ] as const)('%s が成功しても、生命力が 3 の %s の者は、耐えられずに消える', (spell, from) => {
    const before = camp(from, 3)
    const { dice } = queuedDice({ RevivalSucceeds: [true] })
    const after = accepted(before, cast(spell, 2), dice, {}, failed(spell, 'Lost'))
    expect(find(after, 2)).toEqual({ ...find(before, 2), status: 'Lost' })
  })
})

describe('REQ-101: 唱えられなければ拒否し、MP を減らさない', () => {
  test.each([
    ['di', 'Ashes'],
    ['di', 'Ok'],
    ['di', 'Lost'],
    ['di', 'Petrified'],
    ['kadorto', 'Ok'],
    ['kadorto', 'Lost'],
  ] as const)('%s は、%s の者には唱えられない', (spell, status) => {
    expectRejected(camp(status), cast(spell, 2), 'NotRevivable')
  })
  test('相手がパーティにいなければ拒否する', () => {
    expectRejected(camp('Dead'), cast('di'), 'NotInParty')
    expectRejected(camp('Dead'), cast('di', 9), 'NotInParty')
  })
  test('死亡した者に、回復の呪文は唱えられないまま', () => {
    const game = gameIn('Camp', (save) => {
      Object.assign(save.roster[0] ?? {}, { knownSpells: ['dios'], mp: { Mage: full(), Priest: full() } })
      addMember(save, { status: 'Dead', hp: 0 })
    })
    expectRejected(game, cast('dios', 2), 'AllyDead')
  })
})

describe('確認の画面に出す見込み', () => {
  const outlook = (status: Character['status'], vitality: number, spell = 'kadorto') =>
    revivalOf(find(camp(status, vitality), 2), spell, tables)
  test('確率と、失敗したときの状態', () => {
    expect(outlook('Dead', 18)).toEqual({ percent: 73, failure: 'Ashes', endures: true })
    expect(outlook('Ashes', 10)).toEqual({ percent: 41, failure: 'Lost', endures: true })
    expect(outlook('Dead', 3)).toEqual({ percent: 13, failure: 'Ashes', endures: false })
  })
  test('効かない相手と、蘇生でない呪文には、見込みがない', () => {
    expect(outlook('Ok', 10)).toBeNull()
    expect(outlook('Ashes', 10, 'di')).toBeNull()
    expect(outlook('Dead', 10, 'dios')).toBeNull()
  })
})
