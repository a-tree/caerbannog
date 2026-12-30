import { describe, expect, test } from 'vitest'
import type { CombatAction } from '../../src/domain/combat.ts'
import type { CombatState, Game } from '../../src/domain/game.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import type { Tables } from '../../src/domain/tables.ts'
import { advance, type Command } from '../../src/domain/turn.ts'
import type { Character, MonsterParty } from '../../src/generated/save-data.ts'
import {
  askedFor,
  DEFEND,
  FIGHT,
  fighting,
  FOE,
  foesOf,
  group,
  HERO,
  holding,
  hpsOf,
  miss,
  party,
  perform,
  round,
  seen,
  typesOf,
  withFoe,
  type Answers,
  type Group,
  type Row,
} from './fights.ts'
import { freeze, noDungeon, queuedDice, rules, tables, withPhase } from './games.ts'
import { summonedGroup } from '../../src/domain/summoning.ts'
import { barrierLabels, foeGroups } from '../../src/ui/fight.ts'
import { floorOf, scenarioWithMonsters, walkIn } from './walks.ts'

// 妨害の呪文（REQ-219〜229、INV-32）: CORTU、BACORTU、PALIOS、KANTIOS、KATU、HAKANIDO

const points = (left: number) => ({
  Mage: Array.from({ length: 7 }, () => left),
  Priest: Array.from({ length: 7 }, () => left),
})
const CASTER: Partial<Character> = {
  ...{ ...HERO, class: 'Bishop', level: 6, knownSpells: tables.spellLearning.spells.map(({ id }) => id) },
  ...{ mp: points(3), maxMp: points(9) },
  attributes: { strength: 10, iq: 15, piety: 15, vitality: 10, agility: 10, luck: 10 },
}
/** 打撃しかしない、レベル4の敵 */
const foe = (change: Partial<Row> = {}): Tables =>
  withFoe({
    ...{ hp: { count: 4, sides: 8, bonus: 0 }, resists: [], spellImmunity: 0, invisible: false },
    ...{ mageSpells: 0, priestSpells: 0, breath: null, callsHelp: false, flees: false, regeneration: 0 },
    ...change,
  })
const PLAIN = foe()
const NONE = { partyScreen: 0, partyFizzle: 0, foeScreen: 0 }
const barriers = (change: Partial<CombatState['barriers']>) => ({ barriers: { ...NONE, ...change } })
const castAt = (spell: string): CombatAction => ({
  ...{ type: 'Cast', spell, target: { monsterParty: FOE, group: 0 } },
})
const cast = (spell: string): CombatAction => ({ type: 'Cast', spell })
/** 1人目が先に動き、敵は打撃を外す */
const first: Answers = { MemberInitiative: [0], ...miss, ...seen() }
/** 敵が先に、favored の呪文を唱える */
const foeCasts = (extra: Answers = {}): Answers => ({
  ...{ FoeCasts: [true], FoeTires: [false], MonsterInitiative: [2], ...seen() },
  ...extra,
})
const duel = (using: Tables, state: Partial<CombatState> = {}, foes: Group[] = [group(30)]) =>
  fighting([CASTER], { groups: foes, using, state })
const memberOf = (game: Game, index = 0) => foesOf(game)?.[0]?.members[index]
const INPUT = { kind: 'Input' } as const
/** モンスターの行動まで進める */
function monstersAct(game: Game, answers: Answers = {}) {
  const { dice } = queuedDice(answers)
  const context = { rules, tables: PLAIN, dice, createDungeon: noDungeon }
  return advance(freeze(withPhase(game, { kind: 'MonsterPhase' })), context)
}
/** 敵の先頭のグループの、1体の状態を変える */
const withMember = (change: Partial<Group['members'][number]>, count = 1): Group => ({
  ...group(30),
  members: Array.from({ length: count }, () => ({ hp: 30, status: 'Ok', silenced: false, ...change })),
})

