import { describe, expect, test } from 'vitest'
import type { CombatAction } from '../../src/domain/combat.ts'
import type { Tables } from '../../src/domain/tables.ts'
import type { Character } from '../../src/generated/save-data.ts'
import {
  askedFor,
  DEFEND,
  fighting,
  FOE,
  group,
  HERO,
  holding,
  party,
  perform,
  round,
  seen,
  withFoe,
} from './fights.ts'
import { tables } from './games.ts'
import { scenarioWithMonsters, walkIn } from './walks.ts'

// 敵が呪文を防ぐ確率（REQ-238）

const points = () => ({
  Mage: Array.from({ length: 7 }, () => 3),
  Priest: Array.from({ length: 7 }, () => 3),
})
const attributes = (iq: number, piety: number) => ({
  ...{ strength: 10, vitality: 10, agility: 10, luck: 10 },
  ...{ iq, piety },
})
const caster = (level: number, iq = 15, piety = 15): Partial<Character> => ({
  ...{ ...HERO, class: 'Bishop', level, knownSpells: tables.spellLearning.spells.map(({ id }) => id) },
  ...{ mp: points(), maxMp: points(), attributes: attributes(iq, piety) },
})
/** どの呪文も効く種類にする。呪文も唱えられるので、HAKANIDO も効く */
const foe = (level: number, spell = ''): Tables =>
  withFoe({
    ...{ kind: spell === 'mogato' ? 'Demon' : 'Animal', hp: { count: level, sides: 8, bonus: 0 } },
    ...{ sleepable: true, spellImmunity: 0, resists: [], invisible: false, priestSpells: 1 },
  })
const still = () => group(30, ['Paralyzed'])
/** 起きていないと眠らせられないので、KATINO の相手だけは起こしておく */
const target = (spell: string) => (spell === 'katino' ? group(30) : still())

/** 戦闘で唱えて、敵が防ぐ確率を % で得る */
function chanceOf(spell: string, member: Partial<Character>, foeLevel: number): number | undefined {
  const using = foe(foeLevel, spell)
  const game = fighting([member], { groups: [target(spell)], using })
  const action: CombatAction = { type: 'Cast', spell, target: { monsterParty: FOE, group: 0 } }
  const awake = spell === 'katino'
  const { asked } = perform(
    game,
    round(action),
    {
      ...{ MemberInitiative: [0], FoeWithstands: [true], ...seen() },
      ...(awake
        ? { FoeCasts: [false], MonsterTarget: [0], MonsterInitiative: [9], MonsterHits: [false] }
        : {}),
    },
    using,
  )
  return percentOf(asked)
}
const percentOf = (asked: Parameters<typeof askedFor>[0]) => {
  const chance = askedFor(asked, 'FoeWithstands')[0]
  return chance === undefined ? undefined : Math.round(chance * 100)
}

describe('REQ-238: レベルの差', () => {
  test.each([
    ['katino', 1, 3, 20],
    ['montino', 9, 11, 20],
    ['montino', 13, 20, 45],
    ['bolatu', 3, 3, 30],
    ['badi', 9, 5, 30],
    ['bakadi', 13, 15, 60],
    ['lakanito', 11, 10, 45],
    ['mogato', 9, 11, 40],
    ['lokara', 11, 11, 50],
    ['rokdo', 9, 9, 10],
    ['kantios', 9, 9, 10],
    ['hakanido', 9, 9, 10],
  ])('%s: 術者 %i、敵 %i なら %i%%', (spell, level, foeLevel, percent) => {
    expect(chanceOf(spell, caster(level), foeLevel)).toBe(percent)
  })
  test.each([
    ['montino', 0],
    ['bolatu', 5],
    ['badi', 5],
  ])('%s: 術者がずっと上でも、下限は %i%%。ずっと下なら 95%%', (spell, least) => {
    expect(chanceOf(spell, caster(20), 1)).toBe(least)
    expect(chanceOf(spell, caster(1), 25)).toBe(95)
  })
})

