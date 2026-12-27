import { describe, expect, test } from 'vitest'
import type { Direction } from '../../src/domain/cells.ts'
import type { Dice } from '../../src/domain/dice.ts'
import type { Game } from '../../src/domain/game.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { fromSaveData, toSaveData } from '../../src/domain/save.ts'
import type { Tables } from '../../src/domain/tables.ts'
import { advance, execute, type Command } from '../../src/domain/turn.ts'
import type { Character, MonsterParty, SaveData } from '../../src/generated/save-data.ts'
import validate from '../../src/generated/validate-save-data.js'
import {
  askedFor,
  FIGHT,
  FOE,
  group,
  HERO,
  party,
  perform,
  round,
  typesOf,
  withFoe,
  type Answers,
} from './fights.ts'
import { addMember, freeze, gameIn, MODES, noDungeon, queuedDice, rules, tables, withPhase } from './games.ts'
import { expectRejected, find } from './operate.ts'
import { floorOf, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// REQ-64, 66〜68, 71〜73, 76, 93, 101, 129, 130, 209: 移動画面で唱える呪文

const cast = (spell: string, direction: Direction = 'Right', character = 1): Command => ({
  ...{ type: 'CastInField', character, spell, direction },
})
const points = (left = 3) => ({
  Mage: Array.from({ length: 7 }, () => left),
  Priest: Array.from({ length: 7 }, () => left),
})
/** 全ての呪文を覚えている、レベル1の者 */
const CASTER: Partial<Character> = {
  ...{ ...HERO, class: 'Bishop', knownSpells: tables.spellLearning.spells.map(({ id }) => id) },
  ...{ mp: points(), maxMp: points(9) },
}
/** m1 はレベル1で眠る。属性にも呪文にも強くない */
const using = withFoe({ xp: 90, sleepable: true, resists: [], spellImmunity: 0, invisible: false })
const withRow = (base: Tables, id: string, change: object): Tables => ({
  ...base,
  monsters: {
    ...base.monsters,
    monsters: base.monsters.monsters.map((row) => (row.id === id ? { ...row, ...change } : row)),
  },
})
/** m2 も同じように弱い */
const weakBoth = withRow(using, 'm2', {
  ...{ xp: 10, sleepable: true, resists: [], spellImmunity: 0, invisible: false, kind: 'Animal' },
  hp: { count: 1, sides: 8, bonus: 0 },
})

const ROWS = [
  '--------------------',
  '|<>................|',
  '|@.................|',
  '|..................|',
  '--------------------',
]
interface Setting {
  readonly rows?: string[]
  readonly distance?: number
  readonly caster?: Partial<Character>
  readonly edit?: (parts: Parts) => void
}
/** `@` の右 distance マスに、起きて徘徊している m1 の組を置く */
function aiming(
  change: Partial<MonsterParty> = {},
  { rows = ROWS, distance = 4, caster = {}, edit }: Setting = {},
): Game {
  return walkIn(
    rows,
    (parts) => {
      const { save, first, floor, at } = parts
      Object.assign(first, CASTER, caster)
      const { x, y } = at('@')
      floor.monsters = [
        { ...party(x + distance, y, FOE, [group(8, ['Ok', 'Ok'])]), mode: 'IdleWandering', ...change },
      ]
      save.consecutiveRests = 2
      edit?.(parts)
    },
    { scenario: scenarioWithMonsters() },
  ).game
}
const roll = (...values: number[]): Answers => ({ SpellAmount: values })
const hps = (game: Game, index = 0) =>
  floorOf(game).monsters[index]?.groups.map(({ members }) => members.map(({ hp }) => hp))
const statuses = (game: Game, index = 0) =>
  floorOf(game).monsters[index]?.groups.map(({ members }) => members.map(({ status }) => status))
const told = (spell: string) => ({ type: 'SpellCast', character: 1, spell })
const foe = { monsterId: 'm1', identified: true }

describe('REQ-64, 68, 93: 唱える', () => {
  test('そのレベルの MP だけが1減り、turn が1進む。戦闘には入らない', () => {
    const game = aiming()
    const { game: after, events } = perform(game, cast('halito'), roll(3), using)
    expect(events).toEqual([
      told('halito'),
      { type: 'FoesHurt', foe, amounts: [3], killed: 0 },
      { type: 'Noticed' },
    ])
    expect(find(after, 1).mp).toEqual({ ...points(), Mage: [2, 3, 3, 3, 3, 3, 3] })
    expect(after).toMatchObject({
      ...{ mode: 'Exploration', combat: null, turn: game.turn + 1, consecutiveRests: 0 },
      ...{ phase: { kind: 'MonsterPhase' }, party: { position: game.party.position } },
    })
  })
  test('誰にも当たらなくても、MP は減り、turn も進む', () => {
    const game = aiming()
    const { game: after, events } = perform(game, cast('halito', 'Down'), {}, using)
    expect(events).toEqual([told('halito'), { type: 'SpellMissed' }])
    expect(find(after, 1).mp.Mage[0]).toBe(2)
    expect(after.turn).toBe(game.turn + 1)
    expect(floorOf(after).monsters).toEqual(floorOf(game).monsters)
  })
})

describe('REQ-66: 効く範囲', () => {
  const groups = [group(8, ['Ok', 'Ok']), group(8, ['Ok'], 'm2')]
  test('単体の呪文は、先頭のグループの1体に当たる。並び順の番号で決まる', () => {
    const edit = ({ save }: Parts) => {
      addMember(save, CASTER)
    }
    const game = aiming({ groups }, { edit })
    expect(hps(perform(game, cast('halito'), roll(3), using).game)).toEqual([[5, 8], [8]])
    expect(hps(perform(game, cast('halito', 'Right', 2), roll(3), using).game)).toEqual([[8, 5], [8]])
  })
  test('グループの呪文は、先頭のグループの全員に当たる', () => {
    const { game } = perform(aiming({ groups }), cast('melito'), roll(3, 4), using)
    expect(hps(game)).toEqual([[5, 4], [8]])
  })
  test('全体の呪文は、組の全員に当たる', () => {
    const big = [group(90, ['Ok', 'Ok']), group(90, ['Ok'], 'm2')]
    const ones = Array.from({ length: 30 }, () => 1)
    const { game } = perform(aiming({ groups: big }), cast('tiltowait'), roll(...ones), weakBoth)
    expect(hps(game)).toEqual([[80, 80], [80]])
  })
})

describe('REQ-67: 「範囲あり」', () => {
  /** 狙う組は (5, 2) にいる */
  const beside = (x: number, y: number) => ({
    edit: ({ floor }: Parts) =>
      floor.monsters.push({
        ...party(x, y, FOE + 1, [group(8), group(8, ['Ok'], 'm2')]),
        mode: 'IdleWandering',
      }),
  })
  test('着弾点の隣の、別の組にも効き、その組も追ってくる', () => {
    const open = { FoeWithstands: [false, true, true] }
    const { game } = perform(aiming({}, beside(6, 3)), cast('lakanito'), open, weakBoth)
    // グループの呪文なので、隣の組でも先頭のグループだけ
    expect([hps(game), hps(game, 1)]).toEqual([[[8]], [[8], [8]]])
    expect(floorOf(game).monsters.map(({ mode }) => mode)).toEqual(['Hostile', 'Hostile'])
  })
  test('LOKARA は、隣の組も全体を倒す。アンデッドのグループは残る', () => {
    const undead = withRow(weakBoth, 'm2', { kind: 'Undead' })
    const answers = { FoeWithstands: [true, false, false] }
    const { game } = perform(aiming({}, beside(6, 3)), cast('lokara'), answers, undead)
    expect(floorOf(game).monsters.map(({ groups }) => groups.map(({ monsterId }) => monsterId))).toEqual([
      ['m1'],
      ['m2'],
    ])
  })
  test('隣でなければ、効かない', () => {
    const { game } = perform(
      aiming({}, beside(7, 2)),
      cast('lakanito'),
      { FoeWithstands: [true, true] },
      weakBoth,
    )
    expect(floorOf(game).monsters.map(({ mode }) => mode)).toEqual(['Hostile', 'IdleWandering'])
  })
  test('「範囲あり」でない呪文は、隣の組に効かない', () => {
    const { game } = perform(
      aiming({}, beside(6, 2)),
      cast('mahalito'),
      roll(...Array.from({ length: 8 }, () => 1)),
      using,
    )
    expect(floorOf(game).monsters.map(({ mode }) => mode)).toEqual(['Hostile', 'IdleWandering'])
  })
  test('パーティのそばに落ちても、味方には効かない', () => {
    const game = aiming({ groups: [group(90, ['Ok'])] }, { distance: 1 })
    const { game: after } = perform(
      game,
      cast('tiltowait'),
      roll(...Array.from({ length: 10 }, () => 1)),
      using,
    )
    expect(find(after, 1).hp).toBe(find(game, 1).hp)
  })
  test('2組をまとめて全滅させても、経験値の知らせは1つで、報酬は組ごとに出る', () => {
    const game = aiming({ groups: [group(8)] }, beside(6, 3))
    const { events, game: after } = finish(game, cast('makanito'), weakBoth)
    expect(typesOf(events)).toEqual([
      ...['SpellCast', 'FoesAfflicted', 'FoesAfflicted', 'FoesAfflicted', 'XpGained', 'ChestLeft'],
    ])
    expect(events.at(-1)).toMatchObject({ count: 2 })
    expect(find(after, 1).xp).toBe(90 + 90 + 10)
  })
})

describe('REQ-67: 「範囲あり」の、壁と広さとボス', () => {
  test('広さを増やしても、壁の向こうの組には効かない', () => {
    const rows = ['----------', '|<>......|', '|@....|..|', '|........|', '----------']
    const modes = (x: number, y: number) => {
      const edit = ({ floor }: Parts) =>
        floor.monsters.push({ ...party(x, y, FOE + 1, [group(8)]), mode: 'IdleWandering' })
      const wide = { ...rules, range: { ...rules.range, areaRadius: 2 } }
      const context = {
        dice: { ...least, chance: () => true },
        rules: wide,
        tables: using,
        createDungeon: noDungeon,
      }
      const result = execute(aiming({}, { rows, edit }), cast('lakanito'), context)
      if (result.type === 'Rejected') throw new Error(result.reason)
      return floorOf(result.game).monsters.map(({ mode }) => mode)
    }
    expect(modes(7, 2)).toEqual(['Hostile', 'IdleWandering'])
    expect(modes(7, 3)).toEqual(['Hostile', 'Hostile'])
  })
  test('REQ-143: 巻き込んだボスの組を全滅させても、目的を果たす', () => {
    const edit = ({ save, floor }: Parts) => {
      const boss = { boss: true, letter: rules.boss.letter }
      floor.monsters.push({ ...party(6, 3, FOE + 1, [group(1)]), ...boss })
      if (save.scenario) save.scenario.goal.boss = { monsterId: 'm1', defeated: false }
    }
    const { game } = finish(aiming({ groups: [group(90)] }, { edit }), cast('tiltowait'))
    expect(floorOf(game).monsters).toHaveLength(1)
    expect(game.scenario?.goal.boss?.defeated).toBe(true)
  })
})

describe('REQ-63, 71: 射程と道筋', () => {
  const { spellBase, spellLevelDivisor } = rules.range
  test.each([
    [1, spellBase + Math.floor(1 / spellLevelDivisor)],
    [9, spellBase + Math.floor(9 / spellLevelDivisor)],
  ])('レベル %i の術者は、%i マス先まで届く', (level, reach) => {
    const at = (distance: number) => aiming({}, { distance, caster: { level } })
    expect(typesOf(perform(at(reach), cast('halito'), roll(1), using).events)).toContain('FoesHurt')
    expect(typesOf(perform(at(reach + 1), cast('halito'), {}, using).events)).toContain('SpellMissed')
  })
  test('ドアに遮られる', () => {
    const rows = ['-------', '|<>|..|', '|@.+..|', '-------']
    const { events } = perform(aiming({}, { rows }), cast('halito'), {}, using)
    expect(typesOf(events)).toEqual(['SpellCast', 'SpellMissed'])
  })
})

describe('REQ-76, 130: 当たった相手', () => {
  test('眠っている組は、全員が目覚めて追ってくる。友好的でもなくなる', () => {
    const groups = [group(8, ['Asleep', 'Paralyzed']), group(8, ['Asleep'], 'm2')]
    const game = aiming({ groups, mode: 'IdleAsleep', friendly: true })
    const { game: after, events } = perform(game, cast('halito'), roll(1), using)
    expect(floorOf(after).monsters[0]).toMatchObject({
      ...{ mode: 'Hostile', friendly: false, lastSeen: { x: 1, y: 2 }, lostSightTurns: 0 },
    })
    expect(statuses(after)).toEqual([['Ok', 'Paralyzed'], ['Ok']])
    expect(typesOf(events)).toContain('Noticed')
  })
  test('効かなくても、気づかれて追われる', () => {
    const { game, events } = perform(aiming(), cast('montino'), { FoeWithstands: [true, true] }, using)
    expect(events).toContainEqual({ type: 'FoesAfflicted', foe, status: 'Silenced', count: 0 })
    expect(floorOf(game).monsters[0]?.mode).toBe('Hostile')
  })
  test('もう追ってきている相手なら、気づかれたと知らせない', () => {
    const { events } = perform(aiming({ mode: 'Hostile' }), cast('halito'), roll(1), using)
    expect(typesOf(events)).toEqual(['SpellCast', 'FoesHurt'])
  })
  test('MONTINO は黙らせる。MANIFO で全員が麻痺したら、気づかれたと知らせない', () => {
    const open = { FoeWithstands: [false, false] }
    const silenced = perform(aiming(), cast('montino'), open, using).game
    expect(floorOf(silenced).monsters[0]?.groups[0]?.members.map((m) => m.silenced)).toEqual([true, true])
    const frozen = perform(aiming(), cast('manifo'), open, using)
    expect(statuses(frozen.game)).toEqual([['Paralyzed', 'Paralyzed']])
    expect(typesOf(frozen.events)).not.toContain('Noticed')
  })
  test.each<[string, Direction, Answers]>([
    ['当たっても', 'Right', roll(1)],
    ['当たらなくても', 'Down', {}],
  ])('MASOPIC の効果は、%s消える', (_name, direction, answers) => {
    const effect = { duration: 'WholeExpedition' as const, remainingTurns: null }
    const edit = ({ save }: Parts) =>
      (save.party.activeEffects = ['masopic', 'lomilwa'].map((spell) => ({ spell, ...effect })))
    const { game, events } = perform(aiming({}, { edit }), cast('halito', direction), answers, using)
    expect(game.party.activeEffects.map(({ spell }) => spell)).toEqual(['lomilwa'])
    expect(events.filter(({ type }) => type === 'EffectEnded')).toEqual([
      { type: 'EffectEnded', spell: 'masopic' },
    ])
  })
})

describe('REQ-129: KATINO', () => {
  const groups = [group(8, ['Ok', 'Ok']), group(8, ['Ok'], 'm2')]
  const open = (...answers: boolean[]) => ({ FoeWithstands: answers })
  test.each([false, true])('組の全員が眠れば、追ってこない。友好的か（%s）は変わらない', (friendly) => {
    const game = aiming({ groups, friendly })
    const { game: after, events } = perform(game, cast('katino'), open(false, false, false), weakBoth)
    expect(floorOf(after).monsters[0]).toMatchObject({ mode: 'IdleAsleep', friendly, lostSightTurns: 0 })
    expect(statuses(after)).toEqual([['Asleep', 'Asleep'], ['Asleep']])
    expect(typesOf(events)).toEqual(['SpellCast', 'FoesAfflicted', 'FoesAfflicted', 'Lulled'])
    expect(events.at(-1)).toEqual({ type: 'Lulled', all: true })
  })
  test('追ってきている組も、全員が眠れば追跡をやめ、最後に見た場所を忘れる', () => {
    const chasing = aiming({ mode: 'Hostile', lastSeen: { x: 1, y: 2 }, lostSightTurns: 3 })
    const [after] = floorOf(perform(chasing, cast('katino'), open(false, false), using).game).monsters
    expect(after).toMatchObject({ mode: 'IdleAsleep', lostSightTurns: 0 })
    expect(after).not.toHaveProperty('lastSeen')
  })
  test('1体でも起きていれば、眠った者を残したまま追ってくる', () => {
    const game = aiming({ groups, friendly: true })
    const { game: after, events } = perform(game, cast('katino'), open(false, false, true), weakBoth)
    expect(floorOf(after).monsters[0]).toMatchObject({ mode: 'Hostile', friendly: false })
    expect(statuses(after)).toEqual([['Asleep', 'Asleep'], ['Ok']])
    expect(events).toContainEqual({ type: 'Lulled', all: false })
    expect(typesOf(events)).toContain('Noticed')
  })
  test('麻痺した者は意識があるとみなし、残りが眠っても追跡が続く', () => {
    const game = aiming({ mode: 'Hostile', groups: [group(8, ['Paralyzed', 'Ok'])] })
    const { game: after, events } = perform(game, cast('katino'), open(false), using)
    expect(statuses(after)).toEqual([['Paralyzed', 'Asleep']])
    expect(floorOf(after).monsters[0]?.mode).toBe('Hostile')
    expect(events).toContainEqual({ type: 'Lulled', all: false })
  })
  test('REQ-126: 追ってくる組の全員を眠らせれば、近づいてこず、キャンプも開ける', () => {
    const context = { dice: least, rules, tables: using, createDungeon: noDungeon }
    const chasing = aiming({ mode: 'Hostile' })
    expect(execute(chasing, { type: 'EnterCamp' }, context)).toMatchObject({ reason: 'SeenByHostile' })
    const { game: lulled } = perform(chasing, cast('katino'), open(false, false), using)
    const after = advance(lulled, context).game
    expect(floorOf(after).monsters[0]).toMatchObject({ x: 5, y: 2, mode: 'IdleAsleep' })
    expect(execute(after, { type: 'EnterCamp' }, context)).toMatchObject({ game: { mode: 'Camp' } })
  })
  test('もう眠っている組に唱えても、起こさない。編成も教えない', () => {
    const asleep = aiming({
      mode: 'IdleAsleep',
      groups: [group(8, ['Asleep']), group(8, ['Asleep'], 'm2')],
    })
    const { game, events } = perform(asleep, cast('katino'), {}, using)
    expect(events).toEqual([told('katino'), { type: 'AlreadyAsleep', seen: true }])
    expect(floorOf(game).monsters).toEqual(floorOf(asleep).monsters)
  })
})

/** 防がれず、ほかの抽選は最小。報酬の中身は tests/domain/combat.test.ts で確かめる */
const least: Dice = {
  chance: () => false,
  roll: (_question, min) => min,
  pick: (_question, candidates) => candidates[0] as (typeof candidates)[number],
}
function finish(game: Game, command: Command, tablesUsed = using) {
  const data = { rules, tables: tablesUsed }
  const result = execute(freeze(game), command, { ...data, dice: least, createDungeon: noDungeon })
  if (result.type === 'Rejected') throw new Error(`拒否された: ${result.reason}`)
  expect(findViolations(result.game, data)).toEqual([])
  return result
}
describe('REQ-73, 89: 倒す', () => {
  test('倒した者を除き、経験値を分ける。残りは追ってくる', () => {
    const groups = [group(2, ['Ok', 'Ok']), group(8, ['Ok'], 'm2')]
    const { game, events } = perform(aiming({ groups }), cast('melito'), roll(2, 2), using)
    expect(typesOf(events)).toEqual(['SpellCast', 'FoesHurt', 'XpGained', 'Noticed'])
    expect(floorOf(game).monsters[0]?.groups.map(({ monsterId }) => monsterId)).toEqual(['m2'])
    expect(find(game, 1).xp).toBe(180)
    expect(floorOf(game).chests).toEqual([])
  })
  test('全滅させると、階から除き、いたマスに宝箱を残す', () => {
    const { game, events } = finish(aiming({ groups: [group(1)] }), cast('halito'))
    expect(floorOf(game).monsters).toEqual([])
    expect(floorOf(game).chests).toMatchObject([{ x: 5, y: 2, opened: false }])
    expect(typesOf(events)).toEqual(['SpellCast', 'FoesHurt', 'XpGained', 'ChestLeft'])
  })
  test('休憩で現れた組なら、お金だけ', () => {
    const edit = ({ save }: Parts) => save.scenario?.letterMap.forEach((row) => (row.fromRest = true))
    const { game, events } = finish(aiming({ groups: [group(1)] }, { edit }), cast('halito'))
    expect(floorOf(game).chests).toEqual([])
    expect(typesOf(events)).toContain('GoldFound')
  })
  const boss = { boss: true, letter: rules.boss.letter, groups: [group(1)] }
  const edit = ({ save }: Parts) => {
    if (save.scenario) save.scenario.goal.boss = { monsterId: 'm1', defeated: false }
  }
  test('REQ-143: ボスのいる組なら、目的を果たす', () => {
    const { game, events } = finish(aiming(boss, { edit }), cast('halito'))
    expect(game.scenario).toMatchObject({ status: 'GoalMet', goal: { boss: { defeated: true } } })
    expect(typesOf(events)).toContain('GoalFulfilled')
  })
  test('必ず倒す呪文は、ボス自身には効かない', () => {
    const { game } = finish(aiming(boss, { edit }), cast('makanito'))
    expect(hps(game)).toEqual([[1]])
  })
})

describe('REQ-209: 移動画面でかけた弱体化', () => {
  const { shortTurns } = rules.duration
  const weakened = (game: Game) => floorOf(game).monsters[0]?.groups.map((g) => g.weakened)
  /** ほかの抽選は起こらない */
  const pass = (game: Game) => {
    const dice: Dice = { ...least, pick: (_question, candidates) => candidates.at(-1) as never }
    const context = { dice, rules, tables: using, createDungeon: noDungeon }
    const waited = execute({ ...game, phase: { kind: 'Input' } }, { type: 'Wait' }, context)
    if (waited.type === 'Rejected') throw new Error(waited.reason)
    return advance(waited.game, context).game
  }
  /** 近づいてこないように、麻痺させておく */
  const frozen = (level = 1) =>
    aiming({ groups: [group(8, ['Paralyzed']), group(8, ['Paralyzed'], 'm2')] }, { caster: { level } })
  test('MORLIS は先頭のグループ、MAMORLIS は全てのグループの AC を悪くする', () => {
    const { game, events } = perform(frozen(), cast('morlis'), {}, using)
    expect(events).toEqual([told('morlis'), { type: 'FoesExposed', foe, change: 3 }])
    expect(weakened(game)).toEqual([{ change: 3, remainingTurns: shortTurns }, undefined])
    expect(weakened(perform(frozen(), cast('mamorlis'), {}, using).game)).toEqual([
      { change: 3, remainingTurns: shortTurns },
      { change: 3, remainingTurns: shortTurns },
    ])
  })
  test('重ねると足され、残りのターンは最初に戻る', () => {
    const once = pass(perform(frozen(), cast('morlis'), {}, using).game)
    expect(weakened(once)?.[0]).toEqual({ change: 3, remainingTurns: shortTurns - 1 })
    expect(weakened(perform(once, cast('morlis'), {}, using).game)?.[0]).toEqual({
      ...{ change: 6, remainingTurns: shortTurns },
    })
  })
  test('短ターンが過ぎると消える', () => {
    let game = perform(frozen(), cast('morlis'), {}, using).game
    for (let i = 1; i < shortTurns; i++) game = pass(game)
    expect(weakened(game)?.[0]).toEqual({ change: 3, remainingTurns: 1 })
    expect(floorOf(pass(game)).monsters[0]?.groups[0]).not.toHaveProperty('weakened')
  })
  test('唱えたターンも1と数える。切れたら、見えている組なら知らせる', () => {
    const context = { dice: least, rules, tables: using, createDungeon: noDungeon }
    const after = advance(perform(frozen(), cast('morlis'), {}, using).game, context).game
    expect(weakened(after)?.[0]).toEqual({ change: 3, remainingTurns: shortTurns - 1 })
    const ending = (lit: boolean) => {
      const groups = [{ ...group(8, ['Paralyzed']), weakened: { change: 3, remainingTurns: 1 } }]
      const edit = ({ floor }: Parts) => {
        if (!lit) floor.lighting = floor.lighting.map((row) => 'D'.repeat(row.length))
      }
      return advance(withPhase(aiming({ groups }, { edit }), { kind: 'MonsterPhase' }), context).events
    }
    expect(ending(true)).toEqual([{ type: 'FoesRecovered' }])
    expect(ending(false)).toEqual([])
  })
  test('REQ-85: 後から加わる組も、弱体化を引き継ぐ。戦闘の中でかけた分も足される', () => {
    const rows = ['--------', '|<>....|', '|..@...|', '|......|', '--------']
    const edit = ({ floor }: Parts) => {
      const weak = { ...group(90), weakened: { change: 3, remainingTurns: 1 } }
      floor.monsters.push(party(4, 1, FOE + 1, [weak]))
    }
    const game = aiming({ mode: 'Hostile', groups: [group(90)] }, { rows, distance: 1, edit })
    const move: Command = { type: 'Move', direction: 'Right', pickUp: true }
    const met = perform(game, move, { Identifies: [false] }, using).game
    const context = { dice: least, rules, tables: using, createDungeon: noDungeon }
    const { game: joined } = advance(withPhase(met, { kind: 'JoinPhase' }), context)
    expect(joined.combat?.line).toEqual([
      { monsterParty: FOE, group: 0 },
      { monsterParty: FOE + 1, group: 0, acChange: 3 },
    ])
    expect(floorOf(joined).monsters[1]?.groups[0]).not.toHaveProperty('weakened')
    const morlis = { type: 'Cast', spell: 'morlis', target: { monsterParty: FOE + 1, group: 0 } } as const
    const started = { ...joined, combat: joined.combat && { ...joined.combat, surprised: false } }
    const { game: after } = finish(started, round(morlis))
    expect(after.combat?.line[1]?.acChange).toBe(6)
  })
  test('REQ-111: 保存して読み込んでも残る', () => {
    const { game } = perform(frozen(), cast('morlis'), {}, using)
    const camp: Game = { ...game, mode: 'Camp', phase: { kind: 'Input' } }
    const save = JSON.parse(JSON.stringify(toSaveData(camp))) as SaveData
    expect(validate(save), JSON.stringify(validate.errors)).toBe(true)
    expect(weakened(fromSaveData(save))).toEqual(weakened(game))
  })
  test('射撃が当たりやすくなる', () => {
    const bow = [
      { item: { id: 1700, definitionId: 'long-bow', quantity: 1, curseKnown: false }, equipped: true },
      { item: { id: 1701, definitionId: 'arrow', quantity: 3, curseKnown: false }, equipped: false },
    ]
    const chance = (change: number) => {
      const plain = group(8, ['Ok'])
      const groups = [change > 0 ? { ...plain, weakened: { change, remainingTurns: 5 } } : plain]
      const game = aiming({ groups }, { caster: { class: 'Fighter', inventory: bow } })
      const shot: Command = { type: 'Shoot', character: 1, direction: 'Right' }
      const { asked } = perform(game, shot, { MemberHits: [false] }, withRow(using, 'm1', { ac: 0 }))
      return askedFor(asked, 'MemberHits')[0] ?? NaN
    }
    expect(chance(3) - chance(0)).toBeCloseTo(3 / 20)
  })
  test('戦闘に入ると、その戦闘が終わるまで効き、抜けると消える', () => {
    // 逃げる先のある広さにする
    const rows = ['--------', '|<>....|', '|..@...|', '|......|', '--------']
    const low = withRow(using, 'm1', { ac: 0 })
    const near = (weak: boolean) => {
      const plain = group(90, ['Ok'])
      const groups = [weak ? { ...plain, weakened: { change: 3, remainingTurns: 1 } } : plain]
      const game = aiming({ groups, mode: 'Hostile' }, { rows, distance: 1 })
      return perform(game, { type: 'Move', direction: 'Right', pickUp: true }, { Identifies: [false] }, low)
        .game
    }
    const answers = {
      ...{ MemberInitiative: [0], MonsterTarget: [0], MonsterInitiative: [9] },
      ...{ MemberHits: [false], MonsterHits: [false], Identifies: [false] },
    }
    const strike = (game: Game) =>
      askedFor(perform(game, round(FIGHT), answers, low).asked, 'MemberHits')[0] ?? NaN
    const started = near(true)
    expect(started.combat?.line).toEqual([{ monsterParty: FOE, group: 0, acChange: 3 }])
    expect(weakened(started)).toEqual([undefined])
    expect(strike(started) - strike(near(false))).toBeCloseTo(3 / 20)
    const { game: left } = perform(started, { type: 'Flee' }, { FleeSucceeds: [true], FleeCell: [0] }, low)
    expect(weakened(left)).toEqual([undefined])
  })
})

describe('REQ-81: 見えない相手のことは、教えない', () => {
  test('暗闇の中の相手に当たっても、名前を伏せ、気づかれたことも知らせない', () => {
    const edit = ({ floor }: Parts) => (floor.lighting = floor.lighting.map((row) => 'D'.repeat(row.length)))
    expect(perform(aiming({}, { edit }), cast('halito'), roll(3), using).events).toEqual([
      told('halito'),
      { type: 'FoesHurt', foe: null, amounts: [3], killed: 0 },
    ])
  })
  test('見える組でも、透明なグループの名前は伏せる', () => {
    const ghost = withRow(using, 'm1', { invisible: true })
    const groups = [group(8), group(8, ['Ok'], 'm2')]
    const { events } = perform(aiming({ groups }), cast('mamorlis'), {}, ghost)
    expect(events).toMatchObject([
      ...[told('mamorlis'), { foe: null }, { foe: { monsterId: 'm2' } }, { type: 'Noticed' }],
    ])
  })
})

describe('REQ-72, 101: 唱えられなければ拒否し、MP も turn も変えない', () => {
  test.each([
    ['キャンプの呪文', {}, 'dios', 'NotUsableHere'],
    ['戦闘だけの呪文', {}, 'badios', 'NotUsableHere'],
    ['まだ効果を作っていない呪文', {}, 'kantios', 'NotUsableHere'],
    ['覚えていない', { knownSpells: ['dios'] }, 'halito', 'SpellUnknown'],
    ['MP がない', { mp: points(0) }, 'halito', 'NoPoints'],
    ['沈黙している', { silenced: true }, 'halito', 'Silenced'],
  ] as const)('%s', (_name, caster, spell, reason) => {
    expectRejected(aiming({}, { caster: caster as Partial<Character> }), cast(spell), reason)
  })
  test('行動可能でない者と、パーティにいない者には頼めない', () => {
    const edit = ({ save }: Parts) => {
      addMember(save, { ...CASTER, status: 'Paralyzed' })
    }
    const game = aiming({}, { edit })
    expectRejected(game, cast('halito', 'Right', 2), 'NotOk')
    expectRejected(game, cast('halito', 'Right', 9), 'NotInParty')
    expectRejected(aiming({}, { caster: { status: 'Asleep' } }), cast('halito'), 'NoAbleMember')
  })
  test('移動画面の入力待ちでなければ拒否する', () => {
    for (const mode of MODES.filter((m) => m !== 'Exploration'))
      expectRejected(gameIn(mode), cast('halito'), 'WrongMode')
    expectRejected(withPhase(aiming(), { kind: 'MonsterPhase' }), cast('halito'), 'Busy')
  })
})

test('REQ-77: 呪文を受けた相手は、続くモンスターの行動で近づいてくる', () => {
  const { game } = perform(aiming(), cast('halito'), roll(1), using)
  const { dice } = queuedDice({})
  const after = advance(game, { dice, rules, tables: using, createDungeon: noDungeon }).game
  expect(floorOf(after).monsters[0]).toMatchObject({ x: 4, mode: 'Hostile' })
})