describe('魔法の壁（REQ-219, 220）', () => {
  test('CORTU は、術者のレベルを強さに加える', () => {
    const { game, events } = perform(duel(PLAIN), round(cast('cortu')), first, PLAIN)
    expect(game.combat?.barriers).toEqual({ ...NONE, partyScreen: 6 })
    expect(game.roster[0]?.mp.Mage[2]).toBe(2)
    expect(events).toContainEqual({ type: 'BarrierRaised', barrier: 'PartyScreen' })
    const again = perform(withPhase(game, INPUT), round(cast('cortu')), first, PLAIN).game
    expect(again.combat?.barriers.partyScreen).toBe(12)
  })

  const mage = foe({ mageSpells: 1 })
  test.each([
    [4, 0.5],
    [8, 0.7],
    [1, 0.35],
    [40, 0.95],
  ])('強さ %i の壁は、レベル4の敵の呪文を %d の確率で防ぎ、呪文のレベルだけ弱まる', (strength, chance) => {
    const game = duel(mage, barriers({ partyScreen: strength }))
    const answers = foeCasts({ FoeSpellFavored: [false], FoeSpellTarget: [0], BarrierHolds: [true] })
    const { game: after, events, asked } = perform(game, round(DEFEND), answers, mage)
    expect(askedFor(asked, 'BarrierHolds')[0]).toBeCloseTo(chance)
    expect(after.combat?.barriers.partyScreen).toBe(strength - 1)
    expect(hpsOf(after)).toEqual([50])
    expect(typesOf(events)).toContain('ScreenHeld')
    expect(typesOf(events).includes('BarrierGone')).toBe(strength === 1)
  })
  test('防がなければ、ふつうに効く。壁は同じだけ弱まる', () => {
    const game = duel(mage, barriers({ partyScreen: 8 }))
    const answers = foeCasts({
      ...{ FoeSpellFavored: [false], FoeSpellTarget: [0], BarrierHolds: [false] },
      ...{ SpellResisted: [false], SpellAmount: [5] },
    })
    const { game: after } = perform(game, round(DEFEND), answers, mage)
    expect(hpsOf(after)).toEqual([45])
    expect(after.combat?.barriers.partyScreen).toBe(7)
  })
  test.each([
    [true, 50],
    [false, 35],
  ])('ブレスも防ぐ（防いだか: %s）。レベル4なら、レベル2の呪文の2倍だけ弱まる', (held, hp) => {
    const using = foe({ breath: 'Fire' })
    const game = duel(using, barriers({ partyScreen: 8 }))
    const answers: Answers = {
      ...{ MonsterBreathes: [true], MonsterInitiative: [9], BarrierHolds: [held], ...seen() },
      ...(held ? {} : { Resist: [false] }),
    }
    const { game: after } = perform(game, round(DEFEND), answers, using)
    expect(hpsOf(after)).toEqual([hp])
    expect(after.combat?.barriers.partyScreen).toBe(4)
  })
  test('敵の壁は、味方の全体の呪文を、1回の判定で防ぐ', () => {
    const game = duel(PLAIN, barriers({ foeScreen: 10 }), [group(30), group(30, ['Ok'], 'm1')])
    const answers: Answers = {
      ...{ MemberInitiative: [0], BarrierHolds: [true], ...seen() },
      ...{ MonsterTarget: [0, 0], MonsterInitiative: [9, 9], MonsterHits: [false, false] },
      GroupAdvances: [false],
    }
    const { game: after, asked } = perform(game, round(cast('tiltowait')), answers, PLAIN)
    // レベル6の術者には、50% ＋ 5% × 4
    expect(askedFor(asked, 'BarrierHolds')).toEqual([0.7])
    expect(after.combat?.barriers.foeScreen).toBe(3)
    expect(foesOf(after)?.map(({ members }) => members[0]?.hp)).toEqual([30, 30])
  })
  test('敵の壁は、味方の回復の呪文を妨げない', () => {
    const game = duel(PLAIN, barriers({ foeScreen: 10 }))
    const answers: Answers = { ...first, SpellAmount: [1] }
    const { game: after } = perform(game, round({ type: 'Cast', spell: 'dios', ally: 1 }), answers, PLAIN)
    expect(after.combat?.barriers.foeScreen).toBe(10)
  })
})

