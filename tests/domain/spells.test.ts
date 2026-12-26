import { describe, expect, test } from 'vitest'
import type { CombatAction } from '../../src/domain/combat.ts'
import type { Game } from '../../src/domain/game.ts'
import { currentArmorClass } from '../../src/domain/spells.ts'
import type { Tables } from '../../src/domain/tables.ts'
import { advance, execute } from '../../src/domain/turn.ts'
import type { Character } from '../../src/generated/save-data.ts'
import {
  askedFor,
  DEFEND,
  FIGHT,
  fighting,
  FOE,
  foesOf,
  group,
  holding,
  hpsOf,
  miss,
  perform,
  round,
  seen,
  typesOf,
  withFoe,
  type Answers,
} from './fights.ts'
import { data, freeze, noDice, queuedDice, tables, withPhase } from './games.ts'

// 戦闘で唱える呪文（REQ-83, 91〜93, 101, 146, 207）

const PLAIN = withFoe({ sleepable: true, resists: [], spellImmunity: 0 })
const points = (left = 3) => ({
  Mage: Array.from({ length: 7 }, () => left),
  Priest: Array.from({ length: 7 }, () => left),
})
/** 全ての呪文を覚えている者 */
const CASTER: Partial<Character> = {
  ...{ class: 'Bishop', knownSpells: tables.spellLearning.spells.map(({ id }) => id) },
  ...{ mp: points(), maxMp: points(9) },
}
const at = (at = 0) => ({ monsterParty: FOE, group: at })
const castAt = (spell: string, index = 0): CombatAction => ({ type: 'Cast', spell, target: at(index) })
const castOn = (spell: string, ally: number): CombatAction => ({ type: 'Cast', spell, ally })
const cast = (spell: string): CombatAction => ({ type: 'Cast', spell })
/** 唱えた後に、敵の count 体が打撃を外す */
const then = (count: number, members = 1): Answers => ({
  MemberInitiative: [0],
  MonsterTarget: Array.from({ length: count }, () => 0),
  MonsterInitiative: Array.from({ length: count }, () => 9),
  MonsterHits: Array.from({ length: count }, () => false),
  ...seen(members),
})
/** 次のラウンドの入力を待つ状態にする。モンスターの行動は飛ばす */
const ready = (game: Game) => withPhase(game, { kind: 'Input' })
/** ラウンドの後の、目覚めと声の回復まで進める */
const wait = (game: Game, answers: Answers, using: Tables) => {
  const { dice, asked } = queuedDice(answers)
  return { ...advance(freeze(game), { ...data, tables: using, dice }), asked }
}
const hpOfFoes = (game: Game) => foesOf(game)?.map(({ members }) => members.map(({ hp }) => hp))
const problemOf = (game: Game, action: CombatAction, using: Tables = PLAIN) => {
  const result = execute(freeze(game), round(action), { ...data, tables: using, dice: noDice })
  return result.type === 'Rejected' ? result.reason : null
}

describe('REQ-93, 101: 唱えられるか', () => {
  const game = (change: Partial<Character>) =>
    fighting([{ ...CASTER, ...change }], { groups: [group(9)], using: PLAIN })
  test.each<[string, Partial<Character>, CombatAction, string]>([
    ['覚えていない', { knownSpells: ['katino'] }, castAt('halito'), 'SpellUnknown'],
    ['MP がない', { mp: points(0) }, castAt('halito'), 'NoPoints'],
    ['沈黙している', { silenced: true }, castAt('halito'), 'Silenced'],
    ['戦闘では使えない', {}, cast('dumapic'), 'NotUsableHere'],
    ['狙う敵がいない', {}, castAt('halito', 1), 'NoTarget'],
    ['敵を選んでいない', {}, cast('halito'), 'NoTarget'],
    ['仲間でない', {}, castOn('dios', 99), 'NotInParty'],
  ])('%s', (_name, change, action, reason) => {
    expect(problemOf(game(change), action)).toBe(reason)
  })
  test('死亡した仲間には、かけられない', () => {
    const fallen = fighting([CASTER, { status: 'Dead', hp: 0 }], { groups: [group(9)], using: PLAIN })
    expect(problemOf(fallen, castOn('dios', 2))).toBe('AllyDead')
  })
  test('唱えると、その系統とレベルの MP だけが1減る', () => {
    const { game: after } = perform(
      game({}),
      round(castAt('mahalito')),
      { ...then(1), SpellAmount: [1, 1, 1, 1] },
      PLAIN,
    )
    expect(after.roster[0]?.mp).toEqual({ Mage: [3, 3, 2, 3, 3, 3, 3], Priest: [3, 3, 3, 3, 3, 3, 3] })
  })
  test('REQ-91: 順番の前に狙った組が全滅したら、唱えず、MP も減らない', () => {
    const both = fighting([CASTER, CASTER], { groups: [group(1), group(9)], using: PLAIN })
    const { game: after, events } = perform(
      both,
      round(castAt('halito'), castAt('halito')),
      {
        ...then(1, 2),
        MonsterTarget: [0, 0],
        MonsterInitiative: [9, 9],
        MemberInitiative: [0, 1],
        SpellAmount: [5],
      },
      PLAIN,
    )
    expect(typesOf(events)).toContain('TargetGone')
    expect(after.roster.map(({ mp }) => mp.Mage[0])).toEqual([2, 3])
  })
})

