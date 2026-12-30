import { describe, expect, test } from 'vitest'
import type { Game } from '../../src/domain/game.ts'
import { currentArmorClass } from '../../src/domain/memberEffects.ts'
import { isFading } from '../../src/domain/spells.ts'
import type { Command } from '../../src/domain/turn.ts'
import type { Character } from '../../src/generated/save-data.ts'
import { addMember, gameIn, MODES, queuedDice, rules, tables, withPhase } from './games.ts'
import { accepted, expectRejected, find, passed, resumed } from './operate.ts'

// キャンプで唱える呪文と、効果の解除（Issue #84）

const full = () => Array.from({ length: 7 }, () => 2)
const CASTER: Partial<Character> = {
  ...{ class: 'Bishop', knownSpells: tables.spellLearning.spells.map(({ id }) => id) },
  ...{ mp: { Mage: full(), Priest: full() }, maxMp: { Mage: full(), Priest: full() } },
}
/** 1人目が全ての呪文を覚えていて、2人目がいるキャンプ。有効な効果はない */
const camp = (ally: Partial<Character> = {}, caster: Partial<Character> = {}, mode: Game['mode'] = 'Camp') =>
  gameIn(mode, (save) => {
    Object.assign(save.roster[0] ?? {}, CASTER, caster)
    addMember(save, { maxHp: 50, hp: 50, ...ally })
    save.party.activeEffects = []
  })
const cast = (spell: string, ally?: number): Command => ({
  ...{ type: 'CastInCamp', character: 1, spell },
  ...(ally !== undefined && { ally }),
})
const told = (spell: string) => ({ type: 'SpellCast' as const, character: 1, spell })
const amounts = (...values: number[]) => queuedDice({ SpellAmount: values }).dice

describe('REQ-49, 93: キャンプで唱える', () => {
  test('DIOS は仲間の HP を回復し、そのレベルの MP だけが1減る', () => {
    const before = camp({ hp: 20 })
    const after = accepted(before, cast('dios', 2), amounts(8), {}, [
      told('dios'),
      { type: 'Healed', character: 2, amount: 8 },
    ])
    expect(after).toEqual({
      ...passed(before),
      roster: before.roster.map((c) =>
        c.id === 2 ? { ...c, hp: 28 } : { ...c, mp: { ...c.mp, Priest: [1, 2, 2, 2, 2, 2, 2] } },
      ),
    })
  })
  test('自分にもかけられる。上限は超えない', () => {
    const hurt = camp({}, { hp: 49, maxHp: 50 })
    const events = [told('dial'), { type: 'Healed' as const, character: 1, amount: 1 }]
    expect(find(accepted(hurt, cast('dial', 1), amounts(8, 8), {}, events), 1).hp).toBe(50)
  })
  test.each([
    ['dialko', { status: 'Asleep' }, { status: 'Ok' }],
    ['dialko', { status: 'Paralyzed' }, { status: 'Ok' }],
    ['latumofis', { poisoned: true }, { poisoned: false }],
    ['madi', { status: 'Petrified', poisoned: true }, { status: 'Ok', poisoned: false }],
  ] as const)('%s で %o が治る', (spell, sick, cured) => {
    const events = [told(spell), { type: 'Cured' as const, character: 2 }]
    expect(find(accepted(camp(sick), cast(spell, 2), undefined, {}, events), 2)).toMatchObject(cured)
  })
  test('治すものがなくても唱えられ、MP は減る', () => {
    const after = accepted(camp(), cast('latumofis', 2), undefined, {}, [
      told('latumofis'),
      { type: 'SpellFailed' },
    ])
    expect(find(after, 1).mp.Priest[3]).toBe(1)
  })
  test.each([...['lomilwa', 'latumapic', 'maporfic', 'calific', 'litofeit', 'masopic']])(
    '%s は冒険の間続き、重ねても1つのまま',
    (spell) => {
      const events = [told(spell), { type: 'SpellLasts' as const, spell }]
      const once = accepted(camp(), cast(spell), undefined, {}, events)
      const twice = accepted(resumed(once), cast(spell), undefined, {}, events)
      for (const { party } of [once, twice])
        expect(party.activeEffects).toEqual([{ spell, duration: 'WholeExpedition', remainingTurns: null }])
    },
  )
})

