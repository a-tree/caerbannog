import { describe, expect, test } from 'vitest'
import type { CombatAction } from '../../src/domain/combat.ts'
import { groupsOf } from '../../src/domain/engagement.ts'
import type { CombatState, Game } from '../../src/domain/game.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import type { Tables } from '../../src/domain/tables.ts'
import { execute, type Command } from '../../src/domain/turn.ts'
import type { Character, MonsterParty } from '../../src/generated/save-data.ts'
import type { Monsters } from '../../src/generated/t09-monsters.ts'
import { character } from '../schema/sample.ts'
import { freeze, noDungeon, queuedDice, rules, tables, withParticipants } from './games.ts'
import { floorOf, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// 打撃のほかの、敵の行動: ブレス、仲間を呼ぶ、逃げ出す、グループの前進（REQ-203〜206）

type Answers = Parameters<typeof queuedDice>[0]
type Row = Monsters['monsters'][number]
type Group = MonsterParty['groups'][number]
type Status = Group['members'][number]['status']
const FOE = 1600

/** m1 の性質を変えた表。レベル1、AC 10 から始める。m2 には特別な行動がない */
const withFoe = (change: Partial<Row>): Tables => ({
  ...tables,
  monsters: {
    ...tables.monsters,
    monsters: tables.monsters.monsters.map((row) =>
      row.id === 'm1' ? { ...row, ac: 10, hp: { count: 1, sides: 8, bonus: 0 }, ...change } : row,
    ),
  },
})
const FIRE = withFoe({ breath: 'Fire' })
const CALLER = withFoe({ callsHelp: true })
const COWARD = withFoe({ flees: true })
const UNDEAD_COWARD = withFoe({ flees: true, kind: 'Undead' })

const group = (hp: number, statuses: readonly Status[] = ['Ok'], monsterId = 'm1'): Group => ({
  ...{ monsterId, identified: true },
  members: statuses.map((status) => ({ hp, status, silenced: false })),
})
const party = (x: number, y: number, id: number, groups: Group[]): MonsterParty => ({
  ...{ id, x, y, letter: 'a', mode: 'Hostile', friendly: false, boss: false },
  ...{ lostSightTurns: 0, dazed: false, groups },
})
const HERO: Partial<Character> = {
  ...{ race: 'Elf', class: 'Fighter', alignment: 'Neutral', level: 1, xp: 0, hp: 50, maxHp: 50 },
  ...{ inventory: [], status: 'Ok', poisoned: false },
  attributes: { strength: 10, iq: 8, piety: 5, vitality: 10, agility: 10, luck: 10 },
}
const holding = (definitionId: string, id = 1700): Partial<Character> => ({
  inventory: [{ item: { id, definitionId, quantity: 1, curseKnown: false }, equipped: false }],
})
const seen = (count = 1): Answers => ({ Identifies: Array.from({ length: count }, () => false) })

function perform(game: Game, command: Command, answers: Answers, using: Tables) {
  const { dice, asked, unused } = queuedDice(answers)
  const data = { rules, tables: using }
  const context = { ...data, dice, createDungeon: () => game.dungeon ?? noDungeon() }
  const result = execute(freeze(game), command, context)
  if (result.type === 'Rejected') throw new Error(`拒否された: ${result.reason}`)
  if (result.game.mode !== 'Town') expect(findViolations(result.game, data)).toEqual([])
  expect(unused()).toBe(0)
  return { ...result, asked }
}

interface Setting {
  readonly groups: Group[]
  readonly using: Tables
  /** 後から加わった、別の組 */
  readonly joined?: Group[]
  readonly state?: Partial<CombatState>
  readonly boss?: boolean
}
/** 並び順に 1, 2, … の者と、右隣の敵との戦闘 */
function fighting(
  members: readonly Partial<Character>[],
  { groups, using, joined, state = {}, boss = false }: Setting,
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
      { ...party(4, 2, FOE, groups), boss, ...(boss && { letter: rules.boss.letter }) },
      ...(joined ? [party(4, 1, FOE + 1, joined)] : []),
    ]
    if (boss && save.scenario) save.scenario.goal.boss = { monsterId: 'm2', defeated: false }
  }
  const rows = ['--------', '|<>....|', '|..@...|', '|......|', '--------']
  const { game } = walkIn(rows, edit, { scenario: scenarioWithMonsters() })
  const able = game.roster.filter(({ status }) => status === 'Ok').length
  const met = perform(game, { type: 'Move', direction: 'Right', pickUp: true }, seen(able), using).game
  const begun = joined ? withParticipants(met, [FOE, FOE + 1]) : met
  if (!begun.combat) throw new Error('戦闘になっていない')
  return { ...begun, combat: { ...begun.combat, ...state } }
}
const DEFEND: CombatAction = { type: 'Defend' }
const FIGHT: CombatAction = { type: 'Fight', target: { monsterParty: FOE, group: 0 } }
const DISPEL: CombatAction = { type: 'Dispel', target: { monsterParty: FOE, group: 0 } }
const round = (...actions: CombatAction[]): Command => ({
  type: 'ResolveRound',
  actions: actions.map((action, i) => ({ character: i + 1, action })),
})
const askedFor = (asked: readonly [string, ...number[]][], wanted: string) =>
  asked.filter(([kind]) => kind === wanted).map(([, value]) => value)
