import { describe, expect, test } from 'vitest'
import type { CombatAction } from '../../src/domain/combat.ts'
import type { Tables } from '../../src/domain/tables.ts'
import type { Character } from '../../src/generated/save-data.ts'
import {
  askedFor,
  fighting,
  FOE,
  foesOf,
  group,
  party,
  perform,
  round,
  withFoe,
  type Answers,
  type Group,
  type Row,
  type Status,
} from './fights.ts'
import { floorOf, scenarioWithMonsters, walkIn } from './walks.ts'

// REQ-230: 無作為の光線の呪文（VASKYRE、MAWXIWTZ）

const points = () => ({
  Mage: Array.from({ length: 7 }, () => 3),
  Priest: Array.from({ length: 7 }, () => 3),
})
const CASTER: Partial<Character> = {
  ...{ class: 'Mage', knownSpells: ['vaskyre', 'mawxiwtz'] },
  ...{ mp: points(), maxMp: points() },
  attributes: { strength: 10, iq: 15, piety: 15, vitality: 10, agility: 10, luck: 10 },
}
/** 一覧の中の番号 */
const RAY = { fire: 0, cold: 1, silence: 2, paralysis: 3, stone: 4, death: 5 }
const VASKYRE: CombatAction = {
  ...{ type: 'Cast', spell: 'vaskyre', target: { monsterParty: FOE, group: 0 } },
}
const MAWXIWTZ: CombatAction = { type: 'Cast', spell: 'mawxiwtz' }
const ones = (count: number) => Array.from({ length: count }, () => 1)

const realOf = (count: number, change: Partial<Row> = {}) =>
  withFoe({
    ...{ kind: 'Animal', hp: { count, sides: 8, bonus: 0 }, xp: 90, spellImmunity: 0, resists: [] },
    ...change,
  })
/** 光線1本ごとの働きを確かめやすいように、本数を VASKYRE は1本、MAWXIWTZ は2本に減らした表 */
const ofLevel = (count: number, change: Partial<Row> = {}): Tables => {
  const base = realOf(count, change)
  const rays = new Map([
    ['vaskyre', 1],
    ['mawxiwtz', 2],
  ])
  const spells = base.spells.spells.map((row) =>
    row.effect.type === 'Rays'
      ? { ...row, effect: { ...row.effect, count: rays.get(row.id) ?? row.effect.count } }
      : row,
  )
  return { ...base, spells: { ...base.spells, spells } }
}
/** 行動しない敵 */
const still = (hp: number, count: number, monsterId = 'm1', status: Status = 'Asleep'): Group =>
  group(
    hp,
    Array.from({ length: count }, () => status),
    monsterId,
  )

function castOnce(
  action: CombatAction,
  groups: Group[],
  answers: Answers,
  { using = ofLevel(1), boss = false, ends = false }: { using?: Tables; boss?: boolean; ends?: boolean } = {},
) {
  const game = fighting([CASTER], { groups, using, boss })
  const seen = ends ? {} : { Identifies: [false] }
  return perform(game, round(action), { MemberInitiative: [0], ...seen, ...answers }, using)
}
const membersOf = (game: Parameters<typeof foesOf>[0], index = 0) => foesOf(game)?.[index]?.members
const foe = { monsterId: 'm1', identified: true }

describe('REQ-230: 光線の数', () => {
  test('VASKYRE は、1体に違う光線を2本', () => {
    const answers = { RayDrawn: [RAY.fire, 0], SpellAmount: ones(16) }
    const { asked, game } = castOnce(VASKYRE, [still(90, 1)], answers, { using: realOf(1) })
    expect(askedFor(asked, 'RayDrawn')).toEqual([6, 5])
    expect(membersOf(game)?.[0]?.hp).toBe(74)
  })
  test('MAWXIWTZ は、1体に違う光線を4本', () => {
    const answers = { RayDrawn: [0, 0, 0, 0], SpellAmount: ones(24) }
    const { asked, game } = castOnce(MAWXIWTZ, [still(90, 1)], answers, { using: realOf(1) })
    expect(askedFor(asked, 'RayDrawn')).toEqual([6, 5, 4, 3])
    expect(membersOf(game)).toEqual([{ hp: 66, status: 'Paralyzed', silenced: true }])
  })
})