describe('呪文を妨げる場（REQ-221, 222）', () => {
  test('BACORTU は、敵の壁にも防がれずに、1グループにかかる', () => {
    const game = duel(PLAIN, barriers({ foeScreen: 10 }))
    const { game: after, events } = perform(game, round(castAt('bacortu')), first, PLAIN)
    expect(after.combat?.line[0]?.fizzle).toBe(6)
    expect(after.combat?.barriers.foeScreen).toBe(10)
    expect(typesOf(events)).toContain('FoesFizzled')
  })
  test.each([true, false])('場の中の敵の呪文は、失敗することがある（%s）。場は弱まる', (held) => {
    const using = foe({ mageSpells: 1 })
    const line = [{ monsterParty: FOE, group: 0, fizzle: 6 }]
    const answers = foeCasts({
      ...{ FoeSpellFavored: [false], FoeSpellTarget: [0], BarrierHolds: [held] },
      ...(held ? {} : { SpellResisted: [false], SpellAmount: [5] }),
    })
    const { game, events, asked } = perform(duel(using, { line }), round(DEFEND), answers, using)
    expect(askedFor(asked, 'BarrierHolds')[0]).toBeCloseTo(0.6)
    expect(hpsOf(game)).toEqual([held ? 50 : 45])
    expect(game.combat?.line[0]?.fizzle).toBe(5)
    expect(typesOf(events).includes('SpellFizzled')).toBe(held)
  })
  test('パーティにかかった場は、味方の呪文を失敗させ、MP は減る。0 になれば消える', () => {
    const game = duel(PLAIN, barriers({ partyFizzle: 1 }))
    const answers: Answers = { ...first, BarrierHolds: [true] }
    const { game: after, events } = perform(game, round(castAt('halito')), answers, PLAIN)
    expect(after.roster[0]?.mp.Mage[0]).toBe(2)
    expect(memberOf(after)?.hp).toBe(30)
    expect(after.combat?.barriers).toEqual(NONE)
    expect(typesOf(events)).toEqual(expect.arrayContaining(['SpellFizzled', 'BarrierGone']))
  })
})

describe('敵の CORTU と BACORTU、PALIOS（REQ-223, 224）', () => {
  test.each([
    [3, 'foeScreen'],
    [5, 'partyFizzle'],
  ] as const)('レベル%i の呪文を使う敵は、壁か場の呪文を唱えることがある', (mageSpells, key) => {
    const using = foe({ mageSpells })
    const answers = foeCasts({ FoeSpellLower: [false], FoeSpellBarrier: [true] })
    const { game, asked } = perform(duel(using), round(DEFEND), answers, using)
    expect(askedFor(asked, 'FoeSpellBarrier')).toEqual([tables.combat.foeSpells.barrierPercent / 100])
    expect(game.combat?.barriers).toEqual({ ...NONE, [key]: 4 })
  })
  test('その壁がすでにあれば、唱えない', () => {
    const using = foe({ mageSpells: 3 })
    const game = duel(using, barriers({ foeScreen: 1 }))
    const answers = foeCasts({
      ...{ FoeSpellLower: [false], FoeSpellFavored: [true] },
      ...{ SpellResisted: [false], SpellAmount: [1, 1, 1] },
    })
    expect(askedFor(perform(game, round(DEFEND), answers, using).asked, 'FoeSpellBarrier')).toEqual([])
  })
  test('PALIOS は、敵の壁と、パーティにかかった場を消す。パーティの壁は残る', () => {
    const game = duel(PLAIN, barriers({ partyScreen: 5, partyFizzle: 9, foeScreen: 9 }))
    const answers: Answers = { ...first, BarrierHolds: [false] }
    const { game: after } = perform(game, round(cast('palios')), answers, PLAIN)
    expect(after.combat?.barriers).toEqual({ ...NONE, partyScreen: 5 })
  })
  test('PALIOS は、消すものがなければ何も起きない', () => {
    expect(typesOf(perform(duel(PLAIN), round(cast('palios')), first, PLAIN).events)).toContain('SpellFailed')
  })
})

describe('KANTIOS（REQ-225）', () => {
  const dragon = foe({ mageSpells: 1, breath: 'Fire', callsHelp: true })
  test('敵は、REQ-238 の確率で防ぐ。効いた者は、先に選んでいたブレスも吐けない', () => {
    const answers: Answers = {
      ...{ MemberInitiative: [0], FoeCasts: [false], MonsterBreathes: [true], MonsterInitiative: [9] },
      ...{ FoeWithstands: [false], ...seen() },
    }
    const { game, events, asked } = perform(duel(dragon), round(castAt('kantios')), answers, dragon)
    expect(askedFor(asked, 'FoeWithstands')).toEqual([0])
    expect(memberOf(game)?.distracted).toBeGreaterThan(0)
    expect(typesOf(events)).toContain('FoeDistracted')
    expect(hpsOf(game)).toEqual([50])
  })
  test.each([true, false])('呪文もブレスも仲間を呼ぶこともせず、打撃だけを行う。解けるか: %s', (ends) => {
    const game = duel(dragon, {}, [withMember({ distracted: 5 })])
    const { game: after, asked } = perform(
      game,
      round(DEFEND),
      { ...miss, DistractionEnds: [ends], ...seen() },
      dragon,
    )
    expect(askedFor(asked, 'DistractionEnds')).toEqual([rules.wakePercent.distracted / 100])
    // 戦っている間は、残りのターンを減らさない
    expect(memberOf(after)?.distracted).toBe(ends ? undefined : 5)
  })
})