describe('ダメージの呪文', () => {
  test('敵1体の呪文は、並び順の番号で決まる1体に当たる', () => {
    const game = fighting([{}, CASTER], { groups: [group(9, ['Ok', 'Ok'])], using: PLAIN })
    const { game: after } = perform(
      game,
      round(DEFEND, castAt('halito')),
      { ...then(2, 2), SpellAmount: [5] },
      PLAIN,
    )
    expect(hpOfFoes(after)).toEqual([[9, 4]])
  })
  test('全体の呪文は、全てのグループに当たる。倒した分の経験値が入る', () => {
    const game = fighting([CASTER], {
      groups: [group(20, ['Ok', 'Ok']), group(200, ['Ok'], 'm2')],
      using: PLAIN,
    })
    const { game: after, events } = perform(
      game,
      round(cast('malikto')),
      {
        ...then(1),
        MonsterTarget: [0, 0, 0],
        MonsterInitiative: [9, 9, 9],
        SpellAmount: Array.from({ length: 36 }, () => 2),
      },
      PLAIN,
    )
    expect(hpOfFoes(after)).toEqual([[176]])
    const row = PLAIN.monsters.monsters.find(({ id }) => id === 'm1')
    expect(after.combat?.xp).toBe(2 * (row?.xp ?? NaN))
    expect(events.filter(({ type }) => type === 'FoesHurt')).toMatchObject([
      { amounts: [20, 20], killed: 2 },
      { amounts: [24], killed: 0 },
    ])
  })
  test('無効化は、1体に1回だけ判定する。属性に強い敵には、端数を切り上げて半分になる', () => {
    const using = withFoe({ spellImmunity: 50, resists: ['Fire'] })
    const game = fighting([CASTER], { groups: [group(50, ['Ok', 'Ok'])], using })
    const { game: after, asked } = perform(
      game,
      round(castAt('mahalito')),
      { ...then(2), FoeUnaffected: [true, false], SpellAmount: [1, 2, 3, 5] },
      using,
    )
    expect(hpOfFoes(after)).toEqual([[50, 44]])
    expect(askedFor(asked, 'FoeUnaffected')).toEqual([0.5, 0.5])
  })
  test('ZILWAN はアンデッドにだけ効く', () => {
    const game = fighting([CASTER], { groups: [group(9)], using: PLAIN })
    expect(hpOfFoes(perform(game, round(castAt('zilwan')), then(1), PLAIN).game)).toEqual([[9]])
  })
  test('MABADI は HP を減らすだけで、増やさない', () => {
    const game = fighting([CASTER], { groups: [group(100)], using: PLAIN })
    const once = perform(game, round(castAt('mabadi')), { ...then(1), SpellAmount: [5] }, PLAIN).game
    expect(hpOfFoes(once)).toEqual([[5]])
    expect(
      hpOfFoes(perform(ready(once), round(castAt('mabadi')), { ...then(1), SpellAmount: [8] }, PLAIN).game),
    ).toEqual([[5]])
  })
  test('REQ-143: 全体の呪文でボスの組を全滅させると、ほかの組が残っていても、目的を果たす', () => {
    const game = fighting([CASTER], {
      ...{ groups: [group(1, ['Ok'], 'm2')], joined: [group(90)], using: PLAIN, boss: true },
    })
    const { game: after } = perform(
      game,
      round(cast('tiltowait')),
      {
        ...{ ...then(1), MonsterTarget: [0, 0], MonsterInitiative: [9, 9] },
        SpellAmount: Array.from({ length: 20 }, () => 1),
      },
      PLAIN,
    )
    expect(after.scenario?.goal.boss?.defeated).toBe(true)
    expect(hpOfFoes(after)).toEqual([[80]])
  })
})