const typesOf = (events: readonly { type: string }[]) => events.map(({ type }) => type)
const foesOf = (game: Game) => floorOf(game).monsters[0]?.groups
const hpsOf = (game: Game) => game.roster.map(({ hp }) => hp)
const miss: Answers = { MonsterTarget: [0], MonsterInitiative: [9], MonsterHits: [false] }

describe('REQ-203: ブレス', () => {
  const breath = (...resisted: boolean[]): Answers => ({
    ...{ MonsterBreathes: [true], MonsterInitiative: [5], Resist: resisted },
  })
  test('全員が、吐いた者の今の HP の半分のダメージを受ける。耐性で防ぐと、端数を切り上げて半分になる', () => {
    const game = fighting([{}, {}, {}, {}], { groups: [group(31)], using: FIRE })
    const {
      game: after,
      events,
      asked,
    } = perform(
      game,
      round(DEFEND, DEFEND, DEFEND, DEFEND),
      { ...breath(false, true, false, false), ...seen(4) },
      FIRE,
    )
    // 31 ÷ 2 = 15。防御も、後列にいることも、効かない
    expect(hpsOf(after)).toEqual([35, 42, 35, 35])
    expect(events[0]).toMatchObject({ type: 'Breathed', element: 'Fire' })
    expect(askedFor(asked, 'MonsterBreathes')).toEqual([0.6])
    // 20 − レベル 1/5 − 運 10/6 = 19 → 1/20
    expect(askedFor(asked, 'Resist')[0]).toBeCloseTo(1 / 20)
  })
  test('属性を防ぐ品を持っていると、さらに半分になる。ほかの属性には効かない', () => {
    const game = fighting([holding('rod-of-flame'), holding('rod-of-flame', 1701)], {
      ...{ groups: [group(31)], using: FIRE },
    })
    const actions = round(DEFEND, DEFEND)
    const burnt = perform(game, actions, { ...breath(false, true), ...seen(2) }, FIRE)
    expect(hpsOf(burnt.game)).toEqual([42, 46])
    const cold = withFoe({ breath: 'Cold' })
    const frozen = perform(game, actions, { ...breath(false, true), ...seen(2) }, cold)
    expect(hpsOf(frozen.game)).toEqual([35, 42])
  })
  test.each(['Poison', 'Petrify', 'LevelDrain'] as const)('%s の息も、ダメージだけを与える', (element) => {
    const using = withFoe({ breath: element })
    const game = fighting([{ level: 5 }], { groups: [group(20)], using })
    const { game: after } = perform(game, round(DEFEND), { ...breath(false), ...seen() }, using)
    expect(after.roster[0]).toMatchObject({ hp: 40, status: 'Ok', poisoned: false, level: 5 })
  })
  test('吐かなければ、打撃を行う', () => {
    const game = fighting([{}], { groups: [group(20)], using: FIRE })
    const { events } = perform(game, round(DEFEND), { MonsterBreathes: [false], ...miss, ...seen() }, FIRE)
    expect(typesOf(events)).toEqual(['MonsterAttacked'])
  })
  test('隠れている者にも当たるが、隠れたままでいる', () => {
    const game = fighting([{ class: 'Thief' }], {
      ...{ groups: [group(20)], using: FIRE, state: { hiddenCharacters: [1] } },
    })
    const { game: after } = perform(
      game,
      round(DEFEND),
      { ...breath(false), Spotted: [false], ...seen() },
      FIRE,
    )
    expect(hpsOf(after)).toEqual([40])
    expect(after.combat).toMatchObject({ hiddenCharacters: [1], exposedCharacters: [] })
  })
  test('REQ-152: かばっても、かばわれた者にも当たる', () => {
    const game = fighting([{}, {}], { groups: [group(20)], using: FIRE })
    const cover: CombatAction = { type: 'Cover', ally: 2 }
    const { game: after } = perform(game, round(cover, DEFEND), { ...breath(false, false), ...seen(2) }, FIRE)
    expect(hpsOf(after)).toEqual([40, 40])
  })
  test('倒れた者を知らせる。死亡している者には当たらず、麻痺した者には当たる', () => {
    const game = fighting([{}, { hp: 5 }, { hp: 0, status: 'Dead' }, { status: 'Paralyzed' }], {
      ...{ groups: [group(20)], using: FIRE },
    })
    const { game: after, events } = perform(
      game,
      round(DEFEND, DEFEND),
      { ...breath(false, false, false), ...seen(1) },
      FIRE,
    )
    expect(hpsOf(after)).toEqual([40, 0, 0, 40])
    expect(events).toMatchObject([
      { type: 'Breathed', damages: [{ character: 1 }, { character: 2 }, { character: 4 }] },
      { type: 'Died', character: 2 },
    ])
  })
  test('HP が 1 なら、誰も傷つかない', () => {
    const game = fighting([{}], { groups: [group(1)], using: FIRE })
    const { game: after, events } = perform(game, round(DEFEND), { ...breath(true), ...seen() }, FIRE)
    expect(hpsOf(after)).toEqual([50])
    expect(events).toMatchObject([{ type: 'Breathed', damages: [] }])
  })
  test('REQ-91: 順番が来る前に倒されたら、吐けない。傷つけば、弱くなる', () => {
    const strike = (hp: number, damage: number[]) =>
      perform(
        fighting([{}], { groups: [group(hp), group(9, ['Paralyzed'], 'm2')], using: FIRE }),
        round(FIGHT),
        {
          ...{ MemberInitiative: [0], MemberHits: [true], MemberDamage: damage, MonsterBreathes: [true] },
          ...{ MonsterInitiative: [9], Resist: hp > 4 ? [false] : [], ...seen() },
        },
        FIRE,
      )
    expect(typesOf(strike(4, [2, 2]).events)).toEqual(['MemberAttacked'])
    expect(hpsOf(strike(24, [2, 2]).game)).toEqual([40])
  })
  test('全滅することもある', () => {
    const game = fighting([{ hp: 5 }], { groups: [group(20)], using: FIRE })
    const { game: after, events } = perform(
      game,
      round(DEFEND),
      { MonsterBreathes: [true], MonsterInitiative: [5], Resist: [false] },
      FIRE,
    )
    expect(after.mode).toBe('Town')
    expect(typesOf(events)).toContain('PartyWiped')
  })
})