describe('戦闘の KATU（REQ-226）', () => {
  test.each([
    [6, 0.4],
    [1, 0.15],
    [30, 0.95],
  ])('レベル %i の術者なら、レベル4の敵に %d の確率で効く', (level, chance) => {
    const game = fighting([{ ...CASTER, level }], { groups: [group(30)], using: PLAIN })
    const answers: Answers = {
      ...{ MemberInitiative: [0], MonsterTarget: [0], MonsterInitiative: [9], ...seen() },
      FoeCharmed: [true],
    }
    const { game: after, events, asked } = perform(game, round(castAt('katu')), answers, PLAIN)
    expect(askedFor(asked, 'FoeCharmed')[0]).toBeCloseTo(chance)
    expect(memberOf(after)?.status).toBe('Charmed')
    expect(typesOf(events)).not.toContain('MonsterAttacked')
  })
  test('魅了された敵は行動せず、打撃が当たりやすい', () => {
    const hit = (status: 'Ok' | 'Charmed') => {
      const game = duel(PLAIN, {}, [withMember({ status })])
      const answers: Answers = {
        ...{ MemberInitiative: [0], MemberHits: [false], ...seen() },
        ...(status === 'Ok' ? miss : { CharmEnds: [false] }),
      }
      const { asked } = perform(game, round(FIGHT), answers, PLAIN)
      return askedFor(asked, 'MemberHits')[0] ?? 0
    }
    expect(hit('Charmed') - hit('Ok')).toBeCloseTo(rules.hindrance.charmedArmorClass / 20)
  })
  test('ラウンドの終わりに、解けることがある', () => {
    const game = duel(PLAIN, {}, [withMember({ status: 'Charmed' })])
    const { game: after, asked } = perform(game, round(DEFEND), { CharmEnds: [true], ...seen() }, PLAIN)
    expect(askedFor(asked, 'CharmEnds')).toEqual([rules.wakePercent.charmed / 100])
    expect(memberOf(after)?.status).toBe('Ok')
  })
  test('REQ-229, INV-32: 戦闘を抜けると、妨害は全て消える', () => {
    const game = duel(PLAIN, {}, [
      withMember({ status: 'Charmed', distracted: 3, sapped: { levels: 2, remainingTurns: 3 } }),
    ])
    const { game: after } = perform(game, { type: 'Flee' }, { FleeSucceeds: [true], FleeCell: [0] }, PLAIN)
    expect(after.mode).toBe('Exploration')
    expect(memberOf(after)).toEqual({ hp: 30, status: 'Ok', silenced: false })
  })
  test('INV-32: 戦っていない組に魅了された者がいれば、違反になる', () => {
    const { game } = walking({ groups: [withMember({ status: 'Charmed' })] })
    const violations = findViolations(game, { rules, tables: PLAIN })
    expect(violations.map(({ rule }) => rule)).toContain('INV-32')
  })
})

describe('HAKANIDO（REQ-228）', () => {
  test('1体だけの、使える呪文のレベルが下がり、重ねると足し合わせる', () => {
    const using = foe({ mageSpells: 6 })
    const foes = [withMember({}, 2)]
    const answers: Answers = {
      ...{ MemberInitiative: [0], FoeCasts: [false, false], FoeWithstands: [false], ...seen() },
      ...{ MonsterTarget: [0, 0], MonsterInitiative: [9, 9], MonsterHits: [false, false] },
    }
    const once = perform(duel(using, {}, foes), round(castAt('hakanido')), answers, using).game
    expect(memberOf(once)?.sapped?.levels).toBe(3)
    expect(memberOf(once, 1)?.sapped).toBeUndefined()
    const twice = perform(withPhase(once, INPUT), round(castAt('hakanido')), answers, using).game
    expect(memberOf(twice)?.sapped?.levels).toBe(6)
  })
  test.each([
    [2, false],
    [1, true],
  ])('レベル2の呪文を使う敵は、%i 下がると、唱えようとするか: %s', (levels, tries) => {
    const using = foe({ mageSpells: 2 })
    const game = duel(using, {}, [withMember({ sapped: { levels, remainingTurns: 5 } })])
    const answers = { ...miss, ...seen(), ...(tries ? { FoeCasts: [false] } : {}) }
    const { asked } = perform(game, round(DEFEND), answers, using)
    expect(askedFor(asked, 'FoeCasts')).toHaveLength(tries ? 1 : 0)
  })
})