describe('REQ-238: 能力値', () => {
  test.each([
    ['rokdo', 18, 3, 14],
    ['rokdo', 10, 18, 30],
    ['montino', 3, 18, 14],
    ['montino', 18, 10, 30],
    ['bolatu', 18, 3, 34],
    ['mogato', 3, 18, 34],
    ['badi', 3, 18, 54],
    ['lokara', 18, 3, 54],
  ])(
    '%s: 知恵 %i、信仰心 %i なら %i%%。MAGE の呪文は知恵、PRIEST は信仰心だけを見る',
    (spell, iq, piety, percent) => {
      expect(chanceOf(spell, caster(1, iq, piety), 3)).toBe(percent)
    },
  )
  test('レベルと能力値の分を足した後で、上限と下限に収める', () => {
    expect(chanceOf('montino', caster(20, 15, 3), 1)).toBe(0)
    expect(chanceOf('badi', caster(1, 15, 18), 25)).toBe(95)
  })
  test('戦闘でも移動画面でも、品で起こした呪文には、能力値を使わない', () => {
    const user = { ...caster(1, 3, 3), ...holding('katino-scroll') }
    const using = foe(3)
    const fight = perform(
      fighting([user], { groups: [group(30)], using }),
      round({ type: 'Use', item: 1700, target: { monsterParty: FOE, group: 0 } }),
      {
        ...{ MemberInitiative: [0], ItemBreaks: [true], FoeWithstands: [true], ...seen() },
        ...{ FoeCasts: [false], MonsterTarget: [0], MonsterInitiative: [9], MonsterHits: [false] },
      },
      using,
    )
    expect(percentOf(fight.asked)).toBe(20)
    const field = perform(
      walking(user),
      { type: 'UseItemInField', character: 1, item: 1700, direction: 'Right' },
      { ItemBreaks: [true], FoeWithstands: [true] },
      using,
    )
    expect(percentOf(field.asked)).toBe(20)
  })
  test('移動画面で唱えても、戦闘と同じ確率になる', () => {
    const { asked } = perform(
      walking(caster(1, 3, 18)),
      { type: 'CastInField', character: 1, spell: 'montino', direction: 'Right' },
      { FoeWithstands: [true] },
      foe(3),
    )
    expect(percentOf(asked)).toBe(14)
  })
})

test('REQ-238: 召喚したモンスターの呪文は、そのモンスターのレベルで決まり、能力値は使わない', () => {
  const base = foe(7)
  const using: Tables = {
    ...base,
    monsters: {
      ...base.monsters,
      monsters: base.monsters.monsters.map((row) =>
        row.id === 'm2' ? { ...row, mageSpells: 1, hp: { count: 5, sides: 8, bonus: 0 } } : row,
      ),
    },
  }
  const game = fighting([caster(20, 3, 3)], {
    ...{ groups: [group(30)], using, state: { summoned: [group(20, ['Ok'], 'm2')] } },
  })
  const { asked } = perform(
    game,
    round(DEFEND),
    {
      ...{ MonsterInitiative: [9, 2], FoeCasts: [false, true], FoeSpellFavored: [true], FoeTires: [false] },
      ...{ SummonedAims: [0], FoeWithstands: [true], ...seen() },
      ...{ MonsterTargetsSummoned: [false], MonsterTarget: [0], MonsterHits: [false] },
    },
    using,
  )
  expect(percentOf(asked)).toBe(20)
})

/** 右 4 マスに、起きている組がいる */
function walking(member: Partial<Character>) {
  return walkIn(
    ['----------', '|<>......|', '|@.......|', '|........|', '----------'],
    ({ first, floor, at }) => {
      Object.assign(first, member)
      const { x, y } = at('@')
      floor.monsters = [{ ...party(x + 4, y, FOE, [group(30)]), mode: 'IdleWandering' }]
    },
    { scenario: scenarioWithMonsters() },
  ).game
}