describe('REQ-230: 光線1本ごとの働き（VASKYRE）', () => {
  test('1体ごとに、6種類から1つを選ぶ。狙ったグループだけに当たる', () => {
    const { asked, game } = castOnce(VASKYRE, [still(90, 2), still(90, 1, 'm2')], {
      RayDrawn: [RAY.fire, RAY.silence],
      SpellAmount: ones(8),
      FoeWithstands: [false],
    })
    expect(askedFor(asked, 'RayDrawn')).toEqual([6, 6])
    expect(membersOf(game)).toEqual([
      { hp: 82, status: 'Asleep', silenced: false },
      { hp: 90, status: 'Asleep', silenced: true },
    ])
    expect(membersOf(game, 1)).toEqual([{ hp: 90, status: 'Asleep', silenced: false }])
  })
  test.each([
    ['炎', RAY.fire, 'Fire'],
    ['冷気', RAY.cold, 'Cold'],
  ] as const)('%s は 8d8 で、強い敵には半分になる', (_name, ray, element) => {
    const answers = { RayDrawn: [ray], SpellAmount: [8, 8, 8, 8, 8, 8, 8, 8] }
    expect(membersOf(castOnce(VASKYRE, [still(90, 1)], answers).game)?.[0]?.hp).toBe(26)
    const using = ofLevel(1, { resists: [element] })
    expect(membersOf(castOnce(VASKYRE, [still(90, 1)], answers, { using }).game)?.[0]?.hp).toBe(58)
  })
  test('ダメージの光線は、呪文無効化で防がれることがある', () => {
    const answers = { RayDrawn: [RAY.cold], FoeUnaffected: [true] }
    const { game, asked } = castOnce(VASKYRE, [still(90, 1)], answers, {
      using: ofLevel(1, { spellImmunity: 40 }),
    })
    expect(askedFor(asked, 'FoeUnaffected')).toEqual([0.4])
    expect(membersOf(game)?.[0]?.hp).toBe(90)
  })
  test.each([
    ['silence', 0.4],
    ['paralysis', 0.4],
    ['stone', 0.8],
    ['death', 0.8],
  ] as const)('REQ-238: %s は、レベルが6つ上の敵に %d の確率で防がれ、防げば何も起きない', (ray, chance) => {
    const { asked, game, events } = castOnce(
      VASKYRE,
      [still(90, 1)],
      { RayDrawn: [RAY[ray]], FoeWithstands: [true] },
      { using: ofLevel(7) },
    )
    expect(askedFor(asked, 'FoeWithstands')[0]).toBeCloseTo(chance)
    expect(membersOf(game)).toEqual([{ hp: 90, status: 'Asleep', silenced: false }])
    expect(events).toContainEqual({ type: 'FoesHurt', foe, damages: [{ amount: 0, killed: false }] })
  })
  test('REQ-238: 光線にも、術者の知恵が効く', () => {
    const using = ofLevel(7)
    const attributes = { strength: 10, iq: 18, piety: 3, vitality: 10, agility: 10, luck: 10 }
    const game = fighting([{ ...CASTER, attributes }], { groups: [still(90, 1)], using })
    const answers = {
      MemberInitiative: [0],
      Identifies: [false],
      RayDrawn: [RAY.death],
      FoeWithstands: [true],
    }
    const { asked } = perform(game, round(VASKYRE), answers, using)
    expect(askedFor(asked, 'FoeWithstands')[0]).toBeCloseTo(0.74)
  })
  test('麻痺は、普通の麻痺になる', () => {
    const answers = { RayDrawn: [RAY.paralysis], FoeWithstands: [false] }
    const { game } = castOnce(VASKYRE, [still(90, 1)], answers)
    expect(membersOf(game)).toEqual([{ hp: 90, status: 'Paralyzed', silenced: false }])
  })
  test.each([
    ['沈黙', RAY.silence, { silenced: true }],
    ['麻痺', RAY.paralysis, { status: 'Paralyzed' }],
  ] as const)('すでに%sしている者に同じ光線が当たると、選び直さず、無駄になる', (_name, ray, state) => {
    const member = { hp: 90, status: 'Asleep' as const, silenced: false, ...state }
    const { asked, game, events } = castOnce(VASKYRE, [{ ...group(90), members: [member] }], {
      RayDrawn: [ray],
      ...('silenced' in state ? { VoiceReturnsToFoe: [false] } : {}),
    })
    expect(askedFor(asked, 'RayDrawn')).toEqual([6])
    expect(askedFor(asked, 'FoeWithstands')).toEqual([])
    expect(membersOf(game)?.[0]).toMatchObject(state)
    expect(events).toContainEqual({ type: 'FoesHurt', foe, damages: [{ amount: 0, killed: false }] })
  })
  test('石化と即死は倒し、経験値になる', () => {
    const answers = { RayDrawn: [RAY.stone, RAY.death, RAY.fire], FoeWithstands: [false, false] }
    const { game, events } = castOnce(VASKYRE, [still(90, 3)], { ...answers, SpellAmount: ones(8) })
    expect(membersOf(game)).toHaveLength(1)
    expect(game.combat?.xp).toBe(180)
    expect(events).toContainEqual({ type: 'FoesAfflicted', foe, status: 'Dead', count: 2 })
  })
  test('即死はアンデッドに効かず、石化は効く', () => {
    const using = ofLevel(1, { kind: 'Undead' })
    const spared = castOnce(VASKYRE, [still(90, 1)], { RayDrawn: [RAY.death] }, { using })
    expect(askedFor(spared.asked, 'FoeWithstands')).toEqual([])
    expect(membersOf(spared.game)).toHaveLength(1)
    const stoned = { RayDrawn: [RAY.stone, RAY.stone], FoeWithstands: [false, true] }
    expect(membersOf(castOnce(VASKYRE, [still(90, 2)], stoned, { using }).game)).toHaveLength(1)
  })
  test.each([
    ['stone', false],
    ['death', false],
    ['paralysis', true],
    ['silence', true],
  ] as const)('%s がボス自身に効くかは %s', (ray, works) => {
    const answers = { RayDrawn: [RAY[ray]], ...(works ? { FoeWithstands: [true] } : {}) }
    const { asked, game } = castOnce(VASKYRE, [still(90, 1, 'm2')], answers, { boss: true })
    expect(askedFor(asked, 'FoeWithstands')).toHaveLength(works ? 1 : 0)
    expect(membersOf(game)?.[0]?.hp).toBe(90)
  })
  test('ダメージと状態を、グループごとに分けて知らせる。ダメージは、受けた者の分だけ', () => {
    const { events } = castOnce(VASKYRE, [still(5, 4)], {
      RayDrawn: [RAY.fire, RAY.silence, RAY.silence, RAY.paralysis],
      SpellAmount: ones(8),
      FoeWithstands: [false, false, true],
    })
    expect(events.filter(({ type }) => type === 'FoesHurt' || type === 'FoesAfflicted')).toEqual([
      { type: 'FoesHurt', foe, damages: [{ amount: 5, killed: true }] },
      { type: 'FoesAfflicted', foe, status: 'Silenced', count: 2 },
    ])
  })
})