/** `@` の右の、4マス離れた所に、徘徊している組を置く */
function walking(change: Partial<MonsterParty> = {}, caster: Partial<Character> = {}, distance = 4) {
  const rows = [
    '--------------------',
    '|<>................|',
    '|@.................|',
    '|..................|',
    '--------------------',
  ]
  return walkIn(
    rows,
    ({ save, first: member, floor }) => {
      Object.assign(member, CASTER, caster)
      floor.monsters = [
        { ...party(1 + distance, 2, FOE, [group(30)]), mode: 'IdleWandering', dazed: true, ...change },
      ]
      if (change.boss && save.scenario) save.scenario.goal.boss = { monsterId: 'm1', defeated: false }
    },
    { scenario: scenarioWithMonsters() },
  )
}
const inField = (spell: string): Command => ({
  ...{ type: 'CastInField', character: 1, spell, direction: 'Right' },
})

describe('移動画面の KATU（REQ-227）', () => {
  const strongest = [group(30), group(30, ['Ok'], 'm2')]
  test('効くと友好的になる。1回だけ、組の中でいちばん高いレベルで判定する', () => {
    const { game } = walking({ groups: strongest, mode: 'Hostile' })
    const { game: after, events, asked } = perform(game, inField('katu'), { FoeCharmed: [true] }, PLAIN)
    const level = Math.max(4, PLAIN.monsters.monsters.find(({ id }) => id === 'm2')?.hp.count ?? 0)
    expect(askedFor(asked, 'FoeCharmed')).toHaveLength(1)
    expect(askedFor(asked, 'FoeCharmed')[0]).toBeCloseTo(0.3 + 0.05 * (6 - level))
    expect(floorOf(after).monsters[0]).toMatchObject({ friendly: true, mode: 'IdleWandering' })
    expect(events).toContainEqual({ type: 'PartyCharmed', outcome: 'Befriended', seen: true })
  })
  test('効かなければ、追ってくる', () => {
    const { game } = walking()
    const { game: after } = perform(game, inField('katu'), { FoeCharmed: [false] }, PLAIN)
    expect(floorOf(after).monsters[0]).toMatchObject({ friendly: false, mode: 'Hostile' })
  })
  test('ボスのいる組には、効かない', () => {
    const { game } = walking({ boss: true, letter: 'R' })
    const { game: after, events, asked } = perform(game, inField('katu'), {}, PLAIN)
    expect(askedFor(asked, 'FoeCharmed')).toEqual([])
    expect(floorOf(after).monsters[0]?.friendly).toBe(false)
    expect(events).toContainEqual({ type: 'PartyCharmed', outcome: 'Immune', seen: true })
  })
  test('もともと友好的なら、怒らせない', () => {
    const { game } = walking({ friendly: true })
    const { game: after, events } = perform(game, inField('katu'), {}, PLAIN)
    expect(floorOf(after).monsters[0]).toMatchObject({ friendly: true, mode: 'IdleWandering' })
    expect(events).toContainEqual({ type: 'PartyCharmed', outcome: 'Already', seen: true })
  })
})

