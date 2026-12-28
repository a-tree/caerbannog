import { describe, expect, test } from 'vitest'
import type { CombatAction } from '../../src/domain/combat.ts'
import type { CombatState, Game } from '../../src/domain/game.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import type { Tables } from '../../src/domain/tables.ts'
import { execute, type Command } from '../../src/domain/turn.ts'
import type { Character, MonsterParty } from '../../src/generated/save-data.ts'
import type { Monsters } from '../../src/generated/t09-monsters.ts'
import { character } from '../schema/sample.ts'
import { freeze, noDungeon, queuedDice, rules, tables, withoutBoundary } from './games.ts'
import { floorOf, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// クラスごとの戦闘の行動: 隠れる、バックスタブ、かばう、解呪（REQ-133〜135, 148, 151〜153, 160）

type Answers = Parameters<typeof queuedDice>[0]
type Row = Monsters['monsters'][number]
type Group = MonsterParty['groups'][number]
const FOE = 1600

/** m1 の性質だけを変えた表。レベル1、AC 10 から始める */
const withFoe = (change: Partial<Row> = {}): Tables => ({
  ...tables,
  monsters: {
    ...tables.monsters,
    monsters: tables.monsters.monsters.map((row) =>
      row.id === 'm1' ? { ...row, ac: 10, hp: { count: 1, sides: 8, bonus: 0 }, ...change } : row,
    ),
  },
})
const PLAIN = withFoe()
const group = (hp: number, ...statuses: Group['members'][number]['status'][]): Group => ({
  ...{ monsterId: 'm1', identified: true },
  members: statuses.map((status) => ({ hp, status, silenced: false })),
})
const HERO: Partial<Character> = {
  ...{ race: 'Human', class: 'Fighter', alignment: 'Neutral', level: 1, xp: 0, hp: 20, maxHp: 20 },
  ...{ inventory: [], status: 'Ok', poisoned: false },
  attributes: { strength: 10, iq: 8, piety: 5, vitality: 10, agility: 10, luck: 10 },
}
const THIEF = { class: 'Thief' } as const
const NINJA = { class: 'Ninja', alignment: 'Evil' } as const
const seen = (count: number): Answers => ({ Identifies: Array.from({ length: count }, () => false) })
const wielding = (definitionId: string): Partial<Character> => ({
  inventory: [{ item: { id: 1700, definitionId, quantity: 1, curseKnown: false }, equipped: true }],
})

function perform(game: Game, command: Command, answers: Answers, using = PLAIN, limits = rules) {
  const { dice, asked, unused } = queuedDice(answers)
  const data = { rules: limits, tables: using }
  const context = { ...data, dice, createDungeon: () => game.dungeon ?? noDungeon() }
  const result = execute(freeze(game), command, context)
  if (result.type === 'Rejected') throw new Error(`拒否された: ${result.reason}`)
  if (result.game.mode !== 'Town') expect(findViolations(result.game, data)).toEqual([])
  expect(unused()).toBe(0)
  return { ...withoutBoundary(result), asked }
}
/** 並び順に 1, 2, … の者と、右隣の敵との戦闘 */
function fighting(
  members: readonly Partial<Character>[],
  { groups = [group(8, 'Ok')], state = {} }: { groups?: Group[]; state?: Partial<CombatState> } = {},
  using = PLAIN,
): Game {
  const edit = ({ save, first, floor }: Parts) => {
    members.forEach((change, i) => {
      if (i === 0) Object.assign(first, HERO, change)
      else {
        save.roster.push({ ...character(i + 1, `${i + 1}人目`), ...HERO, ...change })
        save.party.members.push(i + 1)
      }
    })
    floor.monsters = [
      {
        ...{ id: FOE, x: 4, y: 2, letter: 'a', mode: 'Hostile', friendly: false, boss: false },
        ...{ lostSightTurns: 0, dazed: false, groups },
      },
    ]
  }
  const rows = ['--------', '|<>....|', '|..@...|', '|......|', '--------']
  const { game } = walkIn(rows, edit, { scenario: scenarioWithMonsters() })
  const able = game.roster.filter(({ status }) => status === 'Ok').length
  const met = perform(game, { type: 'Move', direction: 'Right', pickUp: true }, seen(able), using).game
  if (!met.combat) throw new Error('戦闘になっていない')
  return { ...met, combat: { ...met.combat, ...state } }
}
const target = (at = 0) => ({ monsterParty: FOE, group: at })
const HIDE: CombatAction = { type: 'Hide' }
const DEFEND: CombatAction = { type: 'Defend' }
const stab = (at = 0): CombatAction => ({ type: 'Backstab', target: target(at) })
const cover = (ally: number): CombatAction => ({ type: 'Cover', ally })
const dispel = (at = 0): CombatAction => ({ type: 'Dispel', target: target(at) })
/** 並び順に、1人ずつの行動 */
const round = (...actions: CombatAction[]): Command => ({
  type: 'ResolveRound',
  actions: actions.map((action, i) => ({ character: i + 1, action })),
})
const reasonOf = (game: Game, command: Command, using = PLAIN) => {
  const context = { dice: queuedDice({}).dice, rules, tables: using, createDungeon: noDungeon }
  const result = execute(freeze(game), command, context)
  return result.type === 'Rejected' ? result.reason : undefined
}
const askedFor = (asked: readonly [string, ...number[]][], wanted: string) =>
  asked.filter(([kind]) => kind === wanted).map(([, value]) => value)
const typesOf = (events: readonly { type: string }[]) => events.map(({ type }) => type)
const foesOf = (game: Game) => floorOf(game).monsters[0]?.groups
const hidden = (...ids: number[]) => ({ state: { hiddenCharacters: ids } })
/** 敵1体が、狙える者のうち at 番目の者を、order の順番で狙う */
const aiming = (at = 0, order = 9): Answers => ({ MonsterTarget: [at], MonsterInitiative: [order] })
const miss: Answers = { MonsterHits: [false] }

describe('REQ-133: 隠れる', () => {
  test('成功すると隠れる。その後に順番の来た敵の打撃は、相手を見失う', () => {
    const { game, events } = perform(fighting([THIEF]), round(HIDE), {
      ...{ MemberInitiative: [0], Hides: [true], ...aiming(), ...seen(1) },
    })
    expect(game.combat).toMatchObject({ hiddenCharacters: [1], exposedCharacters: [] })
    expect(typesOf(events)).toEqual(['Hid', 'TargetLost'])
    expect(game.roster[0]?.hp).toBe(20)
  })
  test('隠れる前に順番の来た敵の打撃は、受ける', () => {
    const { events } = perform(fighting([THIEF]), round(HIDE), {
      ...{ MemberInitiative: [9], Hides: [true], ...aiming(0, 2), ...miss, ...seen(1) },
    })
    expect(typesOf(events)).toEqual(['MonsterAttacked', 'Hid'])
  })
  test('失敗すると、隠れられずに狙われる', () => {
    const { game, events } = perform(fighting([THIEF]), round(HIDE), {
      ...{ MemberInitiative: [0], Hides: [false], ...aiming(), ...miss, ...seen(1) },
    })
    expect(game.combat?.hiddenCharacters).toEqual([])
    expect(typesOf(events)).toEqual(['HideFailed', 'MonsterAttacked'])
  })
  const agile = (agility: number) => ({
    attributes: { strength: 10, iq: 8, piety: 5, vitality: 10, agility, luck: 10 },
  })
  test.each<[string, Partial<Character>, number, number]>([
    ['レベル1・素早さ15 の THIEF と、レベル1の敵', { ...THIEF, ...agile(15) }, 1, 0.66],
    ['NINJA は 15% 高い', { ...NINJA, ...agile(15) }, 1, 0.81],
    ['レベルと、素早さの低さと、強い敵', { ...THIEF, level: 5, ...agile(8) }, 10, 0.39],
    ['下限', { ...THIEF, ...agile(3) }, 40, 0.05],
    ['上限', { ...NINJA, level: 20, ...agile(18) }, 1, 0.95],
  ])('確率: %s', (_name, who, foeLevel, expected) => {
    const using = withFoe({ hp: { count: foeLevel, sides: 8, bonus: 0 } })
    const { asked } = perform(
      fighting([who], {}, using),
      round(HIDE),
      { MemberInitiative: [5], Hides: [true], ...aiming(), ...seen(1) },
      using,
    )
    expect(askedFor(asked, 'Hides')[0]).toBeCloseTo(expected)
  })
  test('確率に使うのは、まだ倒れていない、最も強い敵のレベル', () => {
    const [weak, strong] = [1, 10].map((count) => ({ count, sides: 8, bonus: 0 }))
    const using: Tables = {
      ...tables,
      monsters: {
        ...tables.monsters,
        monsters: tables.monsters.monsters.map((row) => {
          const hp = row.id === 'm1' ? weak : row.id === 'm2' ? strong : undefined
          return hp ? { ...row, ac: 10, hp } : row
        }),
      },
    }
    const groups = [group(8, 'Asleep'), { ...group(2, 'Asleep'), monsterId: 'm2' }]
    const start = fighting([{}, THIEF], { groups }, using)
    const both = perform(
      start,
      round(DEFEND, HIDE),
      { MemberInitiative: [0], Hides: [false], ...seen(2) },
      using,
    )
    expect(askedFor(both.asked, 'Hides')[0]).toBeCloseTo(0.33)
    const slain = perform(
      start,
      round({ type: 'Fight', target: target(1) }, HIDE),
      {
        ...{ MemberInitiative: [0, 5], MemberHits: [true], MemberDamage: [1, 1] },
        ...{ Hides: [false], ...seen(2) },
      },
      using,
    )
    expect(askedFor(slain.asked, 'Hides')[0]).toBeCloseTo(0.51)
  })
  test('THIEF と NINJA だけが選べ、すでに隠れていれば選べない', () => {
    expect(reasonOf(fighting([{}]), round(HIDE))).toBe('WrongClass')
    expect(reasonOf(fighting([THIEF], hidden(1)), round(HIDE))).toBe('AlreadyHidden')
  })
  test('後列からでも隠れられる', () => {
    const { game } = perform(fighting([{}, {}, {}, THIEF]), round(DEFEND, DEFEND, DEFEND, HIDE), {
      ...{ MemberInitiative: [0], Hides: [true], ...aiming(), ...miss, ...seen(4) },
    })
    expect(game.combat?.hiddenCharacters).toEqual([4])
  })
})

describe('REQ-202: 隠れている者は狙われず、見つかると狙われる', () => {
  test('敵は、隠れていない前列だけを狙う。後列が前に出ることはない', () => {
    const { asked, game } = perform(
      fighting([THIEF, {}, {}, {}], hidden(1)),
      round(DEFEND, DEFEND, DEFEND, DEFEND),
      { ...aiming(0), ...miss, Spotted: [false], ...seen(4) },
    )
    expect(askedFor(asked, 'MonsterTarget')).toEqual([2])
    expect(game.combat?.hiddenCharacters).toEqual([1])
  })
  test('前列の全員が隠れていれば、敵は誰も狙えない', () => {
    const { events } = perform(fighting([THIEF], hidden(1)), round(DEFEND), {
      ...{ Spotted: [false], ...seen(1) },
    })
    expect(events).toEqual([])
  })
  test('見つかる確率は、隠れるのに失敗する確率の半分', () => {
    const { asked, game, events } = perform(fighting([THIEF], hidden(1)), round(DEFEND), {
      ...{ Spotted: [true], ...seen(1) },
    })
    // 隠れるのに成功する確率は 50 ＋ 3 − 2 = 51%
    expect(askedFor(asked, 'Spotted')[0]).toBeCloseTo(0.245)
    expect(game.combat).toMatchObject({ hiddenCharacters: [], exposedCharacters: [1] })
    expect(typesOf(events)).toEqual(['HiderSpotted'])
  })
  test('行動可能な敵がいなければ、見つからない', () => {
    const sleeping = fighting([THIEF], { groups: [group(8, 'Asleep')], ...hidden(1) })
    expect(perform(sleeping, round(DEFEND), seen(1)).game.combat?.hiddenCharacters).toEqual([1])
  })
  test('先に倒れた敵は、行動可能な敵に数えない', () => {
    const start = fighting([{}, THIEF], { groups: [group(2, 'Ok'), group(8, 'Asleep')], ...hidden(2) })
    const { game } = perform(start, round({ type: 'Fight', target: target() }, DEFEND), {
      ...{ MemberInitiative: [0], MemberHits: [true], MemberDamage: [1, 1], ...aiming(), ...seen(2) },
    })
    expect(game.combat?.hiddenCharacters).toEqual([2])
  })
  test('見つかった直後に毒で死亡したら、もう狙われない', () => {
    const start = fighting([{}, { ...THIEF, hp: 1, poisoned: true }], hidden(2))
    const { game } = perform(start, round(DEFEND, DEFEND), {
      ...{ ...aiming(), ...miss, Spotted: [true], ...seen(1) },
    })
    expect(game.roster[1]?.status).toBe('Dead')
    expect(game.combat?.exposedCharacters).toEqual([])
  })
  test('見つかった者は、次のラウンドだけ、後列でも狙われる', () => {
    const exposed = { state: { exposedCharacters: [4] } }
    const rest = round(DEFEND, DEFEND, DEFEND, DEFEND)
    const { asked, game } = perform(fighting([{}, {}, {}, THIEF], exposed), rest, {
      ...{ ...aiming(3), ...miss, ...seen(4) },
    })
    expect(askedFor(asked, 'MonsterTarget')).toEqual([4])
    expect(game.combat?.exposedCharacters).toEqual([])
  })
  test('前列で見つかっても、2回は数えない', () => {
    const exposed = { state: { exposedCharacters: [1] } }
    const { asked } = perform(fighting([THIEF, {}], exposed), round(DEFEND, DEFEND), {
      ...{ ...aiming(), ...miss, ...seen(2) },
    })
    expect(askedFor(asked, 'MonsterTarget')).toEqual([2])
  })
  test('REQ-160: 毒で死亡したら、隠れている状態を解く。眠っても解けない', () => {
    const dying = { ...THIEF, hp: 1, poisoned: true }
    const { game } = perform(fighting([{}, dying], hidden(2)), round(DEFEND, DEFEND), {
      ...{ ...aiming(), ...miss, Spotted: [false], ...seen(1) },
    })
    expect(game.combat).toMatchObject({ hiddenCharacters: [], exposedCharacters: [] })
    const start = fighting([{}, THIEF], hidden(2))
    const roster = start.roster.map((c) => (c.id === 2 ? { ...c, status: 'Asleep' as const } : c))
    const { game: after } = perform({ ...start, roster }, round(DEFEND), {
      ...{ ...aiming(), ...miss, Spotted: [false], ...seen(1) },
    })
    expect(after.combat?.hiddenCharacters).toEqual([2])
  })
  test('逃走に失敗したラウンドでも、隠れたままでいられる', () => {
    const { game } = perform(
      fighting([THIEF], hidden(1)),
      { type: 'Flee' },
      {
        ...{ FleeSucceeds: [false], Spotted: [false], ...seen(1) },
      },
    )
    expect(game.combat?.hiddenCharacters).toEqual([1])
  })
})

describe('REQ-134, 135: バックスタブ', () => {
  const hit: Answers = { MemberInitiative: [0], MemberHits: [true], MemberDamage: [1, 2] }
  test('THIEF は命中 ＋4、ダメージ2倍。当たると姿を現す', () => {
    const start = fighting([THIEF], { groups: [group(8, 'Ok')], ...hidden(1) }, withFoe({ ac: 0 }))
    const { game, events, asked } = perform(start, round(stab()), { ...hit, ...seen(1) }, withFoe({ ac: 0 }))
    // 必要な値は 21 − 0 − (0 ＋ 4) − 3 = 14。なので 6/20
    expect(askedFor(asked, 'MemberHits')[0]).toBeCloseTo(0.3)
    expect(foesOf(game)?.[0]?.members[0]?.hp).toBe(2)
    expect(typesOf(events)).toEqual(['Backstabbed', 'MemberAttacked'])
    expect(events[1]).toMatchObject({ damage: 6 })
    expect(game.combat).toMatchObject({ hiddenCharacters: [], exposedCharacters: [1] })
  })
  test('NINJA は命中 ＋6、ダメージ3倍。眠っている敵なら、さらに2倍。回数はそのまま', () => {
    const using = withFoe({ ac: 0 })
    const start = fighting([NINJA], { groups: [group(99, 'Asleep')], ...hidden(1) }, using)
    const { events, asked } = perform(
      start,
      round(stab()),
      {
        ...{ MemberInitiative: [0], MemberHits: [true, true], MemberDamage: [1, 1, 1, 1] },
        ...{ MemberBeheads: [false], ...seen(1) },
      },
      using,
    )
    // 必要な値は 21 − 0 − (2 ＋ 6) − 3 = 10。なので 10/20
    expect(askedFor(asked, 'MemberHits')).toEqual([0.5, 0.5])
    expect(events[1]).toMatchObject({ hits: 2, damage: 4 * 3 * 2 })
  })
  test('種類への2倍も、掛け合わせる', () => {
    const using = withFoe({ kind: 'Mage' })
    const armed = { ...THIEF, ...wielding('mage-masher') }
    const { events } = perform(
      fighting([armed], { groups: [group(99, 'Asleep')], ...hidden(1) }, using),
      round(stab()),
      { MemberInitiative: [0], MemberHits: [true, false], MemberDamage: [3], ...seen(1) },
      using,
    )
    // (3 ＋ 1) に、バックスタブ、眠っている敵、種類への倍率
    expect(events[1]).toMatchObject({ hits: 1, damage: 4 * 2 * 2 * 2 })
  })
  test('外れても姿を現す', () => {
    const { game } = perform(fighting([THIEF], hidden(1)), round(stab()), {
      ...{ MemberInitiative: [0], MemberHits: [false], ...seen(1) },
    })
    expect(game.combat).toMatchObject({ hiddenCharacters: [], exposedCharacters: [1] })
  })
  test('狙ったグループが先に全滅したら、隠れたままでいる', () => {
    const start = fighting([{}, THIEF], {
      groups: [group(2, 'Asleep'), group(8, 'Asleep')],
      ...hidden(2),
    })
    const { game, events } = perform(start, round({ type: 'Fight', target: target() }, stab()), {
      ...{ MemberInitiative: [0, 5], MemberHits: [true], MemberDamage: [1, 1], ...seen(2) },
    })
    expect(typesOf(events)).toEqual(['MemberAttacked', 'TargetGone'])
    expect(game.combat).toMatchObject({ hiddenCharacters: [2], exposedCharacters: [] })
  })
  test('後列の素手でも、最後のグループに届く', () => {
    const groups = [1, 2, 3, 4].map(() => group(8, 'Asleep'))
    const start = fighting([{}, {}, {}, THIEF], { groups, ...hidden(4) })
    const { game } = perform(start, round(DEFEND, DEFEND, DEFEND, stab(3)), { ...hit, ...seen(4) })
    expect(foesOf(game)).toHaveLength(3)
  })
  test('REQ-259: 後列から短刀で襲っても、投擲の命中とダメージにはならない', () => {
    const chanceWith = (id: string) => {
      const start = fighting([{}, {}, {}, { ...THIEF, ...wielding(id) }], {
        groups: [group(30, 'Asleep')],
        ...hidden(4),
      })
      const { asked, events } = perform(start, round(DEFEND, DEFEND, DEFEND, stab()), {
        ...{ MemberInitiative: [0], MemberHits: [true], MemberDamage: [1] },
        ...seen(4),
      })
      // 眠っている相手に2倍、バックスタブで2倍
      expect(events).toContainEqual(expect.objectContaining({ type: 'MemberAttacked', damage: 4 }))
      return askedFor(asked, 'MemberHits')[0] ?? 0
    }
    // 命中は短刀が +1、短剣が +3。投擲の命中なら、短刀の方が当たりやすくなる
    expect(chanceWith('short-sword') - chanceWith('dagger')).toBeCloseTo(2 / 20)
  })
  test('隠れていないか、弾がないか、相手がいなければ拒否する。隠れている間は「戦う」を選べない', () => {
    expect(reasonOf(fighting([THIEF]), round(stab()))).toBe('NotHidden')
    expect(reasonOf(fighting([THIEF], hidden(1)), round(stab(1)))).toBe('NoTarget')
    const archer = { ...THIEF, ...wielding('thieves-bow') }
    expect(reasonOf(fighting([archer], hidden(1)), round(stab()))).toBe('NoAmmo')
    expect(reasonOf(fighting([THIEF], hidden(1)), round({ type: 'Fight', target: target() }))).toBe(
      'StillHidden',
    )
  })
  test('姿を現した同じラウンドには狙われない', () => {
    const { events } = perform(fighting([THIEF, {}], hidden(1)), round(stab(), DEFEND), {
      ...{ MemberInitiative: [0], MemberHits: [false], ...aiming(), ...miss, ...seen(2) },
    })
    expect(events.at(-1)).toMatchObject({ type: 'MonsterAttacked', character: 2 })
  })
})

describe('REQ-151〜153: かばう', () => {
  const bitten: Answers = { MonsterHits: [true], MonsterDamage: [4] }
  test('仲間への打撃を、最初から代わりに受ける。命中は FIGHTER の AC で判定する', () => {
    const using = withFoe({ attacks: [{ count: 1, sides: 8, bonus: 0 }] })
    const armored = { ...wielding('plate-mail') }
    const { game, events, asked } = perform(
      fighting([armored, {}], {}, using),
      round(cover(2), DEFEND),
      { ...aiming(1, 2), ...bitten, ...seen(2) },
      using,
    )
    const plate = tables.items.items.find(({ id }) => id === 'plate-mail')?.ac ?? 0
    // 必要な値は 20 − (10 − 鎧) − 1。防御している仲間の ＋2 は入らない
    expect(askedFor(asked, 'MonsterHits')[0]).toBeCloseTo((20 - (9 + plate)) / 20)
    expect(events[0]).toEqual({ type: 'Covered', character: 1, ally: 2 })
    expect(events[1]).toMatchObject({ type: 'MonsterAttacked', character: 1, damage: 4 })
    expect(game.roster.map(({ hp }) => hp)).toEqual([16, 20])
  })
  test('自分への打撃は、そのまま受ける', () => {
    const { events } = perform(fighting([{}, {}]), round(cover(2), DEFEND), {
      ...{ ...aiming(0), ...miss, ...seen(2) },
    })
    expect(events).toMatchObject([{ type: 'MonsterAttacked', character: 1 }])
  })
  test('REQ-152: かばった打撃を、さらに別の者にはかばわせない', () => {
    const { events } = perform(fighting([{}, {}, {}]), round(cover(2), cover(3), DEFEND), {
      ...{ ...aiming(2), ...miss, ...seen(3) },
    })
    expect(events).toMatchObject([
      { type: 'Covered', character: 2, ally: 3 },
      { type: 'MonsterAttacked', character: 2 },
    ])
  })
  test('2人が同じ仲間をかばったら、並び順が前の者が受ける', () => {
    const { events } = perform(fighting([{}, {}, {}]), round(cover(3), cover(3), DEFEND), {
      ...{ ...aiming(2), ...miss, ...seen(3) },
    })
    expect(events[0]).toEqual({ type: 'Covered', character: 1, ally: 3 })
  })
  test('REQ-153: 行動できなくなったら、その時点で終わる', () => {
    const using = withFoe({ attacks: [{ count: 1, sides: 8, bonus: 0 }] })
    const { game, events } = perform(
      fighting([{ hp: 3 }, {}], { groups: [group(8, 'Ok', 'Ok')] }, using),
      round(cover(2), DEFEND),
      {
        ...{ MonsterTarget: [1, 1], MonsterInitiative: [2, 3] },
        ...{ MonsterHits: [true, false], MonsterDamage: [4], ...seen(1) },
      },
      using,
    )
    expect(typesOf(events)).toEqual(['Covered', 'MonsterAttacked', 'Died', 'MonsterAttacked'])
    expect(events[3]).toMatchObject({ character: 2 })
    expect(game.roster[0]?.status).toBe('Dead')
  })
  test('隠れた仲間への打撃は無効になり、かばう者も受けない', () => {
    const { events } = perform(fighting([{}, THIEF]), round(cover(2), HIDE), {
      ...{ MemberInitiative: [0], Hides: [true], ...aiming(1), ...seen(2) },
    })
    expect(typesOf(events)).toEqual(['Hid', 'TargetLost'])
  })
  test('ダメージに倍率を掛け、端数を捨てる', () => {
    const using = withFoe({ attacks: [{ count: 1, sides: 8, bonus: 0 }] })
    const halved = { ...rules, combat: { ...rules.combat, coverDamageMultiplier: 0.5 } }
    const { game } = perform(
      fighting([{}, {}], {}, using),
      round(cover(2), DEFEND),
      { ...aiming(1), MonsterHits: [true], MonsterDamage: [5], ...seen(2) },
      using,
      halved,
    )
    expect(game.roster[0]?.hp).toBe(18)
  })
  test('種類への防御と、レベルの低下の回数は、かばう者で判定する', () => {
    const using = withFoe({
      ...{ kind: 'Undead', drain: 1, onHit: [], attacks: [{ count: 1, sides: 8, bonus: 0 }] },
    })
    const ring = { ...wielding('ring-pro-undead') }
    const warded = perform(
      fighting([ring, {}], {}, using),
      round(cover(2), DEFEND),
      { ...aiming(1), WardHolds: [true], ...seen(2) },
      using,
    )
    expect(warded.events).toMatchObject([{ type: 'Covered' }, { type: 'AttackWarded', character: 1 }])
    const drained = perform(
      fighting([{ level: 5 }, { level: 5 }], { state: { drained: [2] } }, using),
      round(cover(2), DEFEND),
      { ...aiming(1), ...bitten, ...seen(2) },
      using,
    )
    expect(drained.game.roster.map(({ level }) => level)).toEqual([4, 5])
    expect(drained.game.combat?.drained).toEqual([2, 1])
  })
  test('前列の FIGHTER だけが、生きている別の仲間を選べる', () => {
    expect(reasonOf(fighting([{}, THIEF]), round(DEFEND, cover(1)))).toBe('WrongClass')
    expect(reasonOf(fighting([{}, {}, {}, {}]), round(DEFEND, DEFEND, DEFEND, cover(1)))).toBe('NotInFront')
    expect(reasonOf(fighting([{}]), round(cover(1)))).toBe('SameCharacter')
    expect(reasonOf(fighting([{}]), round(cover(9)))).toBe('NotInParty')
    expect(reasonOf(fighting([{}, { status: 'Dead', hp: 0 }]), round(cover(2)))).toBe('AllyDead')
  })
})

describe('REQ-148: 解呪', () => {
  const PRIEST = { class: 'Priest', alignment: 'Good' } as const
  const undead = (level = 1) => withFoe({ kind: 'Undead', hp: { count: level, sides: 8, bonus: 0 } })
  const acting: Answers = { MemberInitiative: [0] }
  test.each<[string, Partial<Character>, number, number]>([
    ['PRIEST', { ...PRIEST, level: 4 }, 3, 0.4],
    ['BISHOP は 20% 低い', { class: 'Bishop', alignment: 'Good', level: 4 }, 3, 0.2],
    ['LORD は 40% 低い', { class: 'Lord', alignment: 'Good', level: 9 }, 3, 0.25],
    ['0% を下回らない', PRIEST, 10, 0],
    ['100% を上回らない', { ...PRIEST, level: 20 }, 1, 1],
  ])('確率: %s', (_name, who, foeLevel, expected) => {
    const using = undead(foeLevel)
    const { asked } = perform(
      fighting([who], { groups: [group(8, 'Asleep')] }, using),
      round(dispel()),
      { ...acting, Dispels: [false], ...seen(1) },
      using,
    )
    expect(askedFor(asked, 'Dispels')[0]).toBeCloseTo(expected)
  })
  test('グループの1体ごとに判定し、消した分の経験値は入らない', () => {
    const using = undead()
    const { game, events } = perform(
      fighting([PRIEST], { groups: [group(8, 'Asleep', 'Asleep', 'Asleep')] }, using),
      round(dispel()),
      { ...acting, Dispels: [true, false, true], ...seen(1) },
      using,
    )
    expect(foesOf(game)).toEqual([group(8, 'Asleep')])
    expect(events).toMatchObject([{ type: 'Dispelled', character: 1, count: 2 }])
    expect(game.combat?.xp).toBe(0)
  })
  test('先に倒れた敵は、判定にも数にも含めない', () => {
    const using = undead()
    const { events } = perform(
      fighting([{}, PRIEST], { groups: [group(2, 'Asleep', 'Asleep')] }, using),
      round({ type: 'Fight', target: target() }, dispel()),
      {
        ...{ MemberInitiative: [0, 5], MemberHits: [true], MemberDamage: [1, 1], Dispels: [false] },
        ...seen(2),
      },
      using,
    )
    expect(events.at(-1)).toMatchObject({ type: 'Dispelled', count: 0 })
  })
  test('全て消せば勝ち、経験値なしで宝箱が残る', () => {
    const { game, events } = perform(
      fighting([PRIEST], {}, undead()),
      round(dispel()),
      {
        ...{ ...acting, Dispels: [true], ...aiming() },
        ...{ ChestTrapKind: [0], ChestGold: [2, 3], ChestGoldMultiplier: [1], ChestHasItem: [false] },
      },
      undead(),
    )
    expect(game.mode).toBe('Exploration')
    expect(typesOf(events)).toEqual(['Dispelled', 'CombatWon', 'ChestLeft'])
    expect(floorOf(game).chests).toHaveLength(1)
  })
  test('アンデッドでなければ、効かない', () => {
    const { game, events } = perform(fighting([PRIEST], { groups: [group(8, 'Asleep')] }), round(dispel()), {
      ...acting,
      ...seen(1),
    })
    expect(events).toMatchObject([{ type: 'Dispelled', count: 0 }])
    expect(foesOf(game)).toEqual([group(8, 'Asleep')])
  })
  describe('ボスのいる組', () => {
    /** m1 はアンデッド、m2 は違う */
    const using = undead()
    const facingBoss = (groups: Group[], monsterId = 'm2') => {
      const start = fighting([PRIEST], { groups }, using)
      const { dungeon, scenario } = start
      if (!dungeon || !scenario) throw new Error('ダンジョンがない')
      const floors = dungeon.floors.map((floor) => ({
        ...floor,
        monsters: floor.monsters.map((party) => ({ ...party, boss: true, letter: 'R' })),
      }))
      const goal = { ...scenario.goal, boss: { monsterId, defeated: false } }
      return { ...start, dungeon: { ...dungeon, floors }, scenario: { ...scenario, goal } }
    }
    const lord = { ...group(8, 'Asleep'), monsterId: 'm2' }
    const answers = { ...acting, Dispels: [true] }
    test('手下のアンデッドは消せる。ボスが残っていれば、目的は果たしていない', () => {
      const { game } = perform(
        facingBoss([lord, group(8, 'Asleep')]),
        round(dispel(1)),
        { ...answers, ...seen(1) },
        using,
      )
      expect(foesOf(game)).toEqual([lord])
      expect(game.scenario?.status).toBe('Active')
    })
    test('ボス自身は、アンデッドでも消せない', () => {
      const boss = facingBoss([group(8, 'Asleep')], 'm1')
      const { game, events } = perform(boss, round(dispel()), { ...acting, ...seen(1) }, using)
      expect(events).toMatchObject([{ type: 'Dispelled', count: 0 }])
      expect(foesOf(game)).toEqual([group(8, 'Asleep')])
    })
    test('REQ-244: 手下を消しても、ボスが倒れていれば、目的は二度果たさない', () => {
      const reward = {
        ChestTrapKind: [0],
        ChestGold: [2, 3],
        ChestGoldMultiplier: [1],
        ChestHasItem: [false],
      }
      const facing = facingBoss([group(8, 'Asleep')])
      const { scenario, dungeon } = facing
      const goal = { ...scenario.goal, boss: { monsterId: 'm2', defeated: true } }
      const floors = dungeon.floors.map((floor) => ({
        ...floor,
        monsters: floor.monsters.map((party) => ({ ...party, boss: false })),
      }))
      const left = {
        ...facing,
        dungeon: { ...dungeon, floors },
        scenario: { ...scenario, status: 'GoalMet' as const, goal },
      }
      const { events } = perform(left, round(dispel()), { ...answers, ...reward }, using)
      expect(typesOf(events)).toEqual(['Dispelled', 'CombatWon', 'ChestLeft'])
    })
  })
  test('後列からも、どのグループにもできる。クラスとレベルが足りなければ拒否する', () => {
    const groups = [1, 2, 3, 4].map(() => group(8, 'Asleep'))
    const using = undead()
    const far = fighting([{}, {}, {}, PRIEST], { groups }, using)
    const { game } = perform(
      far,
      round(DEFEND, DEFEND, DEFEND, dispel(3)),
      { ...acting, Dispels: [true], ...seen(4) },
      using,
    )
    expect(foesOf(game)).toHaveLength(3)
    expect(reasonOf(fighting([{}]), round(dispel()))).toBe('WrongClass')
    const novice = (who: Partial<Character>) =>
      reasonOf(fighting([{ alignment: 'Good', ...who }]), round(dispel()))
    expect(novice({ class: 'Bishop', level: 3 })).toBe('LevelTooLow')
    expect(novice({ class: 'Lord', level: 8 })).toBe('LevelTooLow')
    expect(reasonOf(fighting([PRIEST]), round(dispel(1)))).toBe('NoTarget')
  })
})
