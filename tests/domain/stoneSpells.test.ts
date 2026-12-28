import { describe, expect, test } from 'vitest'
import type { CombatAction } from '../../src/domain/combat.ts'
import { DEFAULT_SETTINGS, fromSaveData, toSaveData } from '../../src/domain/save.ts'
import { currentArmorClass } from '../../src/domain/memberEffects.ts'
import type { Tables } from '../../src/domain/tables.ts'
import { advance } from '../../src/domain/turn.ts'
import type { Character, SaveData } from '../../src/generated/save-data.ts'
import validate from '../../src/generated/validate-save-data.js'
import {
  askedFor,
  FIGHT,
  fighting,
  FOE,
  foesOf,
  group,
  HERO,
  miss,
  party,
  perform,
  round,
  withFoe,
  type Answers,
  type Group,
} from './fights.ts'
import { data, freeze, queuedDice, tables } from './games.ts'
import { find } from './operate.ts'
import { floorOf, scenarioWithMonsters, walkIn } from './walks.ts'

// REQ-64, 83, 93, 208: 敵を石にする・倒す呪文（BOLATU、ROKDO、LOKARA、MOGATO、BAKADI）と、PONTI

const points = () => ({
  Mage: Array.from({ length: 7 }, () => 3),
  Priest: Array.from({ length: 7 }, () => 3),
})
const CASTER: Partial<Character> = {
  ...{ class: 'Bishop', knownSpells: tables.spellLearning.spells.map(({ id }) => id) },
  ...{ mp: points(), maxMp: points() },
  attributes: { strength: 10, iq: 15, piety: 15, vitality: 10, agility: 10, luck: 10 },
}
type Kind = Tables['monsters']['monsters'][number]['kind']
const ofLevel = (count: number, kind: Kind = 'Animal') =>
  withFoe({ kind, hp: { count, sides: 8, bonus: 0 }, xp: 90 })
const withKind = (base: Tables, id: string, kind: Kind): Tables => ({
  ...base,
  monsters: {
    ...base.monsters,
    monsters: base.monsters.monsters.map((row) => (row.id === id ? { ...row, kind } : row)),
  },
})
const castAt = (spell: string): CombatAction => ({
  ...{ type: 'Cast', spell, target: { monsterParty: FOE, group: 0 } },
})
/** 敵は行動せず、動ける者もいない */
const still = (hp: number, count: number, monsterId = 'm1'): Group =>
  group(
    hp,
    Array.from({ length: count }, () => 'Asleep' as const),
    monsterId,
  )
const START: Answers = { MemberInitiative: [0] }
const SEEN: Answers = { Identifies: [false] }

/** 1ラウンド唱える。withstood は、敵が防ぐかの答え */
function castOnce(
  action: CombatAction,
  groups: Group[],
  using: Tables,
  {
    withstood = [],
    ends = false,
    boss = false,
  }: { withstood?: boolean[]; ends?: boolean; boss?: boolean } = {},
) {
  const game = fighting([CASTER], { groups, using, boss })
  const answers = { ...START, FoeWithstands: withstood, ...(ends ? {} : SEEN) }
  return perform(game, round(action), answers, using)
}