describe('移動画面の BACORTU、KANTIOS、HAKANIDO（REQ-229）', () => {
  const short = rules.duration.shortTurns
  const open: Record<string, Answers> = {
    kantios: { FoeWithstands: [false] },
    hakanido: { FoeWithstands: [false] },
  }
  const spells = ['bacortu', 'kantios', 'hakanido']
  const leftOf = (game: Game) => {
    const found = foesOf(game)?.[0]
    const member = found?.members[0]
    return found?.fizzled?.remainingTurns ?? member?.sapped?.remainingTurns ?? member?.distracted
  }
  test.each(spells)('%s は短ターン続き、唱えたターンも数える', (spell) => {
    const { game } = walking()
    const { game: after } = perform(game, inField(spell), open[spell] ?? {}, foe({ mageSpells: 3 }))
    expect(leftOf(after)).toBe(short)
    expect(leftOf(monstersAct(after).game)).toBe(short - 1)
    expect(floorOf(after).monsters[0]?.mode).toBe('Hostile')
  })
  test('残りがなくなると、消えて知らせる', () => {
    const groups = [
      {
        ...withMember({ distracted: 1, sapped: { levels: 2, remainingTurns: 1 } }),
        fizzled: { strength: 6, remainingTurns: 1 },
      },
    ]
    const { game } = walking({ groups })
    const { game: after, events } = monstersAct(game)
    expect(foesOf(after)).toEqual([group(30)])
    expect(events).toContainEqual({ type: 'FoesRecovered' })
  })
  test('戦闘に入ると、場は並びへ移り、期限が止まる', () => {
    const groups = [
      {
        ...withMember({ distracted: 2, sapped: { levels: 2, remainingTurns: 2 } }),
        fizzled: { strength: 6, remainingTurns: 2 },
      },
    ]
    const { game } = walking({ groups, mode: 'Hostile' }, {}, 1)
    const met = perform(game, { type: 'Move', direction: 'Right', pickUp: true }, seen(), PLAIN).game
    expect(met.combat?.line).toEqual([{ monsterParty: FOE, group: 0, fizzle: 6 }])
    const answers: Answers = { ...miss, DistractionEnds: [false], ...seen() }
    const { game: after } = perform(withPhase(met, INPUT), round(DEFEND), answers, PLAIN)
    const later = monstersAct(after).game
    expect(memberOf(later)).toMatchObject({ distracted: 2, sapped: { levels: 2, remainingTurns: 2 } })
    expect(foesOf(after)?.[0]?.fizzled).toBeUndefined()
  })
})

// --- レビューを受けて足したもの

describe('REQ-223: 壁と場を重ねて張らない', () => {
  test.each([
    [3, 'foeScreen'],
    [5, 'partyFizzle'],
  ] as const)('レベル%i: 同じラウンドに2体が選んでも、張るのは1体だけ', (mageSpells, key) => {
    const using = foe({ mageSpells })
    const answers: Answers = {
      ...{ FoeCasts: [true, true], FoeSpellLower: [false, false], FoeSpellBarrier: [true, true] },
      ...{ FoeTires: [false], MonsterInitiative: [2, 3], ...seen() },
    }
    const game = duel(using, {}, [withMember({}, 2)])
    const { game: after, events } = perform(game, round(DEFEND), answers, using)
    expect(after.combat?.barriers[key]).toBe(4)
    expect(typesOf(events).filter((type) => type === 'FoeSpellCast')).toHaveLength(1)
  })
  test('パーティに場があれば、BACORTU を選ばない', () => {
    const using = foe({ mageSpells: 5 })
    const answers = foeCasts({
      ...{ FoeSpellLower: [false], FoeSpellFavored: [true], SpellResisted: [false] },
      SpellAmount: [1, 1, 1, 1, 1, 1],
    })
    const game = duel(using, barriers({ partyFizzle: 1 }))
    expect(askedFor(perform(game, round(DEFEND), answers, using).asked, 'FoeSpellBarrier')).toEqual([])
  })
})

test('REQ-224: PALIOS の判定だけで場が消えても、「何も起きなかった」とは知らせない', () => {
  const answers: Answers = { ...first, BarrierHolds: [false] }
  const game = duel(PLAIN, barriers({ partyFizzle: 5 }))
  const types = typesOf(perform(game, round(cast('palios')), answers, PLAIN).events)
  expect(types).toContain('BarrierGone')
  expect(types).not.toContain('SpellFailed')
})

test('REQ-222: 場の中でも、品は使える', () => {
  const game = fighting([{ ...CASTER, ...holding('dios-potion'), hp: 40 }], {
    ...{ groups: [group(30)], using: PLAIN, state: barriers({ partyFizzle: 20 }) },
  })
  const use: CombatAction = { type: 'Use', item: 1700, ally: 1 }
  const answers: Answers = { ...first, SpellAmount: [5], ItemBreaks: [true] }
  const { game: after } = perform(game, round(use), answers, PLAIN)
  expect(hpsOf(after)).toEqual([45])
  expect(after.combat?.barriers.partyFizzle).toBe(20)
})