describe('状態を起こす呪文', () => {
  const foe = (level: number, change = {}) =>
    withFoe({ sleepable: true, hp: { count: level, sides: 8, bonus: 0 }, ...change })
  test.each([
    ['katino', 0.6],
    ['montino', 0.3],
    ['manifo', 0.65],
    ['lakanito', 0.18],
    ['badi', 0.3],
  ])('%s は、敵のレベルに応じた確率で防がれる', (spell, chance) => {
    const using = foe(3)
    const game = fighting([CASTER], { groups: [group(9)], using })
    const { asked } = perform(game, round(castAt(spell)), { ...then(1), FoeWithstands: [true] }, using)
    expect(askedFor(asked, 'FoeWithstands')[0]).toBeCloseTo(chance)
  })
  test('KATINO で眠った敵は、行動しない。眠らない種類には効かない', () => {
    const using = foe(1)
    const game = fighting([CASTER], { groups: [group(9)], using })
    const slept = perform(
      game,
      round(castAt('katino')),
      {
        MemberInitiative: [0],
        MonsterTarget: [0],
        MonsterInitiative: [9],
        FoeWithstands: [false],
        ...seen(),
      },
      using,
    )
    expect(foesOf(slept.game)?.[0]?.members[0]?.status).toBe('Asleep')
    const awake = foe(1, { sleepable: false })
    expect(perform(game, round(castAt('katino')), then(1), awake).events).toContainEqual(
      expect.objectContaining({ type: 'FoesAfflicted', count: 0 }),
    )
  })
  test('MAKANITO は、レベル7以下を必ず倒す。アンデッドとボス自身には効かない', () => {
    const { game: after } = perform(
      fighting([CASTER], {
        groups: [group(9)],
        joined: [group(9, ['Ok'], 'm2')],
        using: foe(7),
      }),
      round(cast('makanito')),
      { ...then(1), MonsterTarget: [0, 0], MonsterInitiative: [9, 9] },
      {
        ...foe(7),
        monsters: {
          ...foe(7).monsters,
          monsters: foe(7).monsters.monsters.map((row) =>
            row.id === 'm2' ? { ...row, kind: 'Undead' } : row,
          ),
        },
      },
    )
    expect(after.combat?.participants).toEqual([FOE + 1])
    for (const using of [foe(8), foe(7, { kind: 'Undead' })]) {
      const game = fighting([CASTER], { groups: [group(9)], using })
      expect(hpOfFoes(perform(game, round(cast('makanito')), then(1), using).game)).toEqual([[9]])
    }
    const boss = fighting([CASTER], { groups: [group(9, ['Ok'], 'm2')], using: foe(1), boss: true })
    expect(hpOfFoes(perform(boss, round(cast('makanito')), then(1), foe(1)).game)).toEqual([[9]])
  })
})

describe('AC の呪文', () => {
  test('味方の AC は、唱えるたびに良くなり、戦闘が終わると戻る。MAPORFIC は、街に戻るまで続く', () => {
    const game = fighting([CASTER, {}], { groups: [group(9)], using: PLAIN })
    const acs = (now: Game) =>
      now.roster.map((c) => currentArmorClass(now, c, PLAIN) - currentArmorClass(game, c, PLAIN))
    let now = game
    for (const action of [
      cast('porfic'),
      cast('bamatu'),
      castOn('mamogref', 2),
      cast('maporfic'),
      cast('maporfic'),
    ])
      now = perform(ready(now), round(action, DEFEND), then(1, 2), PLAIN).game
    expect(acs(now)).toEqual([-4 - 4 - 2, -4 - 10 - 2])
    expect(now.party.activeEffects.filter(({ spell }) => spell === 'maporfic')).toHaveLength(1)
    const { game: left } = perform(
      ready(now),
      { type: 'Flee' },
      { FleeSucceeds: [true], FleeCell: [0] },
      PLAIN,
    )
    expect(acs(left)).toEqual([-2, -2])
  })
  test('敵の命中と、敵への命中に効く', () => {
    const game = fighting([CASTER], { groups: [group(90)], using: PLAIN })
    const plain = perform(game, round(FIGHT), { ...then(1), MemberHits: [false] }, PLAIN).asked
    const guarded = perform(game, round(cast('porfic')), then(1), PLAIN).game
    const exposed = perform(ready(guarded), round(castAt('morlis')), then(1), PLAIN).game
    const later = perform(ready(exposed), round(FIGHT), { ...then(1), MemberHits: [false] }, PLAIN).asked
    const [before] = askedFor(plain, 'MemberHits')
    expect(askedFor(later, 'MemberHits')[0]).toBeCloseTo((before ?? NaN) + 3 / 20)
    expect(askedFor(later, 'MonsterHits')[0]).toBeCloseTo((askedFor(plain, 'MonsterHits')[0] ?? NaN) - 4 / 20)
  })
  test('グループへの効果は、前のグループが倒れて番号が変わっても、そのグループに付いたまま', () => {
    const game = fighting([CASTER], { groups: [group(1), group(90, ['Ok'], 'm2')], using: PLAIN })
    const eased = perform(game, round(castAt('dilto', 1)), { ...then(2) }, PLAIN).game
    const after = perform(
      ready(eased),
      round(castAt('halito')),
      { ...then(1), MonsterTarget: [0, 0], MonsterInitiative: [9, 9], SpellAmount: [8] },
      PLAIN,
    ).game
    expect(after.combat?.line).toEqual([{ monsterParty: FOE, group: 0, acChange: 2 }])
  })
})