describe('REQ-204: 仲間を呼ぶ', () => {
  test('来た者は、グループの後ろに加わり、次のラウンドから行動する', () => {
    const game = fighting([{}], { groups: [group(5)], using: CALLER })
    const {
      game: after,
      events,
      asked,
    } = perform(
      game,
      round(DEFEND),
      { MonsterCalls: [true], MonsterInitiative: [5], HelpComes: [true], MonsterHp: [7], ...seen() },
      CALLER,
    )
    expect(foesOf(after)?.[0]?.members).toEqual([
      { hp: 5, status: 'Ok', silenced: false },
      { hp: 7, status: 'Ok', silenced: false },
    ])
    expect(events).toMatchObject([{ type: 'CalledHelp', came: true }])
    expect(askedFor(asked, 'MonsterCalls')).toEqual([0.75])
    expect(askedFor(asked, 'HelpComes')[0]).toBeCloseTo(0.05)
  })
  test('沈黙した者に呼ばれた者も、沈黙している', () => {
    const calling = group(1, ['Ok', 'Paralyzed', 'Paralyzed', 'Paralyzed'])
    const groups = [{ ...calling, members: calling.members.map((m) => ({ ...m, silenced: true })) }]
    const { game } = perform(
      fighting([{}], { groups, using: CALLER }),
      round(DEFEND),
      { MonsterCalls: [true], MonsterInitiative: [5], HelpComes: [true], MonsterHp: [7], ...seen() },
      CALLER,
    )
    expect(foesOf(game)?.[0]?.members.at(-1)).toEqual({ hp: 7, status: 'Ok', silenced: true })
  })
  test('来る確率は、レベルごとに 5% 高い。来ないこともある', () => {
    const using = withFoe({ callsHelp: true, hp: { count: 11, sides: 8, bonus: 0 } })
    const game = fighting([{}], { groups: [group(5)], using })
    const answers = { MonsterCalls: [true], MonsterInitiative: [5], HelpComes: [false], ...seen() }
    const { game: after, events, asked } = perform(game, round(DEFEND), answers, using)
    expect(foesOf(after)?.[0]?.members).toHaveLength(1)
    expect(events).toMatchObject([{ type: 'CalledHelp', came: false }])
    expect(askedFor(asked, 'HelpComes')[0]).toBeCloseTo(0.55)
  })
  test('生きている者が5体以上のグループは、呼ばない', () => {
    const five: Status[] = ['Ok', 'Paralyzed', 'Paralyzed', 'Paralyzed', 'Paralyzed']
    const game = fighting([{}], { groups: [group(5, five)], using: CALLER })
    const { asked } = perform(game, round(DEFEND), { ...miss, ...seen() }, CALLER)
    expect(askedFor(asked, 'MonsterCalls')).toEqual([])
  })
  test('呼ばれて9体になったら、それ以上は来ない', () => {
    const limited: Tables = {
      ...CALLER,
      combat: { ...CALLER.combat, callHelp: { ...CALLER.combat.callHelp, maxCount: 3 } },
    }
    const game = fighting([{}], { groups: [group(5, ['Ok', 'Ok'])], using: limited })
    const { game: after, events } = perform(
      game,
      round(DEFEND),
      {
        ...{ MonsterCalls: [true, true], MonsterInitiative: [5, 6], HelpComes: [true], MonsterHp: [7] },
        ...seen(),
      },
      limited,
    )
    expect(CALLER.combat.callHelp.maxCount).toBe(9)
    expect(foesOf(after)?.[0]?.members).toHaveLength(3)
    expect(events).toMatchObject([{ came: true }, { came: false }])
  })
})