describe('KANTIOS の細かい決まり（REQ-225）', () => {
  test('気が散っていても、逃げ出せる', () => {
    const using = foe({ flees: true })
    const game = fighting([{ ...CASTER, level: 20 }], {
      ...{ groups: [withMember({ distracted: 5 })], using },
    })
    const answers: Answers = { MonsterRunsAway: [true], MonsterInitiative: [2] }
    expect(typesOf(perform(game, round(DEFEND), answers, using).events)).toContain('FoeRanAway')
  })
  test('かけ直したラウンドには、解けるかを判定しない', () => {
    const game = duel(PLAIN, {}, [withMember({ distracted: 5 })])
    const { asked } = perform(game, round(castAt('kantios')), { ...first, FoeWithstands: [false] }, PLAIN)
    expect(askedFor(asked, 'DistractionEnds')).toEqual([])
  })
})

describe('KATU の細かい決まり（REQ-226）', () => {
  test.each([true, false])('打撃でダメージを受けると、50%% で解ける（%s）', (breaks) => {
    const game = duel(PLAIN, {}, [withMember({ status: 'Charmed' })])
    const answers: Answers = {
      ...{ MemberInitiative: [0], MemberHits: [true], MemberDamage: [1, 1], CharmBreaks: [breaks] },
      ...(breaks ? {} : { CharmEnds: [false] }),
      ...seen(),
    }
    const { game: after, events, asked } = perform(game, round(FIGHT), answers, PLAIN)
    expect(askedFor(asked, 'CharmBreaks')).toEqual([0.5])
    expect(memberOf(after)?.status).toBe(breaks ? 'Ok' : 'Charmed')
    expect(typesOf(events).includes('FoesFreed')).toBe(breaks)
  })
  test('ボス自身には効かない', () => {
    const groups = [group(30, ['Ok'], 'm2')]
    const game = fighting([CASTER], { groups, using: PLAIN, boss: true })
    const { game: after, asked } = perform(game, round(castAt('katu')), first, PLAIN)
    expect(askedFor(asked, 'FoeCharmed')).toEqual([])
    expect(memberOf(after)?.status).toBe('Ok')
  })
  test.each(['Asleep', 'Paralyzed'] as const)('%s の敵は、変わらない', (status) => {
    const game = duel(PLAIN, {}, [withMember({ status })])
    const answers = { MemberInitiative: [0], ...seen() }
    expect(memberOf(perform(game, round(castAt('katu')), answers, PLAIN).game)?.status).toBe(status)
  })
})

describe('HAKANIDO の細かい決まり（REQ-228）', () => {
  test('防がれる確率は 95% まで。先に選んでいた呪文も唱えられない', () => {
    const using = foe({ priestSpells: 1, hp: { count: 25, sides: 8, bonus: 0 } })
    const answers: Answers = {
      ...{ MemberInitiative: [0], FoeCasts: [true], FoeSpellTarget: [0], MonsterInitiative: [9] },
      ...{ FoeWithstands: [false], ...seen() },
    }
    const { game, events, asked } = perform(duel(using), round(castAt('hakanido')), answers, using)
    expect(askedFor(asked, 'FoeWithstands')).toEqual([0.95])
    expect(typesOf(events)).toContain('FoeOutOfPower')
    expect(hpsOf(game)).toEqual([50])
  })
  test('呪文を使わない敵には、効かない', () => {
    const { game, asked } = perform(duel(PLAIN), round(castAt('hakanido')), first, PLAIN)
    expect(askedFor(asked, 'FoeWithstands')).toEqual([])
    expect(memberOf(game)?.sapped).toBeUndefined()
  })
})