describe('倒す呪文', () => {
  test.each([
    ['bolatu', 0.4],
    ['lokara', 0.6],
    ['bakadi', 0.6],
  ])('%s は、レベル3の敵に %f の確率で防がれる', (spell, chance) => {
    const { asked } = castOnce(castAt(spell), [still(9, 1)], ofLevel(3), { withstood: [true] })
    expect(askedFor(asked, 'FoeWithstands')[0]).toBeCloseTo(chance)
  })
  test('MOGATO は、悪魔だけに効き、ほかの種類には効かない', () => {
    const demon = castOnce(castAt('mogato'), [still(9, 1)], ofLevel(11, 'Demon'), { withstood: [true] })
    expect(askedFor(demon.asked, 'FoeWithstands')[0]).toBeCloseTo(0.8)
    const beast = castOnce(castAt('mogato'), [still(9, 1)], ofLevel(1))
    expect(beast.asked.some(([kind]) => kind === 'FoeWithstands')).toBe(false)
    expect(foesOf(beast.game)?.[0]?.members).toHaveLength(1)
  })
  test('BOLATU と MOGATO は1体だけを倒す', () => {
    for (const [spell, kind] of [
      ['bolatu', 'Animal'],
      ['mogato', 'Demon'],
    ] as const) {
      const { game } = castOnce(castAt(spell), [still(9, 3)], ofLevel(1, kind), { withstood: [false] })
      expect(foesOf(game)?.[0]?.members, spell).toHaveLength(2)
    }
  })
  test('BAKADI は1グループ、LOKARA は全ての敵を倒す。倒した分の経験値になる', () => {
    const groups = () => [still(9, 2), still(9, 1, 'm2')]
    const one = castOnce(castAt('bakadi'), groups(), ofLevel(1), { withstood: [false, false] })
    expect(foesOf(one.game)?.map(({ monsterId }) => monsterId)).toEqual(['m2'])
    expect(one.game.combat?.xp).toBe(180)
    const all = castOnce({ type: 'Cast', spell: 'lokara' }, groups(), ofLevel(1), {
      withstood: [true, false, false],
    })
    expect(foesOf(all.game)?.map(({ members }) => members.length)).toEqual([1])
  })
  test.each<[string, Kind[]]>([
    ['lokara', ['Undead', 'Dragon', 'Demon']],
    ['bakadi', ['Undead']],
  ])('%s は、%s には効かない', (spell, kinds) => {
    for (const kind of kinds) {
      const { asked, game } = castOnce(castAt(spell), [still(9, 1)], ofLevel(1, kind))
      expect(asked.some(([asks]) => asks === 'FoeWithstands')).toBe(false)
      expect(foesOf(game)?.[0]?.members).toHaveLength(1)
    }
  })
  test.each<[string, boolean]>([
    ['bolatu', false],
    ['lokara', false],
    ['mogato', false],
    ['bakadi', false],
    ['rokdo', true],
  ])('%s がボス自身に効くかは %s', (spell, works) => {
    const base = ofLevel(1)
    const using = withKind(base, 'm2', spell === 'mogato' ? 'Demon' : 'Animal')
    const withstood = works ? [true] : []
    const { asked } = castOnce(castAt(spell), [still(9, 1, 'm2')], using, { boss: true, withstood })
    expect(asked.some(([kind]) => kind === 'FoeWithstands')).toBe(works)
  })
})

describe('REQ-208: ROKDO', () => {
  const stunned = { hp: 9, status: 'Paralyzed', silenced: false, stunned: true }
  const plain = { hp: 9, status: 'Paralyzed', silenced: false }
  test('REQ-238 の確率で防がなければ、解けにくい麻痺になる。経験値にはならない', () => {
    const { asked, events, game } = castOnce(castAt('rokdo'), [still(9, 2)], ofLevel(3), {
      withstood: [true, false],
    })
    expect(askedFor(asked, 'FoeWithstands')[0]).toBeCloseTo(0.2)
    expect(foesOf(game)?.[0]?.members).toEqual([{ hp: 9, status: 'Asleep', silenced: false }, stunned])
    expect(game.combat?.xp).toBe(0)
    expect(events).toContainEqual({
      ...{ type: 'FoesAfflicted', status: 'Stunned', count: 1 },
      foe: { monsterId: 'm1', identified: true },
    })
  })
  test('普通の麻痺にかかっている敵も、解けにくくなる。MANIFO を重ねても、元には戻らない', () => {
    const frozen = [{ ...group(9), members: [plain] }] as Group[]
    const { game } = castOnce(castAt('rokdo'), frozen, ofLevel(1), { withstood: [false] })
    expect(foesOf(game)?.[0]?.members).toEqual([stunned])
    const again = castOnce(castAt('manifo'), [{ ...group(9), members: [stunned] }] as Group[], ofLevel(1))
    expect(foesOf(again.game)?.[0]?.members).toEqual([stunned])
  })
  test.each([
    [3, 0.0525],
    [8, 0.125],
  ])('レベル%i なら、毎ターン %f の確率でだけ解ける。解けたら、印も消える', (level, chance) => {
    const using = ofLevel(level)
    const { game } = walkIn(
      ['-------', '|<>...|', '|@....|', '-------'],
      ({ first, floor }) => {
        Object.assign(first, HERO)
        floor.monsters = [party(4, 1, FOE, [{ ...group(9), members: [stunned] }] as Group[])]
      },
      { scenario: scenarioWithMonsters() },
    )
    const saved = JSON.parse(
      JSON.stringify(toSaveData(freeze({ ...game, mode: 'Camp' }), DEFAULT_SETTINGS)),
    ) as SaveData
    expect(validate(saved)).toBe(true)
    expect(floorOf(fromSaveData(saved)).monsters).toEqual(floorOf(game).monsters)
    const waited = perform(game, { type: 'Rest' }, {}, using).game
    const { dice, asked } = queuedDice({ ParalysisEnds: [true] })
    const after = advance(freeze(waited), { ...data, tables: using, dice }).game
    expect(askedFor(asked, 'ParalysisEnds')[0]).toBeCloseTo(chance)
    expect(floorOf(after).monsters[0]?.groups[0]?.members).toEqual([{ hp: 9, status: 'Ok', silenced: false }])
  })
})