describe('回復と治療', () => {
  const heal = (spell: string, change: Partial<Character>, extra: Answers = {}) => {
    const game = fighting([CASTER, change], { groups: [group(9)], using: PLAIN })
    const able = change.status === undefined || change.status === 'Ok'
    const actions = able ? [castOn(spell, 2), DEFEND] : [castOn(spell, 2)]
    return perform(game, round(...actions), { ...then(1, 2), ...extra }, PLAIN).game.roster[1]
  }
  test('DIOS は上限を超えない', () => {
    expect(heal('dios', { hp: 45 }, { SpellAmount: [8] })?.hp).toBe(50)
    expect(heal('dios', { hp: 20 }, { SpellAmount: [8] })?.hp).toBe(28)
  })
  test('DIALKO は麻痺を、LATUMOFIS は毒を治す', () => {
    expect(heal('dialko', { status: 'Paralyzed' })?.status).toBe('Ok')
    expect(heal('dialko', { status: 'Petrified' }, seen(1))?.status).toBe('Petrified')
    expect(heal('latumofis', { poisoned: true })).toMatchObject({ poisoned: false, hp: 50 })
  })
  test('MADI は、HP を全て回復し、石化も毒も治す', () => {
    expect(heal('madi', { status: 'Petrified', poisoned: true, hp: 3 })).toMatchObject({
      ...{ status: 'Ok', poisoned: false, hp: 50 },
    })
  })
})