describe('打撃のほかの行動を選ぶ順', () => {
  const all = withFoe({ breath: 'Fire', callsHelp: true, flees: true })
  const kinds = ['MonsterBreathes', 'MonsterCalls', 'MonsterRunsAway']
  const choosing = (answers: Answers) => {
    const game = fighting([{ level: 9 }], { groups: [group(5)], using: all })
    const { asked } = perform(game, round(DEFEND), { ...answers, ...seen() }, all)
    return asked.map(([kind]) => kind).filter((kind) => kinds.includes(kind))
  }
  test('ブレス、仲間を呼ぶ、逃げ出すの順に判定し、決まったら残りは判定しない', () => {
    const order = { MonsterInitiative: [5] }
    expect(choosing({ ...order, MonsterBreathes: [true], Resist: [false] })).toEqual(kinds.slice(0, 1))
    expect(
      choosing({ ...order, MonsterBreathes: [false], MonsterCalls: [true], HelpComes: [false] }),
    ).toEqual(kinds.slice(0, 2))
    expect(
      choosing({ ...miss, MonsterBreathes: [false], MonsterCalls: [false], MonsterRunsAway: [false] }),
    ).toEqual(kinds)
  })
})

describe('REQ-205: 逃げ出す', () => {
  const flee: Answers = { MonsterRunsAway: [true], MonsterInitiative: [5] }
  const xp = COWARD.monsters.monsters.find(({ id }) => id === 'm1')?.xp ?? 0

  test('味方のレベルの合計が上回るときだけ、逃げ出す', () => {
    const even = perform(
      fighting([{}], { groups: [group(5)], using: COWARD }),
      round(DEFEND),
      { ...miss, ...seen() },
      COWARD,
    )
    expect(askedFor(even.asked, 'MonsterRunsAway')).toEqual([])
    const strong = fighting([{ level: 3 }], { groups: [group(5, ['Ok', 'Paralyzed'])], using: COWARD })
    const { game, events, asked } = perform(strong, round(DEFEND), { ...flee, ...seen() }, COWARD)
    expect(askedFor(asked, 'MonsterRunsAway')).toEqual([0.65])
    expect(typesOf(events)).toEqual(['FoeRanAway'])
    expect(foesOf(game)?.[0]?.members).toEqual([{ hp: 5, status: 'Paralyzed', silenced: false }])
    expect(game.combat).toMatchObject({ xp: 0, beaten: [] })
  })
  test('全員に逃げられると、戦闘は終わるが、経験値も報酬もない', () => {
    const game = fighting([{ level: 3 }], { groups: [group(5)], using: COWARD })
    const { game: after, events } = perform(game, round(DEFEND), flee, COWARD)
    expect(after.mode).toBe('Exploration')
    expect(typesOf(events)).toEqual(['FoeRanAway', 'AllFoesFled'])
    expect(floorOf(after)).toMatchObject({ monsters: [], chests: [] })
    expect(after.roster[0]).toMatchObject({ xp: 0 })
  })
  /** 宝箱の中身の抽選は、treasure.test.ts で調べるので、何度でも同じ答えにする */
  function winning(game: Game, actions: Command, answers: Answers, using: Tables) {
    const { dice } = queuedDice(answers)
    const isChest = (kind: string) => kind.startsWith('Chest')
    const context = {
      ...{ rules, tables: using, createDungeon: noDungeon },
      dice: {
        chance: (q: Parameters<typeof dice.chance>[0], p: number) =>
          isChest(q.kind) ? false : dice.chance(q, p),
        pick: <T>(q: Parameters<typeof dice.chance>[0], all: readonly T[]) =>
          isChest(q.kind) ? (all[0] as T) : dice.pick(q, all),
        roll: (q: Parameters<typeof dice.chance>[0], min: number, max: number) =>
          isChest(q.kind) ? min : dice.roll(q, min, max),
      },
    }
    const result = execute(freeze(game), actions, context)
    if (result.type === 'Rejected') throw new Error(`拒否された: ${result.reason}`)
    return result
  }
  test('1体でも倒していれば、残りに逃げられても、報酬が残る。経験値は倒した分だけ', () => {
    const game = fighting([{ level: 3 }], { groups: [group(1, ['Ok', 'Ok'])], using: COWARD })
    const { game: after, events } = winning(
      game,
      round(FIGHT),
      {
        ...{ MemberInitiative: [0], MemberHits: [true], MemberDamage: [1, 1] },
        ...{ MonsterRunsAway: [true, true], MonsterInitiative: [8, 9] },
      },
      COWARD,
    )
    expect(typesOf(events)).toEqual(['MemberAttacked', 'FoeRanAway', 'CombatWon', 'XpGained', 'ChestLeft'])
    expect(after.roster[0]?.xp).toBe(xp)
  })
  test('解呪で消した者がいれば、残りに逃げられても、報酬が残る', () => {
    const game = fighting([{ class: 'Priest', level: 3 }], {
      ...{ groups: [group(5, ['Ok', 'Ok'])], using: UNDEAD_COWARD },
    })
    const { events } = winning(
      game,
      round(DISPEL),
      {
        ...{ MemberInitiative: [0], Dispels: [true, false] },
        ...{ MonsterRunsAway: [true, true], MonsterInitiative: [8, 9] },
      },
      UNDEAD_COWARD,
    )
    expect(typesOf(events)).toEqual(['Dispelled', 'FoeRanAway', 'CombatWon', 'ChestLeft'])
  })
  const slay: Answers = { MemberInitiative: [0], MemberHits: [true], MemberDamage: [1, 1] }
  const allFlee: Answers = { MonsterRunsAway: [true, true], MonsterInitiative: [8, 9] }
  test('報酬は組ごとに決まる。全員に逃げられた組からは、出ない', () => {
    const game = fighting([{ level: 3 }], { groups: [group(1)], joined: [group(5)], using: COWARD })
    const { game: after } = winning(game, round(FIGHT), { ...slay, ...allFlee }, COWARD)
    expect(after.mode).toBe('Exploration')
    expect(floorOf(after).chests).toHaveLength(1)
  })
  test('前のラウンドで倒していても、報酬が残る', () => {
    const game = fighting([{ level: 3 }], { groups: [group(1, ['Ok', 'Ok'])], using: COWARD })
    const first = perform(
      game,
      round(FIGHT),
      {
        ...{ ...slay, MonsterRunsAway: [false, false], MonsterTarget: [0, 0], MonsterInitiative: [8, 9] },
        ...{ MonsterHits: [false], ...seen() },
      },
      COWARD,
    ).game
    const next: Game = { ...first, phase: { kind: 'Input' } }
    const { events } = winning(next, round(DEFEND), flee, COWARD)
    expect(typesOf(events)).toEqual(['FoeRanAway', 'CombatWon', 'XpGained', 'ChestLeft'])
  })
  test('解呪が1体にも効かなければ、倒したことにならない', () => {
    const game = fighting([{ class: 'Priest', level: 3 }], { groups: [group(5)], using: UNDEAD_COWARD })
    const answers = { ...flee, MemberInitiative: [0], Dispels: [false] }
    const { events } = winning(game, round(DISPEL), answers, UNDEAD_COWARD)
    expect(typesOf(events)).toEqual(['Dispelled', 'FoeRanAway', 'AllFoesFled'])
  })
  test('REQ-143: ボスを倒した後、最後の手下に逃げられても、目的を果たす', () => {
    const game = fighting([{ level: 3 }], {
      ...{ groups: [group(1, ['Ok'], 'm2'), group(9)], using: COWARD, boss: true },
    })
    const answers = { ...slay, MonsterRunsAway: [true], MonsterTarget: [0], MonsterInitiative: [9, 8] }
    const { game: after } = winning(game, round(FIGHT), answers, COWARD)
    expect(after.mode).toBe('Exploration')
    expect(after.scenario?.goal.boss?.defeated).toBe(true)
  })
  test('ボス自身は逃げず、手下は逃げる', () => {
    const using: Tables = {
      ...COWARD,
      monsters: {
        ...COWARD.monsters,
        monsters: COWARD.monsters.monsters.map((row) => (row.id === 'm2' ? { ...row, flees: true } : row)),
      },
    }
    const game = fighting([{ level: 9 }], {
      ...{ groups: [group(9, ['Ok'], 'm2'), group(9)], using, boss: true },
    })
    const { events } = perform(
      game,
      round(DEFEND),
      {
        ...{ MonsterTarget: [0], MonsterInitiative: [9, 5], MonsterHits: [false], MonsterRunsAway: [true] },
        ...seen(),
      },
      using,
    )
    expect(typesOf(events)).toEqual(['FoeRanAway', 'MonsterAttacked'])
  })
  test('REQ-91: 順番が来る前に倒されたら、逃げられない', () => {
    const groups = [group(1), group(9, ['Paralyzed'], 'm2')]
    const game = fighting([{ level: 9 }], { groups, using: COWARD })
    const { events } = perform(
      game,
      round(FIGHT),
      {
        ...{ MemberInitiative: [0], MemberHits: [true, false], MemberDamage: [1, 1] },
        ...{ MonsterRunsAway: [true], MonsterInitiative: [9], ...seen() },
      },
      COWARD,
    )
    expect(typesOf(events)).toEqual(['MemberAttacked'])
  })
})