describe('PONTI', () => {
  const ponti: CombatAction = { type: 'Cast', spell: 'ponti', ally: 1 }
  const FOUND = ofLevel(1)
  test('AC が 1 良くなり、打撃の回数が1回増える。重ねると、さらに増える', () => {
    const start = fighting([CASTER, {}], { groups: [still(99, 1)], using: FOUND })
    const actions = [
      { character: 1, action: { ...ponti, ally: 2 } as CombatAction },
      { character: 2, action: { type: 'Defend' } as CombatAction },
    ]
    const twice = [0, 1].reduce((game) => {
      const after = perform(
        game,
        { type: 'ResolveRound', actions },
        { ...START, Identifies: [false, false] },
        FOUND,
      )
      return { ...after.game, phase: { kind: 'Input' as const } }
    }, start)
    expect(twice.combat?.hasted).toEqual([2, 2])
    const second = find(twice, 2)
    expect(currentArmorClass(twice, second, FOUND) - currentArmorClass(start, second, FOUND)).toBe(-2)
    expect(find(twice, 1).mp.Mage[1]).toBe(1)
  })
  test('唱えた次のラウンドから、バックスタブの回数も増える', () => {
    const thief: Partial<Character> = { ...CASTER, class: 'Thief' }
    const start = fighting([thief], {
      ...{ groups: [still(99, 1)], using: FOUND, state: { hiddenCharacters: [1] } },
    })
    const cast = perform(start, round(ponti), { ...START, ...SEEN }, FOUND).game
    const stab: CombatAction = { type: 'Backstab', target: { monsterParty: FOE, group: 0 } }
    const answers = { ...START, ...SEEN, MemberHits: [false, false] }
    const after = perform({ ...cast, phase: { kind: 'Input' } }, round(stab), answers, FOUND)
    expect(askedFor(after.asked, 'MemberHits')).toHaveLength(2)
  })
  test('打撃が上限に達していれば、AC だけが良くなり、増えたとは知らせない', () => {
    const hasted = Array.from({ length: 9 }, () => 1)
    const game = fighting([CASTER], { groups: [still(99, 1)], using: FOUND, state: { hasted } })
    const { events, game: after } = perform(game, round(ponti), { ...START, ...SEEN }, FOUND)
    expect(events.map(({ type }) => type)).toContain('MembersAcChanged')
    expect(events.map(({ type }) => type)).not.toContain('Hastened')
    expect(after.combat?.hasted).toEqual(hasted)
  })
  test.each([
    [[], 1],
    [[1], 2],
    [[1, 1], 3],
    [[2], 1],
    [Array.from({ length: 12 }, () => 1), 10],
  ])('効いている者 %j なら、1人目の打撃は %i 回', (hasted, times) => {
    const game = fighting([{}], { groups: [group(99)], using: FOUND, state: { hasted } })
    const answers = { ...START, ...miss, ...SEEN, MemberHits: Array.from({ length: times }, () => false) }
    expect(askedFor(perform(game, round(FIGHT), answers, FOUND).asked, 'MemberHits')).toHaveLength(times)
  })
})