describe('召喚したモンスターと、妨害の呪文', () => {
  const withAlly = (ally: Partial<Row>): Tables => ({
    ...PLAIN,
    monsters: {
      ...PLAIN.monsters,
      monsters: PLAIN.monsters.monsters.map((row) =>
        row.id === 'm2'
          ? {
              ...{ ...row, hp: { count: 4, sides: 8, bonus: 0 }, mageSpells: 0, priestSpells: 0 },
              ...{ breath: null, onHit: [], attacks: [{ count: 1, sides: 8, bonus: 0 }], ...ally },
            }
          : row,
      ),
    },
  })
  const summoned = [group(20, ['Ok'], 'm2')]
  /** 召喚した1体が先に動き、敵はパーティを狙って外す */
  const act: Answers = {
    ...{ MonsterInitiative: [2, 9], SummonedAims: [0], MonsterTargetsSummoned: [false] },
    ...{ MonsterTarget: [0], ...seen() },
  }
  test.each([
    ['呪文', { mageSpells: 1 }, 7],
    ['ブレス', { breath: 'Fire' }, 4],
  ] as const)('REQ-220: 敵の壁は、%s を防ぐ', (_name, ally, left) => {
    const using = withAlly(ally)
    const game = duel(using, { ...barriers({ foeScreen: 8 }), summoned })
    const casts = { FoeCasts: [true], FoeSpellFavored: [true], FoeTires: [false] }
    const answers: Answers = {
      ...{ ...act, BarrierHolds: [true], MonsterHits: [false] },
      ...('breath' in ally ? { MonsterBreathes: [true] } : casts),
    }
    const { game: after } = perform(game, round(DEFEND), answers, using)
    expect(memberOf(after)).toMatchObject({ hp: 30, status: 'Ok' })
    expect(after.combat?.barriers.foeScreen).toBe(left)
  })
  test('REQ-226: 魅了された敵を打つと、当たりやすく、解けることがある', () => {
    const using = withAlly({})
    const chanceFor = (status: 'Ok' | 'Charmed') => {
      const isCharmed = status === 'Charmed'
      const game = duel(using, { summoned }, [withMember({ status })])
      const answers: Answers = {
        ...{ ...act, ClashTarget: [0], MonsterHits: isCharmed ? [true] : [true, false], MonsterDamage: [3] },
        ...(isCharmed
          ? { CharmBreaks: [true], MonsterInitiative: [2], MonsterTargetsSummoned: [], MonsterTarget: [] }
          : {}),
      }
      const { game: after, asked } = perform(game, round(DEFEND), answers, using)
      expect(summonedGroup(after)).toBeDefined()
      expect(memberOf(after)?.status).toBe('Ok')
      return askedFor(asked, 'MonsterHits')[0] ?? 0
    }
    expect(chanceFor('Charmed') - chanceFor('Ok')).toBeCloseTo(rules.hindrance.charmedArmorClass / 20)
  })
})

test('REQ-229: 後から加わった組も、移動画面でかけた場を持ち込む', () => {
  const { game } = walking({ mode: 'Hostile' }, {}, 1)
  const met = perform(game, { type: 'Move', direction: 'Right', pickUp: true }, seen(), PLAIN).game
  const { dungeon } = met
  if (!dungeon) throw new Error('ダンジョンがない')
  const other: MonsterParty = {
    ...party(2, 1, FOE + 1, [{ ...group(30), fizzled: { strength: 7, remainingTurns: 3 } }]),
  }
  const floors = dungeon.floors.map((floor) =>
    floor === dungeon.floors[(met.party.position?.depth ?? 1) - 1]
      ? { ...floor, monsters: [...floor.monsters, other] }
      : floor,
  )
  const waiting = { ...met, dungeon: { ...dungeon, floors }, phase: { kind: 'JoinPhase' } } as const
  const { dice } = queuedDice({})
  const joined = advance(freeze(waiting), { rules, tables: PLAIN, dice, createDungeon: noDungeon }).game
  expect(joined.combat?.line.at(-1)).toEqual({ monsterParty: FOE + 1, group: 0, fizzle: 7 })
  expect(floorOf(joined).monsters.at(-1)?.groups[0]?.fizzled).toBeUndefined()
})

test('REQ-219〜229: 効いているものを、画面に示す', () => {
  const line = [{ monsterParty: FOE, group: 0, fizzle: 3 }]
  const state = { line, ...barriers({ partyScreen: 1, partyFizzle: 1, foeScreen: 1 }) }
  const members = withMember({ distracted: 5 }, 2)
  const game = duel(PLAIN, state, [members])
  expect(barrierLabels(game)).toEqual({ foes: ['魔法の壁'], party: ['魔法の壁', '呪文を妨げる場'] })
  const immune = duel(PLAIN, { ...state, immuneUntil: 99 }, [members])
  expect(barrierLabels(immune).foes).toEqual(['呪文無効化', '魔法の壁'])
  expect(foeGroups(game, PLAIN)[0]?.label).toMatch(/気が散っている 2 呪文を妨げる場$/)
})