describe('REQ-230: 光線を続けて浴びせる（MAWXIWTZ）', () => {
  test('全ての敵の1体ごとに、違う光線を2本選ぶ。ダメージは 12d8', () => {
    const { asked, game } = castOnce(MAWXIWTZ, [still(90, 1), still(90, 1, 'm2')], {
      // 2本目の番号は、1本目を除いた残りの中で数える
      RayDrawn: [RAY.fire, 0, RAY.silence, 2],
      SpellAmount: ones(24),
    })
    expect(askedFor(asked, 'RayDrawn')).toEqual([6, 5, 6, 5])
    expect(membersOf(game)).toEqual([{ hp: 66, status: 'Asleep', silenced: false }])
    expect(membersOf(game, 1)).toEqual([{ hp: 90, status: 'Paralyzed', silenced: true }])
  })
  test('REQ-238: 沈黙と麻痺は、敵のレベルが高くても必ず効く。石化と即死は、即死の式で防がれる', () => {
    const using = ofLevel(25)
    const sure = castOnce(MAWXIWTZ, [still(90, 1)], { RayDrawn: [RAY.silence, 2] }, { using })
    expect(askedFor(sure.asked, 'FoeWithstands')).toEqual([])
    expect(membersOf(sure.game)).toEqual([{ hp: 90, status: 'Paralyzed', silenced: true }])
    const answers = { RayDrawn: [RAY.stone, RAY.death - 1], FoeWithstands: [true, true] }
    const { asked } = castOnce(MAWXIWTZ, [still(90, 1)], answers, { using })
    expect(askedFor(asked, 'FoeWithstands')).toEqual([0.95, 0.95])
  })
  test('敵の壁は、グループの数によらず、1回だけ判定する', () => {
    const using = ofLevel(1)
    const game = fighting([CASTER], { groups: [still(90, 1), still(90, 1, 'm2')], using })
    if (!game.combat) throw new Error('戦闘中でない')
    const walled = {
      ...game,
      combat: { ...game.combat, barriers: { ...game.combat.barriers, foeScreen: 20 } },
    }
    const answers = { MemberInitiative: [0], Identifies: [false], BarrierHolds: [true] }
    const { asked, game: after } = perform(walled, round(MAWXIWTZ), answers, using)
    expect(askedFor(asked, 'BarrierHolds')).toHaveLength(1)
    expect(askedFor(asked, 'RayDrawn')).toEqual([])
    expect(after.combat?.barriers.foeScreen).toBe(13)
  })
  test('1本目で倒れた者には、2本目を起こさない', () => {
    const { asked, events } = castOnce(MAWXIWTZ, [still(12, 1), still(90, 1, 'm2')], {
      RayDrawn: [RAY.fire, RAY.silence, 2],
      SpellAmount: ones(12),
    })
    expect(askedFor(asked, 'RayDrawn')).toEqual([6, 6, 5])
    expect(events).toContainEqual({ type: 'FoesHurt', foe, damages: [{ amount: 12, killed: true }] })
  })
  test('傷を負ってから石化した者は、ダメージで倒したと知らせる。経験値は1体分', () => {
    const { events, game } = castOnce(MAWXIWTZ, [still(90, 1), still(90, 1, 'm2')], {
      RayDrawn: [RAY.fire, RAY.stone - 1, RAY.silence, 2],
      SpellAmount: ones(12),
      FoeWithstands: [false],
    })
    expect(events).toContainEqual({ type: 'FoesHurt', foe, damages: [{ amount: 12, killed: true }] })
    // 「1体を倒した」を重ねて知らせない
    expect(events.filter((event) => event.type === 'FoesAfflicted' && event.status === 'Dead')).toEqual([])
    // 状態だけが起きたグループも、その始まりを知らせる
    expect(events).toContainEqual({ type: 'FoesHurt', foe: { ...foe, monsterId: 'm2' }, damages: [] })
    expect(game.combat?.xp).toBe(90)
  })
  test('黙らせてから倒した者は、倒したことだけを知らせる', () => {
    const { events } = castOnce(MAWXIWTZ, [still(90, 1), still(90, 1, 'm2')], {
      RayDrawn: [RAY.silence, RAY.stone - 1, RAY.fire, 0],
      SpellAmount: ones(24),
      FoeWithstands: [false],
    })
    expect(events.filter((event) => event.type === 'FoesAfflicted')).toEqual([
      { type: 'FoesAfflicted', foe, status: 'Dead', count: 1 },
    ])
  })
})

