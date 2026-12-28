import { describe, expect, test } from 'vitest'
import { memberBeheadingChance } from '../../src/domain/afflictions.ts'
import type { Game } from '../../src/domain/game.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import type { Tables } from '../../src/domain/tables.ts'
import { advance, execute, type Command } from '../../src/domain/turn.ts'
import type { Character, MonsterParty } from '../../src/generated/save-data.ts'
import type { Monsters } from '../../src/generated/t09-monsters.ts'
import { character } from '../schema/sample.ts'
import { freeze, noDungeon, queuedDice, rules, tables, withoutBoundary } from './games.ts'
import { floorOf, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// 打撃が当たった後に起きること（毒、麻痺、石化、レベルの低下、首切り）と、持っているだけで働く品（Issue #76）

type Answers = Parameters<typeof queuedDice>[0]
type Row = Monsters['monsters'][number]
const FOE = 1600

/** m1 の性質だけを変えた表 */
const withFoe = (change: Partial<Row>): Tables => ({
  ...tables,
  monsters: {
    ...tables.monsters,
    monsters: tables.monsters.monsters.map((row) => (row.id === 'm1' ? { ...row, ...change } : row)),
  },
})
const HERO: Partial<Character> = {
  ...{ race: 'Elf', class: 'Fighter', alignment: 'Neutral', level: 1, xp: 0, hp: 20, maxHp: 20 },
  ...{ inventory: [], status: 'Ok', poisoned: false },
  attributes: { strength: 10, iq: 8, piety: 5, vitality: 10, agility: 10, luck: 10 },
}
const carrying = (equipped: boolean, ...ids: string[]): Pick<Character, 'inventory'> => ({
  inventory: ids.map((definitionId, i) => ({
    item: { id: 1700 + i, definitionId, quantity: 1, curseKnown: equipped },
    equipped,
  })),
})
const party = (hp: number, status: 'Ok' | 'Asleep' = 'Ok'): MonsterParty => ({
  ...{ id: FOE, x: 4, y: 2, letter: 'a', mode: 'Hostile', friendly: false, boss: false },
  ...{ lostSightTurns: 0, dazed: false },
  groups: [{ monsterId: 'm1', identified: true, members: [{ hp, status, silenced: false }] }],
})

function perform(game: Game, command: Command, answers: Answers, using: Tables) {
  const { dice, asked, unused } = queuedDice(answers)
  const data = { rules, tables: using }
  const context = { ...data, dice, createDungeon: () => game.dungeon ?? noDungeon() }
  const result = execute(freeze(game), command, context)
  if (result.type === 'Rejected') throw new Error(`拒否された: ${result.reason}`)
  // 街に戻るときの形状は、戦闘中のものを使い回しているので、確かめない
  if (result.game.mode !== 'Town') expect(findViolations(result.game, data)).toEqual([])
  expect(unused()).toBe(0)
  return { ...withoutBoundary(result), asked }
}
/** 右隣の敵との戦闘。1人目は change、2人目は後ろで無事 */
function fighting(using: Tables, change: Partial<Character> = {}, foe = party(8)): Game {
  const edit = ({ save, first, floor }: Parts) => {
    Object.assign(first, HERO, change)
    save.roster.push({ ...character(2, '2人目'), ...HERO })
    save.party.members.push(2)
    floor.monsters = [foe]
  }
  const rows = ['--------', '|<>....|', '|..@...|', '|......|', '--------']
  const { game } = walkIn(rows, edit, { scenario: scenarioWithMonsters() })
  const able = change.status === undefined || change.status === 'Ok' ? 2 : 1
  return perform(
    game,
    { type: 'Move', direction: 'Right', pickUp: true },
    { Identifies: Array.from({ length: able }, () => false) },
    using,
  ).game
}
/** 行動可能な者は全員が防御し、敵が1人目を打って、4 のダメージ（眠っていれば8）を与える */
function bitten(game: Game, using: Tables, answers: Answers = {}, hits = true) {
  const able = game.roster.filter(({ status }) => status === 'Ok')
  const actions = able.map(({ id }) => ({ character: id, action: { type: 'Defend' as const } }))
  return perform(
    game,
    { type: 'ResolveRound', actions },
    {
      ...{ MonsterTarget: [0], MonsterInitiative: [2], MonsterHits: [hits] },
      ...(hits && { MonsterDamage: [4] }),
      ...answers,
    },
    using,
  )
}
const seen = (count: number): Answers => ({ Identifies: Array.from({ length: count }, () => false) })
const typesOf = ({ events }: { events: readonly { type: string }[] }) => events.map(({ type }) => type)
const chancesOf = (asked: readonly [string, ...number[]][], wanted: string) =>
  asked.flatMap(([kind, chance]) => (kind === wanted ? [chance] : []))

describe('REQ-196: 敵の打撃の、毒・麻痺・石化', () => {
  test.each([
    ['Poison', { poisoned: true, status: 'Ok', hp: 15 }, 'Poisoned', 2],
    ['Paralyze', { poisoned: false, status: 'Paralyzed', hp: 16 }, 'Paralyzed', 1],
    ['Petrify', { poisoned: false, status: 'Petrified', hp: 16 }, 'Petrified', 1],
  ] as const)('%s: 当たると、耐性で防げなければ受ける', (effect, expected, event, able) => {
    const using = withFoe({ onHit: [effect] })
    const result = bitten(fighting(using), using, { Resist: [false], ...seen(able) })
    expect(result.game.roster[0]).toMatchObject(expected)
    expect(typesOf(result)).toEqual(['MonsterAttacked', event])
    const safe = bitten(fighting(using), using, { Resist: [true], ...seen(2) })
    expect(safe.game.roster[0]).toMatchObject({ poisoned: false, status: 'Ok', hp: 16 })
  })
  test('毒と麻痺は1つ目の耐性、石化は2つ目の耐性で防ぐ（T-03）', () => {
    // FIGHTER の値は、毒が 20 − 1（運）− 3 = 16、石化が 20 − 1 = 19
    const using = withFoe({ onHit: ['Poison', 'Paralyze', 'Petrify'] })
    const { asked } = bitten(fighting(using), using, { Resist: [true, true, true], ...seen(2) })
    const [poison, paralysis, stone] = chancesOf(asked, 'Resist')
    expect([poison, paralysis, stone]).toEqual([4 / 20, 4 / 20, 1 / 20])
  })
  test('外れたら、何も起きない', () => {
    const using = withFoe({ onHit: ['Poison', 'CriticalHit'], drain: 1 })
    expect(typesOf(bitten(fighting(using), using, seen(2), false))).toEqual(['MonsterAttacked'])
  })
  test('ダメージで死亡したら、ほかには何も起きない', () => {
    const using = withFoe({ onHit: ['Poison'], drain: 1 })
    const result = bitten(fighting(using, { hp: 4 }), using, seen(1))
    expect(typesOf(result)).toEqual(['MonsterAttacked', 'Died'])
    expect(result.game.roster[0]).toMatchObject({ level: 1, poisoned: false, status: 'Dead' })
  })
  test('すでに受けているものは、判定しない。眠っている者は、麻痺すると眠りが麻痺に変わる', () => {
    const using = withFoe({ onHit: ['Poison', 'Paralyze'] })
    const game = fighting(using, { poisoned: true, status: 'Asleep' })
    const { game: after } = bitten(game, using, { Resist: [false], ...seen(1) })
    expect(after.roster[0]).toMatchObject({ status: 'Paralyzed', hp: 11 })
  })
  test('同じラウンドで続けて打たれると、麻痺した者は石化しうるが、石化した者は麻痺しない', () => {
    const using = withFoe({ onHit: ['Paralyze', 'Petrify'] })
    const foe = party(8)
    const [one] = foe.groups[0]?.members ?? []
    if (!one || !foe.groups[0]) throw new Error('敵がいない')
    foe.groups[0].members = [one, { ...one }, { ...one }]
    const result = bitten(fighting(using, {}, foe), using, {
      ...{ MonsterTarget: [0, 0, 0], MonsterInitiative: [2, 2, 2], MonsterHits: [true, true, true] },
      ...{ MonsterDamage: [1, 1, 1], ...seen(1) },
      // 1体目の麻痺と石化、2体目の石化。3体目は、何も判定しない
      Resist: [false, true, false],
    })
    expect(typesOf(result)).toEqual([
      ...['MonsterAttacked', 'Paralyzed', 'MonsterAttacked', 'Petrified', 'MonsterAttacked'],
    ])
    expect(result.game.roster[0]).toMatchObject({ status: 'Petrified', hp: 17 })
  })
  test('毒を防ぐ品は、装備していなくても、毒だけを防ぐ', () => {
    const using = withFoe({ onHit: ['Poison', 'Paralyze'] })
    const game = fighting(using, carrying(false, 'mace-pro-poison'))
    const { game: after } = bitten(game, using, { Resist: [false], ...seen(1) })
    expect(after.roster[0]).toMatchObject({ poisoned: false, status: 'Paralyzed' })
  })
  test('全員が麻痺したら、全滅になる', () => {
    const using = withFoe({ onHit: ['Paralyze'] })
    const game = fighting(using)
    const roster = game.roster.map((c) => (c.id === 2 ? { ...c, status: 'Petrified' as const } : c))
    const result = bitten({ ...game, roster }, using, { Resist: [false] })
    expect(result.game.mode).toBe('Town')
    expect(typesOf(result)).toContain('PartyWiped')
  })
})

describe('REQ-197: レベルを下げる打撃', () => {
  const using = withFoe({ drain: 2 })
  test('レベルと HP の上限が下がる。MP は変わらない', () => {
    // 上限は 52 ÷ 5 = 10 をレベルの数だけ
    const before = fighting(using, { level: 5, hp: 50, maxHp: 52, xp: 9000 })
    const result = bitten(before, using, seen(2))
    expect(result.game.roster[0]).toMatchObject({ level: 3, maxHp: 30, hp: 30, status: 'Ok' })
    expect(result.game.roster[0]?.maxMp).toEqual(before.roster[0]?.maxMp)
    expect(result.events[1]).toEqual({ type: 'LevelDrained', character: 1, level: 3 })
    // HP が新しい上限より少なければ、ダメージの分だけ減る
    const weak = bitten(fighting(using, { level: 5, hp: 14, maxHp: 52 }), using, seen(2))
    expect(weak.game.roster[0]).toMatchObject({ hp: 10, maxHp: 30 })
  })
  const totalsOf = (id: string) => tables.experience.classes.find((row) => row.id === id)?.totals ?? []
  test('経験値は、下がったレベルにちょうど届く値まで減る', () => {
    const { game } = bitten(fighting(using, { level: 5, xp: 9000 }), using, seen(2))
    // totals の [n] は、レベル n + 2 に要る値
    expect(game.roster[0]?.xp).toBe(totalsOf('Fighter')[1])
    expect(bitten(fighting(using, { level: 3, xp: 9000 }), using, seen(2)).game.roster[0]?.xp).toBe(0)
  })
  test('盗賊の短刀で、レベルを保って NINJA になった者は、経験値が増える', () => {
    const thief = totalsOf('Thief')[8] ?? 0
    const ninja = totalsOf('Ninja')[7] ?? 0
    const once = withFoe({ drain: 1 })
    expect(ninja).toBeGreaterThan(thief)
    const game = fighting(once, { class: 'Ninja', alignment: 'Evil', level: 10, xp: thief })
    expect(bitten(game, once, seen(2)).game.roster[0]).toMatchObject({ level: 9, xp: ninja })
  })
  test('1回の戦闘で、同じ者には1回まで。次の戦闘では、また下がる', () => {
    const first = bitten(fighting(using, { level: 5 }), using, seen(2)).game
    const second = bitten({ ...first, phase: { kind: 'Input' } }, using, seen(2))
    expect(second.game.roster[0]?.level).toBe(3)
    expect(typesOf(second)).toEqual(['MonsterAttacked'])
    expect(fighting(using).combat?.drained).toEqual([])
    // ほかの者は、同じ戦闘でも下がる
    const roster = first.roster.map((c) => (c.id === 2 ? { ...c, level: 5 } : c))
    const other = bitten({ ...first, roster, phase: { kind: 'Input' } }, using, {
      ...{ MonsterTarget: [1], ...seen(2) },
    })
    expect(other.game.roster[1]?.level).toBe(3)
  })
  test('レベルが1より小さくなるなら、レベル1で死亡する', () => {
    const result = bitten(fighting(using, { level: 2 }), using, seen(1))
    expect(result.game.roster[0]).toMatchObject({ level: 1, hp: 0, status: 'Dead', maxHp: 10 })
    expect(typesOf(result)).toEqual(['MonsterAttacked', 'LifeDrained', 'Died'])
  })
  test('防ぐ品を持っていれば、下がらない', () => {
    const game = fighting(using, { level: 5, ...carrying(false, 'shuriken') })
    expect(bitten(game, using, seen(2)).game.roster[0]?.level).toBe(5)
  })
})

describe('REQ-198: 首切り', () => {
  test('敵の首切り: 耐性で防げなければ、レベル × 2%（50% まで）で死亡する', () => {
    const using = withFoe({ onHit: ['CriticalHit'] })
    const result = bitten(fighting(using), using, { Resist: [false], MonsterBeheads: [true], ...seen(1) })
    expect(result.game.roster[0]).toMatchObject({ hp: 0, status: 'Dead' })
    expect(typesOf(result)).toEqual(['MonsterAttacked', 'Beheaded', 'Died'])
    expect(chancesOf(result.asked, 'MonsterBeheads')).toEqual([0.02])
    expect(chancesOf(result.asked, 'Resist')).toEqual([4 / 20])
    expect(bitten(fighting(using), using, { Resist: [true], ...seen(2) }).game.roster[0]?.hp).toBe(16)
    const strong = withFoe({ onHit: ['CriticalHit'], hp: { count: 40, sides: 1, bonus: 0 } })
    const { asked, game } = bitten(fighting(strong), strong, {
      ...{ Resist: [false], MonsterBeheads: [false], ...seen(2) },
    })
    expect(chancesOf(asked, 'MonsterBeheads')).toEqual([0.5])
    expect(game.roster[0]?.status).toBe('Ok')
  })

  /** 1人目が打って、敵は眠っている */
  const strike = (change: Partial<Character>, answers: Answers, using = tables) =>
    perform(
      fighting(using, change, party(30, 'Asleep')),
      {
        type: 'ResolveRound',
        actions: [
          { character: 1, action: { type: 'Fight', target: { monsterParty: FOE, group: 0 } } },
          { character: 2, action: { type: 'Defend' } },
        ],
      },
      { MemberInitiative: [0], ...answers },
      using,
    )
  const NINJA: Partial<Character> = { class: 'Ninja', alignment: 'Evil', level: 4 }
  const hit = { MemberHits: [true, false], MemberDamage: [1, 1] }
  const reward = { ChestTrapKind: [0], ChestGold: [2, 3], ChestGoldMultiplier: [1], ChestHasItem: [false] }
  test('NINJA の首切り: 1回でも当たれば、敵のレベルに応じた確率で倒す', () => {
    const result = strike(NINJA, { ...hit, MemberBeheads: [true], ...reward })
    expect(typesOf(result).slice(0, 3)).toEqual(['MemberAttacked', 'FoeBeheaded', 'CombatWon'])
    expect(floorOf(result.game).monsters).toEqual([])
    // レベル 4 × 2% と、(35 − 11 − 敵のレベル 1) ÷ 35
    expect(chancesOf(result.asked, 'MemberBeheads')[0]).toBeCloseTo((0.08 * 23) / 35)
  })
  test('首をはねる品は、装備していればどのクラスでも働く。確率は 50% まで', () => {
    const items = tables.items.items.map((row) => ({ ...row, criticalHit: row.id === 'long-sword' }))
    const using: Tables = { ...tables, items: { items } }
    const one = { MemberHits: [true], ...seen(2) }
    const { asked } = strike(
      { ...carrying(true, 'long-sword'), level: 4 },
      { ...one, MemberDamage: [1], MemberBeheads: [false] },
      using,
    )
    expect(chancesOf(asked, 'MemberBeheads')[0]).toBeCloseTo((0.08 * 23) / 35)
    strike(carrying(false, 'long-sword'), { ...one, MemberDamage: [1, 1] }, using)
    expect(memberBeheadingChance(40, 1, tables)).toBeCloseTo((0.5 * 23) / 35)
  })
  test('当たらなければ判定しない。強すぎる敵の首は、はねられない', () => {
    strike(NINJA, { MemberHits: [false, false], ...seen(2) })
    const using = withFoe({ hp: { count: 24, sides: 1, bonus: 0 } })
    const { asked } = strike(NINJA, { ...hit, MemberBeheads: [false], ...seen(2) }, using)
    expect(chancesOf(asked, 'MemberBeheads')).toEqual([0])
  })
  test('ほかのクラスは首をはねない。属性の合わない品を装備した NINJA も、はねない', () => {
    strike({}, { MemberHits: [true], MemberDamage: [1, 1], ...seen(2) })
    strike({ ...NINJA, ...carrying(true, 'neutral-plate-plus-2') }, { ...hit, ...seen(2) })
  })
})

describe('REQ-199: 種類への防御', () => {
  const using = withFoe({ kind: 'Undead', onHit: ['Paralyze'] })
  const ring = carrying(false, 'ring-pro-undead')
  const actions = [1, 2].map((character) => ({ character, action: { type: 'Defend' as const } }))
  test('持っているだけで、その種類の敵の打撃を 75% で防ぐ。防がれた敵は、何もしない', () => {
    const { game, events, asked } = perform(
      fighting(using, ring),
      { type: 'ResolveRound', actions },
      { MonsterTarget: [0], MonsterInitiative: [2], WardHolds: [true], ...seen(2) },
      using,
    )
    expect(game.roster[0]).toMatchObject({ hp: 20, status: 'Ok' })
    expect(events).toEqual([
      { type: 'AttackWarded', foe: { monsterId: 'm1', identified: true }, character: 1 },
    ])
    expect(chancesOf(asked, 'WardHolds')).toEqual([0.75])
  })
  test('防げなければ、ふつうに打撃を受ける。ほかの種類の敵には、判定しない', () => {
    const failed = bitten(fighting(using, ring), using, { WardHolds: [false], Resist: [true], ...seen(2) })
    expect(failed.game.roster[0]?.hp).toBe(16)
    const animal = withFoe({ kind: 'Animal' })
    expect(bitten(fighting(animal, ring), animal, seen(2)).game.roster[0]?.hp).toBe(16)
  })
})

describe('REQ-200: 持っているだけで HP が増減する品', () => {
  const walking = (change: Partial<Character>): Game => {
    const edit = ({ first, save }: Parts) => {
      Object.assign(first, HERO, change)
      save.roster.push({ ...character(2, '2人目'), ...HERO })
      save.party.members.push(2)
    }
    return walkIn(['--------', '|<>.@..|', '--------'], edit).game
  }
  const waited = (change: Partial<Character>) => perform(walking(change), { type: 'Wait' }, {}, tables)
  const hpAfter = (change: Partial<Character>) => waited(change).game.roster[0]?.hp
  test('毎ターン、合計の分だけ増減する。装備していなくても働き、上限は超えない', () => {
    expect(hpAfter({ hp: 10, ...carrying(false, 'ring-of-healing') })).toBe(11)
    expect(hpAfter({ hp: 20, ...carrying(false, 'ring-of-healing') })).toBe(20)
    expect(hpAfter({ hp: 10, ...carrying(false, 'deadly-ring', 'ring-of-healing') })).toBe(8)
  })
  test('REQ-174: 毒と合わせて計算する。回復の指輪は、毒を打ち消す', () => {
    expect(hpAfter({ hp: 1, poisoned: true, ...carrying(false, 'ring-of-healing') })).toBe(1)
    expect(hpAfter({ hp: 10, poisoned: true, ...carrying(false, 'deadly-ring') })).toBe(6)
  })
  test('HP がなくなれば死亡する。死亡している者は、回復しない', () => {
    const result = waited({ hp: 3, ...carrying(false, 'deadly-ring') })
    expect(result.game.roster[0]).toMatchObject({ hp: 0, status: 'Dead' })
    expect(result.events).toEqual([{ type: 'Died', character: 1 }])
    expect(hpAfter({ hp: 0, status: 'Dead', ...carrying(false, 'ring-of-healing') })).toBe(0)
  })
  test('戦闘のラウンドでも働く', () => {
    const game = fighting(tables, { hp: 10, ...carrying(false, 'ring-of-healing') })
    expect(bitten(game, tables, seen(2), false).game.roster[0]?.hp).toBe(11)
  })
})

describe('REQ-201: 敵の HP の回復', () => {
  // 1d4 なので、最大は 4
  const using = withFoe({ regeneration: 2 })
  const hpAfter = (hp: number) =>
    floorOf(bitten(fighting(using, {}, party(hp)), using, seen(2), false).game).monsters[0]?.groups[0]
      ?.members[0]?.hp
  test('ラウンドの終わりに回復し、T-09 のダイスの最大を超えない', () => {
    expect([hpAfter(1), hpAfter(3), hpAfter(4)]).toEqual([3, 4, 4])
  })
  test('移動画面では回復しない', () => {
    const asleep = { ...party(1, 'Asleep'), mode: 'IdleAsleep' as const, x: 5 }
    const { game } = walkIn(
      ['--------', '|<>@...|', '|......|', '--------'],
      ({ floor }) => {
        floor.monsters = [asleep]
      },
      { scenario: scenarioWithMonsters() },
    )
    const { dice } = queuedDice({ MonsterWakes: [false] })
    const data = { rules, tables: using }
    const context = { ...data, dice, createDungeon: noDungeon }
    const after = advance({ ...game, phase: { kind: 'MonsterPhase' } }, context).game
    expect(floorOf(after).monsters[0]?.groups[0]?.members[0]?.hp).toBe(1)
  })
})