describe('REQ-94: 効果の期限', () => {
  const { shortTurns, longTurns } = rules.duration
  test.each([
    ['sopic', 'ShortTurns', shortTurns],
    ['milwa', 'LongTurns', longTurns],
    ['basopic', 'LongTurns', longTurns],
  ] as const)(
    '%s は %s の間続き、唱えた turn も数える。重ねると、残りが初めからになる',
    (spell, duration, turns) => {
      const events = [told(spell), { type: 'SpellLasts' as const, spell }]
      const fresh = [{ spell, duration, remainingTurns: turns - 1 }]
      const once = accepted(camp(), cast(spell), undefined, {}, events)
      expect(once.party.activeEffects).toEqual(fresh)
      const worn = {
        ...resumed(once),
        party: { ...once.party, activeEffects: [{ spell, duration, remainingTurns: 3 }] },
      }
      expect(accepted(worn, cast(spell), undefined, {}, events).party.activeEffects).toEqual(fresh)
    },
  )
})

// 5ターンは、人間が決めた目安（Issue #100）
test.each([
  [6, false],
  [5, true],
  [1, true],
  [null, false],
])('REQ-94: 残りが %s ターンの効果が、もうすぐ切れるかは %s', (remainingTurns, fading) => {
  expect(isFading({ remainingTurns }, rules)).toBe(fading)
})

describe('REQ-101: 唱えられなければ拒否し、MP を減らさない', () => {
  test.each([
    ['戦闘だけの呪文', camp(), cast('badios'), 'NotUsableHere'],
    ['移動中の呪文', camp(), cast('halito'), 'NotUsableHere'],
    ['覚えていない', camp({}, { knownSpells: ['dios'] }), cast('dial', 2), 'SpellUnknown'],
    [
      'MP がない',
      camp({}, { mp: { Mage: full(), Priest: [0, 2, 2, 2, 2, 2, 2] } }),
      cast('dios', 2),
      'NoPoints',
    ],
    ['沈黙している', camp({}, { silenced: true }), cast('dios', 2), 'Silenced'],
    ['唱える者が動けない', camp({}, { status: 'Paralyzed' }), cast('dios', 2), 'NotOk'],
    ['相手が死亡している', camp({ status: 'Dead', hp: 0 }), cast('madi', 2), 'AllyDead'],
    ['相手を選んでいない', camp(), cast('dios'), 'NotInParty'],
    ['相手がパーティにいない', camp(), cast('dios', 9), 'NotInParty'],
  ] as const)('%s', (_label, game, command, reason) => {
    expectRejected(game, command, reason)
  })
  test('唱える者がパーティにいない', () => {
    expectRejected(camp(), { type: 'CastInCamp', character: 9, spell: 'dios', ally: 1 }, 'NotInParty')
  })
  test('REQ-07: 処理の途中には使えない', () => {
    expectRejected(withPhase(camp(), { kind: 'MonsterPhase' }), cast('dios', 2), 'Busy')
  })
})

describe('REQ-49: 効果の解除', () => {
  const cancel = (spell: string): Command => ({ type: 'CancelEffect', spell })
  const lasting = (...spells: string[]) =>
    gameIn('Camp', (save) => {
      save.party.activeEffects = spells.map((spell) => ({
        ...{ spell, duration: 'WholeExpedition' as const, remainingTurns: null },
      }))
    })
  test('選んだ効果だけが消える。turn も MP も変わらない', () => {
    const before = lasting('lomilwa', 'maporfic')
    const after = accepted(before, cancel('maporfic'))
    expect(after).toEqual(lasting('lomilwa'))
    const [member] = before.roster
    if (!member) throw new Error('見本に人がいない')
    expect(currentArmorClass(after, member, tables)).toBe(currentArmorClass(before, member, tables) + 2)
  })
  test('有効でない効果は消せない', () => {
    expectRejected(lasting('lomilwa'), cancel('maporfic'), 'NothingToRemove')
  })
})

test.each(MODES.filter((mode) => mode !== 'Camp'))('%s では、どちらもできない', (mode) => {
  expectRejected(camp({}, {}, mode), cast('dios', 2), 'WrongMode')
  expectRejected(camp({}, {}, mode), { type: 'CancelEffect', spell: 'milwa' }, 'WrongMode')
})