test('黙らせてから炎で倒した者は、ダメージだけを知らせる', () => {
  const { events } = castOnce(MAWXIWTZ, [still(12, 1), still(90, 1, 'm2')], {
    RayDrawn: [RAY.silence, 0, RAY.fire, 0],
    SpellAmount: ones(36),
  })
  const told = events.filter(({ type }) => type === 'FoesHurt' || type === 'FoesAfflicted')
  expect(told[0]).toEqual({ type: 'FoesHurt', foe, damages: [{ amount: 12, killed: true }] })
  expect(told.some(({ type }) => type === 'FoesAfflicted')).toBe(false)
})

describe('REQ-64, 66, 67, 230: 移動画面', () => {
  const ROWS = ['----------', '|<>......|', '|@.......|', '|........|', '----------']
  const cast = (spell: string) => ({ type: 'CastInField', character: 1, spell, direction: 'Right' }) as const
  /** 右 4 マスの組と、その隣の組 */
  const field = () =>
    walkIn(
      ROWS,
      ({ first, floor, at }) => {
        Object.assign(first, CASTER)
        const { x, y } = at('@')
        const awake = (id: number, dy: number, groups: Group[]) => ({
          ...party(x + 4, y + dy, id, groups),
          mode: 'IdleWandering' as const,
        })
        floor.monsters = [
          awake(FOE, 0, [still(90, 1, 'm1', 'Ok'), still(90, 1, 'm2', 'Ok')]),
          awake(FOE + 1, 1, [still(90, 1, 'm1', 'Ok')]),
        ]
      },
      { scenario: scenarioWithMonsters() },
    ).game
  const silenced = (game: Parameters<typeof floorOf>[0]) =>
    floorOf(game).monsters.map(({ groups }) => groups.map(({ members }) => members[0]?.silenced))

  test('VASKYRE は、先頭のグループだけに当たり、受けた組は追ってくる', () => {
    const answers = { RayDrawn: [RAY.silence], FoeWithstands: [false] }
    const { game } = perform(field(), cast('vaskyre'), answers, ofLevel(1))
    expect(silenced(game)).toEqual([[true, false], [false]])
    expect(floorOf(game).monsters.map(({ mode }) => mode)).toEqual(['Hostile', 'IdleWandering'])
  })
  test('倒した分は経験値になり、全滅した組は階から消える', () => {
    const answers = {
      RayDrawn: [RAY.stone, RAY.stone, RAY.silence, 2],
      FoeWithstands: [false, false],
      ...{ ChestTrapKind: [0], ChestGold: [2, 3], ChestGoldMultiplier: [1], ChestHasItem: [false] },
    }
    const before = field()
    const { game } = perform(before, cast('mawxiwtz'), answers, ofLevel(1))
    expect(floorOf(game).monsters.map(({ id }) => id)).toEqual([FOE + 1])
    expect((game.roster[0]?.xp ?? 0) - (before.roster[0]?.xp ?? 0)).toBeGreaterThanOrEqual(90)
  })
  test('MAWXIWTZ は、組の全体と、隣の組にも当たる', () => {
    const answers = {
      RayDrawn: [RAY.silence, 2, RAY.silence, 2, RAY.silence, 2],
    }
    const { game } = perform(field(), cast('mawxiwtz'), answers, ofLevel(1))
    expect(silenced(game)).toEqual([[true, true], [true]])
  })
})