describe('敵の呪文', () => {
  const caster = (mage: number, priest = 0, change = {}) =>
    withFoe({ mageSpells: mage, priestSpells: priest, ...change })
  const casts = (extra: Answers): Answers => ({
    FoeCasts: [true],
    MonsterInitiative: [9],
    FoeTires: [false],
    ...extra,
  })
  test('MAGE の呪文は、レベルを下げてから2つの中から選ぶ。グループの呪文は全員に当たり、耐性で防ぐと半分になる', () => {
    const using = caster(4)
    const game = fighting([{}, { class: 'Priest', level: 10 }], { groups: [group(9)], using })
    const { game: after, asked } = perform(
      game,
      round(DEFEND, DEFEND),
      casts({
        FoeSpellLower: [true, false],
        FoeSpellFavored: [true],
        SpellResisted: [false, true],
        SpellAmount: [1, 2, 2, 3, 3, 3],
        ...seen(2),
      }),
      using,
    )
    // MOLITO は 3d6。5 と、9 の半分
    expect(hpsOf(after)).toEqual([45, 45])
    expect(askedFor(asked, 'FoeCasts')).toEqual([0.75])
    // FIGHTER 5 ＋ レベル 1、PRIEST 30 ＋ レベル 10
    expect(askedFor(asked, 'SpellResisted')).toEqual([0.06, 0.4])
    expect(askedFor(asked, 'FoeTires')[0]).toBeCloseTo(1 / 3)
  })
  test('属性を防ぐ品は、同じ属性の呪文を半分にする', () => {
    const using = caster(1)
    const game = fighting([holding('rod-of-flame')], { groups: [group(9)], using })
    const { game: after } = perform(
      game,
      round(DEFEND),
      casts({
        FoeSpellFavored: [false],
        FoeSpellTarget: [0],
        SpellResisted: [false],
        SpellAmount: [7],
        ...seen(),
      }),
      using,
    )
    expect(hpsOf(after)).toEqual([46])
  })
  test('KATINO: 耐性か、レベル × 20% のどちらかで防ぐ。防げなければ眠る', () => {
    const using = caster(1)
    const game = fighting([{}, { level: 2 }, {}], { groups: [group(9)], using })
    const { game: after, asked } = perform(
      game,
      round(DEFEND, DEFEND, DEFEND),
      casts({
        FoeSpellFavored: [true],
        SpellResisted: [true, false, false],
        Withstands: [true, false],
        ...seen(2),
      }),
      using,
    )
    expect(after.roster.map(({ status }) => status)).toEqual(['Ok', 'Ok', 'Asleep'])
    expect(askedFor(asked, 'Withstands')).toEqual([0.4, 0.2])
  })
  test('MONTINO で黙らされた者は、そのラウンドの呪文が声にならない。MP は減る', () => {
    const using = caster(0, 2)
    const game = fighting([CASTER], { groups: [group(9)], using })
    const { game: after, events } = perform(
      game,
      round(castAt('halito')),
      {
        ...casts({ SpellResisted: [false], Withstands: [false], ...seen() }),
        MemberInitiative: [9],
        MonsterInitiative: [2],
      },
      using,
    )
    expect(typesOf(events)).toEqual(['FoeSpellCast', 'Silenced', 'SpellCast', 'SpellInaudible'])
    expect(after.roster[0]).toMatchObject({ silenced: true, mp: { Mage: [2, 3, 3, 3, 3, 3, 3] } })
    const later = wait(after, { VoiceReturns: [true] }, using)
    expect(later.game.roster[0]?.silenced).toBe(false)
    expect(typesOf(later.events)).toEqual(['VoiceReturned'])
  })
  test('黙っている敵も唱えようとするが、声にならない。REQ-207: 沈黙は確率で解ける', () => {
    const using = caster(1)
    const silent = { ...group(9), members: [{ hp: 9, status: 'Ok' as const, silenced: true }] }
    const game = fighting([{}], { groups: [silent], using })
    const { game: after, events } = perform(
      game,
      round(DEFEND),
      casts({ FoeSpellFavored: [true], ...seen() }),
      using,
    )
    expect(typesOf(events)).toEqual(['FoeSpellCast', 'SpellInaudible'])
    const { game: later, asked } = wait(after, { VoiceReturnsToFoe: [true] }, using)
    expect(foesOf(later)?.[0]?.members[0]?.silenced).toBe(false)
    expect(askedFor(asked, 'VoiceReturnsToFoe')).toEqual([0.3])
  })
  test('唱えるうちに疲れると、使える呪文のレベルが下がり、なくなれば打撃になる', () => {
    const using = caster(1)
    const game = fighting([{}], { groups: [group(9)], using })
    const { game: tired } = perform(
      game,
      round(DEFEND),
      casts({
        FoeTires: [true],
        FoeSpellFavored: [false],
        FoeSpellTarget: [0],
        SpellResisted: [false],
        SpellAmount: [1],
        ...seen(),
      }),
      using,
    )
    expect(typesOf(perform(ready(tired), round(DEFEND), { ...miss, ...seen() }, using).events)).toEqual([
      'MonsterAttacked',
    ])
  })
  test('BADI で倒れることがある。1人を狙う呪文は、隠れている者を狙わない', () => {
    const using = caster(0, 5)
    const game = fighting([{ class: 'Thief' }, {}, {}], {
      ...{ groups: [group(9)], using, state: { hiddenCharacters: [1] } },
    })
    const {
      game: after,
      asked,
      events,
    } = perform(
      game,
      round(DEFEND, DEFEND, DEFEND),
      casts({
        FoeSpellFavored: [false],
        FoeSpellTarget: [0],
        SpellResisted: [false],
        Withstands: [false],
        Spotted: [false],
        ...seen(2),
      }),
      using,
    )
    expect(askedFor(asked, 'FoeSpellTarget')).toEqual([2])
    expect(after.roster[1]).toMatchObject({ status: 'Dead', hp: 0 })
    expect(typesOf(events)).toEqual(['FoeSpellCast', 'HeartStopped', 'Died'])
  })
})