describe('REQ-206: グループの前進', () => {
  const PLAIN = withFoe({})
  const lineOf = (game: Game) => groupsOf(game).map(({ monsterParty, group: at }) => [monsterParty, at])
  /** 敵が誰も行動しないラウンド */
  const wait = (setting: Omit<Setting, 'using'>, answers: Answers, using = PLAIN) =>
    perform(fighting([{}], { ...setting, using }), round(DEFEND), { ...answers, ...seen() }, using)
  const quiet: Answers = { MonsterReaches: [], MonsterTarget: [], MonsterInitiative: [] }
  const attacks = (count: number): Answers => ({
    MonsterTarget: Array.from({ length: count }, () => 0),
    MonsterInitiative: Array.from({ length: count }, () => 5),
    MonsterHits: Array.from({ length: count }, () => false),
  })

  test('後ろのグループが、1つ前と入れ替わる。確率は、強さの比で上がる', () => {
    const { game, events, asked } = wait(
      { groups: [group(10), group(25, ['Ok'], 'm2')] },
      { ...attacks(2), GroupAdvances: [true] },
    )
    // 30% ＋ 20% × 25 ÷ 10
    expect(askedFor(asked, 'GroupAdvances')).toEqual([0.8])
    expect(lineOf(game)).toEqual([
      [FOE, 1],
      [FOE, 0],
    ])
    expect(events.at(-1)).toMatchObject({ type: 'GroupAdvanced', foe: { monsterId: 'm2' }, groupNumber: 1 })
  })
  test('前のグループが皆眠っていれば、必ず入れ替わる。眠ったグループは、前へ出ない', () => {
    const { asked } = wait(
      { groups: [group(10, ['Paralyzed']), group(9)] },
      { ...attacks(1), GroupAdvances: [true] },
    )
    expect(askedFor(asked, 'GroupAdvances')).toEqual([1])
    const still = wait({ groups: [group(10), group(9, ['Paralyzed'])] }, { ...attacks(1), GroupAdvances: [] })
    expect(askedFor(still.asked, 'GroupAdvances')).toEqual([])
  })
  test('呪文を唱える者は、前へ出にくい', () => {
    const mage = withFoe({ mageSpells: 2, priestSpells: 1 })
    const { asked } = wait(
      { groups: [group(10, ['Ok'], 'm2'), group(19)] },
      { ...attacks(2), GroupAdvances: [false] },
      mage,
    )
    // 19 − 3 × 3 = 10
    expect(askedFor(asked, 'GroupAdvances')).toEqual([0.5])
  })
  test('後ろから順に判定し、続けて前へ出ることもある', () => {
    const { game, events } = wait(
      { groups: [group(9), group(9), group(9, ['Ok'], 'm2')] },
      { ...attacks(3), GroupAdvances: [true, true] },
    )
    expect(lineOf(game).map(([, at]) => at)).toEqual([2, 0, 1])
    // 続けて動いても、知らせは1つ
    expect(events.filter(({ type }) => type === 'GroupAdvanced')).toMatchObject([{ groupNumber: 1 }])
  })
  test('後から加わった別の組とも入れ替わる。前の番号から届く範囲も変わる', () => {
    const { game } = wait(
      { groups: [group(9), group(9)], joined: [group(9)] },
      { ...attacks(3), GroupAdvances: [true, false] },
    )
    expect(lineOf(game)).toEqual([
      [FOE, 0],
      [FOE + 1, 0],
      [FOE, 1],
    ])
    // 素手は2番目まで
    const at = (monsterParty: number, index: number) =>
      execute(
        { ...game, phase: { kind: 'Input' } },
        round({ type: 'Fight', target: { monsterParty, group: index } }),
        {
          dice: queuedDice({}).dice,
          rules,
          tables: PLAIN,
          createDungeon: noDungeon,
        },
      )
    expect(at(FOE, 1)).toMatchObject({ type: 'Rejected', reason: 'OutOfReach' })
  })
  test('入れ替わった後にグループが減っても、並びを保つ', () => {
    const base = fighting([{}], {
      ...{ groups: [group(1), group(9, ['Paralyzed'], 'm2'), group(9, ['Paralyzed'], 'm3')], using: PLAIN },
      state: {
        line: [2, 0, 1].map((at) => ({ monsterParty: FOE, group: at })),
      },
    })
    const { game } = perform(
      base,
      round(FIGHT),
      {
        ...{ ...quiet, MemberInitiative: [0], MemberHits: [true], MemberDamage: [1, 1] },
        ...{ MonsterInitiative: [9], MonsterTarget: [0], ...seen() },
      },
      PLAIN,
    )
    expect(groupsOf(game).map(({ found }) => found.monsterId)).toEqual(['m3', 'm2'])
  })
  test('敵の打撃が届く確率も、入れ替わった並びによる', () => {
    const { asked } = wait(
      {
        groups: [group(3, ['Ok', 'Ok', 'Ok', 'Ok']), group(3, ['Paralyzed'], 'm2')],
        state: { line: [1, 0].map((at) => ({ monsterParty: FOE, group: at })) },
      },
      { ...attacks(3), MonsterReaches: [false] },
    )
    expect(askedFor(asked, 'MonsterReaches')).toEqual([0.6])
  })
  test('敵の回復の後に前進し、その並びで正体を見破る', () => {
    const using = withFoe({ regeneration: 5, hp: { count: 5, sides: 8, bonus: 0 } })
    const groups = [group(10, ['Ok'], 'm2'), group(10)].map((g) => ({ ...g, identified: false }))
    const { game, asked } = perform(
      fighting([{}], { groups, using }),
      round(DEFEND),
      { ...attacks(2), GroupAdvances: [true], Identifies: [true], IdentifiedGroup: [0] },
      using,
    )
    // 30% ＋ 20% × 15 ÷ 10
    expect(askedFor(asked, 'GroupAdvances')).toEqual([0.6])
    expect(foesOf(game)?.map(({ identified }) => identified)).toEqual([false, true])
  })
  test('勝ったときは、前進しない', () => {
    const using = COWARD
    const game = fighting([{ level: 9 }], { groups: [group(5), group(5)], using })
    const { asked } = perform(
      game,
      round(DEFEND),
      { MonsterRunsAway: [true, true], MonsterInitiative: [5, 5], GroupAdvances: [] },
      using,
    )
    expect(askedFor(asked, 'GroupAdvances')).toEqual([])
  })
})
