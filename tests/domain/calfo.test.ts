import { describe, expect, test } from 'vitest'
import type { Direction } from '../../src/domain/cells.ts'
import type { Command, GameEvent } from '../../src/domain/turn.ts'
import type { Character, Chest } from '../../src/generated/save-data.ts'
import { gameIn, noDice, rules } from './games.ts'
import { accepted, expectRejected, find } from './operate.ts'
import { floorOf, monster, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// REQ-64, 71, 93, 215: 離れた宝箱の罠を CALFO で見破る。抽選はない（noDice）

const cast = (direction: Direction = 'Right'): Command => ({
  ...{ type: 'CastInField', character: 1, spell: 'calfo', direction },
})
const points = () => ({ Mage: [0, 0, 0, 0, 0, 0, 0], Priest: [0, 2, 0, 0, 0, 0, 0] })
const CASTER: Partial<Character> = {
  ...{ class: 'Priest', level: 1, status: 'Ok', silenced: false, poisoned: false },
  ...{ knownSpells: ['calfo'], mp: points(), maxMp: points() },
}
const chest = (x: number, trapType: string | null = 'gas-bomb', change: Partial<Chest> = {}): Chest => ({
  ...{ x, y: 1, trap: trapType === null ? null : { trapType, state: 'Hidden' }, opened: false },
  ...{ gold: 5, items: [], ...change },
})
const ROW = ['--------------------', '|@................>|', '|<.................|', '--------------------']
const game = (chests: Chest[], edit?: (parts: Parts) => void, rows = ROW) =>
  walkIn(
    rows,
    (parts) => {
      Object.assign(parts.first, CASTER)
      parts.floor.chests = chests
      parts.save.consecutiveRests = 2
      edit?.(parts)
    },
    { scenario: scenarioWithMonsters() },
  ).game
const told: GameEvent = { type: 'SpellCast', character: 1, spell: 'calfo' }
const found = (trapType: string | null): GameEvent[] => [
  told,
  { type: 'ChestInspected', character: 1, trapType },
]
const MISSED: GameEvent[] = [told, { type: 'SpellMissed' }]
const trapStates = (after: ReturnType<typeof game>) =>
  floorOf(after).chests.map(({ trap, foundSafe }) => trap?.state ?? foundSafe ?? null)

describe('REQ-215: 必ず見破る', () => {
  test('罠の種類が分かり、LV2 の MP が1減り、turn が1進む。開きも作動もしない', () => {
    const before = game([chest(4)])
    const after = accepted(before, cast(), noDice, {}, found('gas-bomb'))
    expect(trapStates(after)).toEqual(['Discovered'])
    expect(floorOf(after).chests[0]).toMatchObject({ opened: false, gold: 5 })
    expect(find(after, 1).mp).toEqual({ ...points(), Priest: [0, 1, 0, 0, 0, 0, 0] })
    expect(after).toMatchObject({ turn: before.turn + 1, consecutiveRests: 0 })
  })
  test('罠のないことも分かる', () => {
    expect(trapStates(accepted(game([chest(4, null)]), cast(), noDice, {}, found(null)))).toEqual([true])
  })
  test('足元の宝箱には、どの方向を選んでも効く', () => {
    const under = game([chest(1), chest(4)])
    expect(trapStates(accepted(under, cast('Up'), noDice, {}, found('gas-bomb')))).toEqual([
      ...['Discovered', 'Hidden'],
    ])
  })
  test('見破った宝箱と、開けた宝箱は飛ばす', () => {
    const chests = [
      chest(1, null, { foundSafe: true }),
      chest(3, 'stunner', { trap: { trapType: 'stunner', state: 'Discovered' } }),
      chest(4, null, { opened: true, gold: 0 }),
      chest(5),
    ]
    expect(trapStates(accepted(game(chests), cast(), noDice, {}, found('gas-bomb')))[3]).toBe('Discovered')
  })
})

describe('REQ-71: 届き方', () => {
  const reach = rules.range.spellBase
  test.each([
    [reach, true],
    [reach + 1, false],
  ])('レベル1で %i マス先に届くかは %s。届かなくても MP は減る', (gap, reaches) => {
    const after = accepted(game([chest(1 + gap)]), cast(), noDice, {}, reaches ? found('gas-bomb') : MISSED)
    expect(trapStates(after)).toEqual([reaches ? 'Discovered' : 'Hidden'])
    expect(find(after, 1).mp.Priest[1]).toBe(1)
  })
  test('暗闇で見えていない宝箱にも効く', () => {
    const dark = game([chest(4)], ({ floor }) => {
      floor.lighting = floor.lighting.map((row) => row.replaceAll('L', 'Z'))
      floor.explored = floor.explored.map((row) => row.replaceAll(/./g, '0'))
    })
    expect(trapStates(accepted(dark, cast(), noDice, {}, found('gas-bomb')))).toEqual(['Discovered'])
  })
  test('ドアに遮られる', () => {
    const rows = ['---------', '|@..+..>|', '|<..|...|', '---------']
    expect(trapStates(accepted(game([chest(5)], undefined, rows), cast(), noDice, {}, MISSED))).toEqual([
      'Hidden',
    ])
  })
  test('REQ-130: モンスターには遮られず、起こしもしない。MASOPIC も消えない', () => {
    const before = game([chest(4)], ({ floor, save }) => {
      floor.monsters = [monster(100, 3, 1)]
      save.party.activeEffects = [{ spell: 'masopic', duration: 'WholeExpedition', remainingTurns: null }]
    })
    const after = accepted(before, cast(), noDice, {}, found('gas-bomb'))
    expect(floorOf(after).monsters).toEqual(floorOf(before).monsters)
    expect(after.party.activeEffects).toEqual(before.party.activeEffects)
  })
})

test('REQ-101: キャンプの呪文としては唱えられない', () => {
  const camp = gameIn('Camp', (save) => {
    Object.assign(save.roster[0] ?? {}, CASTER)
  })
  expectRejected(camp, { type: 'CastInCamp', character: 1, spell: 'calfo' }, 'NotUsableHere')
})
