import { describe, expect, test } from 'vitest'
import type { Game, Phase } from '../../src/domain/game.ts'
import { DEFAULT_SETTINGS, toSaveData } from '../../src/domain/save.ts'
import type { Tables } from '../../src/domain/tables.ts'
import type { Generation } from '../../src/domain/roster.ts'
import type { Command, Reason } from '../../src/domain/turn.ts'
import type { Attributes, Character } from '../../src/generated/save-data.ts'
import { character } from '../schema/sample.ts'
import { addMember, gameIn, MODES, queuedDice, rules, tables, withPhase } from './games.ts'
import { accepted, expectRejected, find } from './operate.ts'

// 訓練所と酒場（Issue #18）。期待する値は、T-01〜03, 07 から手で計算したもの

/** 1人目（id 1、Good）だけがパーティにいる街に、パーティにいない2人目を加え、change で変える */
const withSecond = (change: Partial<Character> = {}): Game =>
  gameIn('Town', (g) => g.roster.push({ ...character(2, '2人目'), ...change }))

const start = (change: Partial<Extract<Command, { type: 'StartCreation' }>> = {}): Command => ({
  ...{ type: 'StartCreation', name: '勇者', race: 'Human', alignment: 'Good', generation: 'Teens' },
  ...change,
})
const NONE: Attributes = { strength: 0, iq: 0, piety: 0, vitality: 0, agility: 0, luck: 0 }
const create = (chosen: Character['class'], allocation: Partial<Attributes>): Command => ({
  type: 'CreateCharacter',
  class: chosen,
  allocation: { ...NONE, ...allocation },
})
/** ボーナス点を配分する直前の状態 */
const allocating = (
  race: Character['race'],
  alignment: Character['alignment'],
  bonus: number,
  game: Game = gameIn('Town'),
  generation: Generation = 'Teens',
): Game => withPhase(game, { kind: 'BonusAllocation', name: '勇者', race, alignment, generation, bonus })

describe('REQ-18: 作成の始まり。名前・種族・属性・年代を決めると、ボーナス点が決まる', () => {
  test.each([
    // 1d4+6。20 未満の間、1/11 で 10 を足すことを繰り返す
    { rolled: 1, extra: [false], bonus: 7 },
    { rolled: 4, extra: [false], bonus: 10 },
    { rolled: 3, extra: [true, false], bonus: 19 },
    { rolled: 4, extra: [true], bonus: 20 },
    { rolled: 1, extra: [true, true], bonus: 27 },
  ])('1d4 が $rolled、追加の抽選が $extra なら $bonus 点', ({ rolled, extra, bonus }) => {
    const before = gameIn('Town')
    const { dice, asked, unused } = queuedDice({ BonusPoints: [rolled], ExtraBonusPoints: extra })
    // 選択待ちになるだけで、名簿はまだ変わらない
    expect(accepted(before, start(), dice)).toEqual(allocating('Human', 'Good', bonus, before))
    expect(asked).toEqual([['BonusPoints', 1, 4], ...extra.map(() => ['ExtraBonusPoints', 1 / 11])])
    expect(unused()).toBe(0)
  })

  test.each<{ generation: Generation; extra: boolean[]; bonus: number }>([
    { generation: 'Teens', extra: [false], bonus: 9 },
    { generation: 'Twenties', extra: [false], bonus: 19 },
    // 年代の分を先に足すと、20 以上になって抽選が起きない
    { generation: 'Thirties', extra: [false], bonus: 29 },
    { generation: 'Forties', extra: [true, false], bonus: 49 },
    { generation: 'Forties', extra: [true, true], bonus: 59 },
  ])('$generation の分は、追加の抽選 $extra が終わった後に足して $bonus 点', (row) => {
    const { generation, extra, bonus } = row
    const before = gameIn('Town')
    const { dice, unused } = queuedDice({ BonusPoints: [3], ExtraBonusPoints: extra })
    const expected = allocating('Human', 'Good', bonus, before, generation)
    expect(accepted(before, start({ generation }), dice)).toEqual(expected)
    expect(unused()).toBe(0)
  })

  test('配分できる分を超えるボーナス点は切り捨て、使い切れるようにする', () => {
    // ハーフリングの能力値の合計は 50 で、18 × 6 = 108 まで 58
    const { dice } = queuedDice({ BonusPoints: [3], ExtraBonusPoints: [true, true] })
    const game = accepted(gameIn('Town'), start({ race: 'Halfling', generation: 'Forties' }), dice)
    expect(game.phase).toMatchObject({ bonus: 58 })
    const all = { strength: 13, iq: 11, piety: 11, vitality: 12, agility: 8, luck: 3 }
    const rolls = { StartingAge: [1], StartingHpReduced: [false, false], StartingGold: [1] }
    const made = accepted(game, create('Fighter', all), queuedDice(rolls).dice)
    expect(Object.values(find(made, made.nextId - 1).attributes)).toEqual([18, 18, 18, 18, 18, 18])
  })

  test('やめると、名簿は変わらず入力待ちに戻る', () => {
    const before = gameIn('Town')
    expect(accepted(allocating('Human', 'Good', 9, before), { type: 'CancelCreation' })).toEqual(before)
  })

  test('REQ-07: 配分を決めるまで、ほかの操作とセーブはできない', () => {
    const game = allocating('Human', 'Good', 9)
    for (const command of COMMANDS) expectRejected(game, command, 'Busy')
    expect(toSaveData(game, DEFAULT_SETTINGS)).toEqual({ type: 'Rejected', reason: 'Busy' })
  })

  test('始めていない作成は、決めることもやめることもできない', () => {
    expectRejected(gameIn('Town'), create('Fighter', { strength: 9 }), 'WrongMode')
    expectRejected(gameIn('Town'), { type: 'CancelCreation' }, 'WrongMode')
  })

  test.each<Phase>([
    { kind: 'MonsterPhase' },
    { kind: 'JoinPhase' },
    { kind: 'WarpChoice', warp: 'w1', monstersNext: true },
    { kind: 'FriendlyChoice', monsterParty: 101, pickUp: true },
  ])('REQ-07: ほかの途中の状態（$kind）は、作成の操作で終わらない', (phase) => {
    const game = withPhase(gameIn('Exploration'), phase)
    expectRejected(game, create('Fighter', { strength: 9 }), 'Busy')
    expectRejected(game, { type: 'CancelCreation' }, 'Busy')
  })
})

describe('REQ-21: 名前', () => {
  test.each<[string, string, Reason]>([
    ['空', '', 'InvalidName'],
    ['空白だけ', ' \u3000\t', 'InvalidName'],
    ['見えない文字だけ', '\u200b\u2060', 'InvalidName'],
    ['17文字', 'あ'.repeat(17), 'InvalidName'],
    ['サロゲートペアの17文字', '𠮷'.repeat(17), 'InvalidName'],
    ['既存の名前', '魔法使いティム', 'NameTaken'],
    ['前後の空白を除くと既存の名前', '\u3000魔法使いティム ', 'NameTaken'],
  ])('%s は拒否する', (_label, name, reason) => {
    expectRejected(gameIn('Town'), start({ name }), reason)
  })

  test.each([
    ['全角16文字', 'あ'.repeat(16)],
    ['半角16文字', 'a'.repeat(16)],
    ['サロゲートペアの16文字', '𠮷'.repeat(16)],
    ['全角と半角の混在', 'Tim 魔法使い'],
  ])('%s は使える', (_label, name) => {
    const { dice } = queuedDice({ BonusPoints: [1], ExtraBonusPoints: [false] })
    expect(accepted(gameIn('Town'), start({ name }), dice).phase).toMatchObject({ name })
  })

  test('合成済みの形に揃えてから数え、重複も調べる', () => {
    const { dice } = queuedDice({ BonusPoints: [1], ExtraBonusPoints: [false] })
    const { phase } = accepted(gameIn('Town'), start({ name: 'カ\u3099'.repeat(16) }), dice)
    expect(phase).toMatchObject({ name: 'ガ'.repeat(16) })
    expectRejected(withSecond({ name: 'ガイ' }), start({ name: 'カ\u3099イ' }), 'NameTaken')
  })

  test('前後の空白を除いてから数え、途中の空白は残す', () => {
    const { dice } = queuedDice({ BonusPoints: [1], ExtraBonusPoints: [false] })
    const name = 'あ'.repeat(15)
    const { phase } = accepted(gameIn('Town'), start({ name: `\u3000あ ${name.slice(1)} ` }), dice)
    expect(phase).toMatchObject({ name: `あ ${name.slice(1)}` })
  })
})

test('REQ-22: 名簿が20人なら作成を始められない。19人なら始められる', () => {
  const withRoster = (count: number) =>
    gameIn('Town', (g) => {
      for (let id = 2; id <= count; id++) g.roster.push(character(id, `仲間${id}`))
    })
  expectRejected(withRoster(20), start(), 'RosterFull')
  const { dice } = queuedDice({ BonusPoints: [1], ExtraBonusPoints: [false] })
  expect(accepted(withRoster(19), start(), dice).phase.kind).toBe('BonusAllocation')
  // 人数は rules から読む
  expectRejected(withRoster(3), start(), 'RosterFull', { ...rules.limits, roster: 3 })
})

describe('REQ-18: 配分とクラスを決めると、名簿に加わる', () => {
  test('人間の戦士', () => {
    const before = gameIn('Town')
    const { dice, asked, unused } = queuedDice({
      StartingAge: [273],
      StartingHpReduced: [false, false],
      StartingGold: [11],
    })
    const after = accepted(
      allocating('Human', 'Good', 9, before),
      create('Fighter', { strength: 3, vitality: 6 }),
      dice,
    )
    const made: Character = {
      ...{ id: before.nextId, name: '勇者', race: 'Human', alignment: 'Good', class: 'Fighter' },
      attributes: { strength: 11, iq: 8, piety: 5, vitality: 14, agility: 8, luck: 9 },
      // 1d312+727 週、1d100+89 ゴールド
      ...{ age: 1000, gold: 100 },
      ...{ level: 1, xp: 0, hp: 10, maxHp: 10 },
      mp: { Mage: [0, 0, 0, 0, 0, 0, 0], Priest: [0, 0, 0, 0, 0, 0, 0] },
      maxMp: { Mage: [0, 0, 0, 0, 0, 0, 0], Priest: [0, 0, 0, 0, 0, 0, 0] },
      ...{ knownSpells: [], inventory: [] },
      ...{ status: 'Ok', poisoned: false, silenced: false, abrielUnlocked: false, honored: false },
    }
    // パーティには入らない
    expect(after).toEqual({ ...before, nextId: before.nextId + 1, roster: [...before.roster, made] })
    expect([...asked].sort()).toEqual([
      ['StartingAge', 1, 312],
      ['StartingGold', 1, 100],
      ['StartingHpReduced', 0.5],
      ['StartingHpReduced', 0.5],
    ])
    expect(unused()).toBe(0)
  })

  test.each<[Generation, number, number]>([
    ['Teens', 14, 19],
    ['Twenties', 20, 24],
    ['Thirties', 30, 34],
    ['Forties', 40, 44],
  ])('%s は、%i 歳の初めから %i 歳の終わりまでで始まる', (generation, from, to) => {
    const ageOf = (roll: number) => {
      const rolls = { StartingAge: [roll], StartingHpReduced: [false, false], StartingGold: [1] }
      const { dice, asked } = queuedDice(rolls)
      const before = allocating('Human', 'Good', 9, gameIn('Town'), generation)
      const after = accepted(before, create('Fighter', { strength: 3, vitality: 6 }), dice)
      expect(asked).toContainEqual(['StartingAge', 1, (to - from + 1) * 52])
      return find(after, after.nextId - 1).age
    }
    expect(ageOf(1)).toBe(from * 52)
    expect(ageOf((to - from + 1) * 52)).toBe((to + 1) * 52 - 1)
  })

  const fixed = (reduced: [boolean, boolean] = [false, false]) =>
    queuedDice({ StartingAge: [1], StartingHpReduced: reduced, StartingGold: [1] }).dice
  const last = (game: Game) => find(game, game.nextId - 1)

  test.each<{
    chosen: Character['class']
    allocation: Partial<Attributes>
    spells: string[]
    mp: [number, number]
  }>([
    { chosen: 'Mage', allocation: { luck: 9 }, spells: ['halito', 'katino'], mp: [2, 0] },
    { chosen: 'Priest', allocation: { piety: 1, luck: 8 }, spells: ['dios', 'badios'], mp: [0, 2] },
    // 僧侶の呪文は、レベル4から
    { chosen: 'Bishop', allocation: { piety: 2, luck: 7 }, spells: ['halito', 'katino'], mp: [2, 0] },
  ])('$chosen は、最初の呪文と満タンの MP を持つ', ({ chosen, allocation, spells, mp }) => {
    // エルフの知恵と信仰心は 10
    const game = allocating('Elf', 'Good', 11)
    const made = last(accepted(game, create(chosen, { iq: 2, ...allocation }), fixed()))
    expect([...made.knownSpells].sort()).toEqual([...spells].sort())
    const [mage, priest] = mp
    expect(made.maxMp).toEqual({ Mage: [mage, 0, 0, 0, 0, 0, 0], Priest: [priest, 0, 0, 0, 0, 0, 0] })
    expect(made.mp).toEqual(made.maxMp)
  })

  test.each<[Character['class'], Character['alignment'], number]>([
    // T-03 の initialHp。人間の生命力は 8（配分しても 15 まで）なら修正はない
    ['Fighter', 'Neutral', 10],
    ['Mage', 'Evil', 4],
    ['Priest', 'Evil', 8],
    ['Thief', 'Neutral', 6],
    ['Bishop', 'Evil', 6],
    // 生命力 18 の修正 +3
    ['Samurai', 'Neutral', 19],
    ['Lord', 'Good', 13],
    ['Ninja', 'Evil', 9],
  ])('REQ-19: %s（%s）を作れる。HP は %i', (chosen, alignment, hp) => {
    const minimum = tables.classRequirements.classes.find(({ id }) => id === chosen)?.minimum ?? NONE
    const base = { strength: 8, iq: 8, piety: 5, vitality: 8, agility: 8, luck: 9 }
    const elite = ['Samurai', 'Lord', 'Ninja'].includes(chosen)
    const allocation = Object.fromEntries(
      Object.entries(base).map(([key, value]) => {
        const target = elite ? 18 : minimum[key as keyof Attributes]
        return [key, Math.max(0, target - value)]
      }),
    )
    const bonus = Object.values(allocation).reduce((sum, points) => sum + points, 0)
    const made = last(accepted(allocating('Human', alignment, bonus), create(chosen, allocation), fixed()))
    expect(made).toMatchObject({ class: chosen, alignment, hp, maxHp: hp })
  })

  test.each<{ reduced: [boolean, boolean]; hp: number }>([
    // 10 に、生命力 18 の修正 +3。減らすたびに 90%（端数切り捨て）
    { reduced: [false, false], hp: 13 },
    { reduced: [true, false], hp: 11 },
    { reduced: [false, true], hp: 11 },
    { reduced: [true, true], hp: 9 },
  ])('HP は、生命力の修正の後に2回まで減る: $reduced なら $hp', ({ reduced, hp }) => {
    const game = allocating('Dwarf', 'Good', 9)
    const made = last(accepted(game, create('Fighter', { strength: 1, vitality: 8 }), fixed(reduced)))
    expect(made).toMatchObject({ hp, maxHp: hp })
  })

  test('HP は 2 を下回らない', () => {
    const weak: Tables = {
      ...tables,
      classAbilities: {
        ...tables.classAbilities,
        classes: tables.classAbilities.classes.map((row) => ({ ...row, initialHp: 2 })),
      },
    }
    const game = allocating('Dwarf', 'Good', 1)
    const made = last(
      accepted(game, create('Fighter', { strength: 1 }), fixed([true, true]), { tables: weak }),
    )
    expect(made).toMatchObject({ hp: 2, maxHp: 2 })
  })

  test.each<[string, Partial<Attributes>]>([
    ['点が余っている', { strength: 8 }],
    ['点が足りない', { strength: 10 }],
    ['負の配分', { strength: 10, iq: -1 }],
    ['整数でない配分', { strength: 8.5, iq: 0.5 }],
  ])('REQ-18: 使い切っていない配分は拒否する: %s', (_label, allocation) => {
    expectRejected(allocating('Human', 'Good', 9), create('Fighter', allocation), 'InvalidAllocation')
  })

  test('能力値は 18 を超えられない。18 ちょうどにはできる', () => {
    // 人間の力は 8
    expectRejected(allocating('Human', 'Good', 11), create('Fighter', { strength: 11 }), 'InvalidAllocation')
    const game = allocating('Human', 'Good', 10)
    expect(last(accepted(game, create('Fighter', { strength: 10 }), fixed())).attributes.strength).toBe(18)
  })

  test.each<[string, Character['alignment'], Character['class'], Partial<Attributes>]>([
    ['力が 1 足りない', 'Good', 'Fighter', { strength: 2, iq: 7 }],
    ['知恵が 1 足りない', 'Good', 'Mage', { iq: 2, luck: 7 }],
    ['Good の盗賊', 'Good', 'Thief', { agility: 9 }],
    ['Neutral の僧侶', 'Neutral', 'Priest', { piety: 9 }],
  ])('REQ-20: 条件を満たさないクラスは選べない: %s', (_label, alignment, chosen, allocation) => {
    expectRejected(allocating('Human', alignment, 9), create(chosen, allocation), 'ClassUnavailable')
  })
})

describe('REQ-23, REQ-117: 転職', () => {
  const change = (to: Character['class'], id = 2): Command => ({
    ...{ type: 'ChangeClass', character: id },
    class: to,
  })
  const attributes: Attributes = { strength: 18, iq: 15, piety: 15, vitality: 16, agility: 14, luck: 12 }
  const points = (mage: number[], priest: number[]) => ({
    Mage: [...mage, 0, 0, 0, 0, 0, 0, 0].slice(0, 7),
    Priest: [...priest, 0, 0, 0, 0, 0, 0, 0].slice(0, 7),
  })
  const veteran: Partial<Character> = {
    ...{ attributes, age: 1500, level: 9, xp: 90000, hp: 20, maxHp: 31, gold: 777 },
    ...{ mp: points([3, 1], []), maxMp: points([5, 4], []) },
    // BOLATU だけがレベル2
    knownSpells: ['halito', 'katino', 'dumapic', 'bolatu'],
  }
  const years = (rolled: number) => queuedDice({ ClassChangeYears: [rolled] })

  test('レベル・経験値・能力値・MP が戻り、年を取る。HP と覚えた呪文とお金は残る', () => {
    const before = withSecond(veteran)
    const { dice, asked } = years(3)
    const after = accepted(before, change('Priest'), dice)
    expect(asked).toEqual([['ClassChangeYears', 1, 3]])
    expect(find(after, 2)).toEqual({
      ...find(before, 2),
      class: 'Priest',
      ...{ level: 1, xp: 0 },
      // エルフの初期値
      attributes: { strength: 7, iq: 10, piety: 10, vitality: 6, agility: 9, luck: 6 },
      // 252 週と、1d3-1 年
      age: 1500 + 252 + 2 * 52,
      knownSpells: ['halito', 'katino', 'dumapic', 'bolatu', 'dios'],
      mp: points([], []),
      // 覚えている呪文の数を下回らない
      maxMp: points([3, 1], [1]),
      inventory: find(before, 2).inventory.map((entry) => ({ ...entry, equipped: false })),
    })
    // ほかの者は変わらない
    expect({ ...after, roster: [] }).toEqual({ ...before, roster: [] })
    expect(find(after, 1)).toEqual(find(before, 1))
  })

  test('1d3 が 1 なら、252 週だけ進む', () => {
    expect(find(accepted(withSecond(veteran), change('Priest'), years(1).dice), 2).age).toBe(1500 + 252)
  })

  test('転職で覚える呪文をすでに知っていれば、増えない', () => {
    const priest = withSecond({ ...veteran, class: 'Priest', knownSpells: ['dios', 'katino'] })
    const after = accepted(priest, change('Mage'), years(1).dice)
    expect([...find(after, 2).knownSpells].sort()).toEqual(['dios', 'katino'])
  })

  test('呪文を知らなくても、MP の上限は式の値になる', () => {
    const fighter = withSecond({ ...veteran, class: 'Fighter', knownSpells: [] })
    const after = find(accepted(fighter, change('Bishop'), years(1).dice), 2)
    expect(after).toMatchObject({ knownSpells: [], mp: points([], []), maxMp: points([1], []) })
  })

  test.each(['strength', 'iq', 'piety', 'vitality', 'agility', 'luck'] as const)(
    'REQ-20: LORD の条件に、%s が 1 足りなければ拒否する',
    (key) => {
      // T-02 の LORD の条件ちょうど
      const enough: Attributes = { strength: 15, iq: 12, piety: 12, vitality: 15, agility: 14, luck: 15 }
      const candidate = (own: Attributes) => withSecond({ ...veteran, attributes: own })
      expect(find(accepted(candidate(enough), change('Lord'), years(1).dice), 2).class).toBe('Lord')
      expectRejected(candidate({ ...enough, [key]: enough[key] - 1 }), change('Lord'), 'ClassUnavailable')
    },
  )

  test('REQ-141, INV-25: ABRIEL は使えるままで、MP の上限にも数える', () => {
    const before = withSecond({ ...veteran, abrielUnlocked: true, honored: true })
    const after = find(accepted(before, change('Fighter'), years(1).dice), 2)
    expect(after.abrielUnlocked).toBe(true)
    expect(after.honored).toBe(true)
    expect(after.maxMp).toEqual(points([3, 1, 0, 0, 0, 0, 1], []))
  })

  test('呪われて外せない品だけは、装備したまま。呪いが判明していても、装備していなければそのまま', () => {
    const entry = (id: number, equipped: boolean, curseKnown: boolean) => ({
      item: { id, definitionId: 'staff', quantity: 1, curseKnown },
      equipped,
    })
    const helmet = entry(12, true, false)
    helmet.item.definitionId = 'diadem-of-malor'
    const inventory = [entry(11, true, true), helmet, entry(13, false, true)]
    const after = accepted(withSecond({ ...veteran, inventory }), change('Priest'), years(1).dice)
    expect(find(after, 2).inventory.map((e) => [e.item.id, e.equipped])).toEqual([
      [11, true],
      [12, false],
      [13, false],
    ])
  })

  test('パーティにいる者も転職できる', () => {
    const before = gameIn('Town', (g) => {
      addMember(g, veteran)
    })
    const after = accepted(before, change('Fighter'), years(1).dice)
    expect(after.party).toEqual(before.party)
    expect(find(after, 2).class).toBe('Fighter')
  })

  test.each<[string, Partial<Character>, Character['class'], Reason]>([
    ['今と同じクラス', {}, 'Mage', 'SameClass'],
    ['能力値が足りない', { attributes: { ...attributes, strength: 10 } }, 'Fighter', 'ClassUnavailable'],
    ['属性が合わない', {}, 'Thief', 'ClassUnavailable'],
    ['死亡している', { status: 'Dead', hp: 0 }, 'Priest', 'NotOk'],
    ['石化している', { status: 'Petrified' }, 'Priest', 'NotOk'],
    ['麻痺している', { status: 'Paralyzed' }, 'Priest', 'NotOk'],
    ['灰になっている', { status: 'Ashes', hp: 0 }, 'Priest', 'NotOk'],
    ['消失している', { status: 'Lost', hp: 0 }, 'Priest', 'NotOk'],
  ])('拒否する: %s', (_label, extra, to, reason) => {
    expectRejected(withSecond({ ...veteran, ...extra }), change(to), reason)
  })
})

describe('REQ-188: 名前の変更', () => {
  const rename = (character: number, name: string): Command => ({ type: 'RenameCharacter', character, name })

  test('パーティにいてもいなくても変えられ、名前のほかは何も変わらない', () => {
    const before = withSecond()
    for (const id of [1, 2]) {
      const roster = before.roster.map((c) => (c.id === id ? { ...c, name: '黒騎士' } : c))
      expect(accepted(before, rename(id, '黒騎士'))).toEqual({ ...before, roster })
    }
  })
  test.each<Partial<Character>>([
    { status: 'Dead', hp: 0 },
    { status: 'Lost', hp: 0 },
    { status: 'Paralyzed' },
  ])('行動可能でない者も変えられる: %o', (change) => {
    expect(find(accepted(withSecond(change), rename(2, '黒騎士')), 2)).toMatchObject({
      ...change,
      name: '黒騎士',
    })
  })
  test('REQ-21: 作成と同じ形に揃えて登録する', () => {
    expect(find(accepted(withSecond(), rename(2, ' か\u3099い  ')), 2).name).toBe('がい')
  })
  test.each<[string, string, Reason]>([
    ['空', '', 'InvalidName'],
    ['空白だけ', ' 　', 'InvalidName'],
    ['17文字', 'あ'.repeat(17), 'InvalidName'],
    ['ほかの者と同じ', '2人目', 'NameTaken'],
    ['揃えるとほかの者と同じ', ' 2人目 ', 'NameTaken'],
  ])('REQ-21: 拒否する: %s', (_label, name, reason) => {
    expectRejected(withSecond(), rename(1, name), reason)
  })
  test('自分の今の名前なら、重複とみなさない', () => {
    const before = withSecond()
    expect(accepted(before, rename(2, '2人目'))).toEqual(before)
  })
})

describe('REQ-24, REQ-154: 削除', () => {
  const remove = (id: number, confirmed = true): Command => ({
    ...{ type: 'DeleteCharacter', character: id },
    confirmed,
  })
  test('確認されると、持ち物ごと名簿から除く', () => {
    expect(accepted(withSecond(), remove(2))).toEqual(gameIn('Town'))
  })
  test('確認していなければ拒否する', () => {
    expectRejected(withSecond(), remove(2, false), 'NeedsConfirmation')
  })
  test('消失した者も除ける', () => {
    expect(accepted(withSecond({ status: 'Lost', hp: 0 }), remove(2))).toEqual(gameIn('Town'))
  })
  test('REQ-154: パーティにいれば、確認する前に拒否する', () => {
    expectRejected(withSecond(), remove(1), 'InParty')
    expectRejected(withSecond(), remove(1, false), 'InParty')
  })
})

describe('REQ-09, REQ-10: 編成', () => {
  const add = (id: number): Command => ({ type: 'AddToParty', character: id })
  const remove = (id: number): Command => ({ type: 'RemoveFromParty', character: id })

  test('列の末尾に加わる', () => {
    const before = withSecond()
    expect(accepted(before, add(2))).toEqual({ ...before, party: { ...before.party, members: [1, 2] } })
  })
  test('外すと、残りの並び順は変わらない', () => {
    const before = gameIn('Town', (g) => {
      g.roster.push(character(2, '2人目'), character(3, '3人目'))
      g.party.members = [3, 1, 2]
    })
    expect(accepted(before, remove(1))).toEqual({ ...before, party: { ...before.party, members: [3, 2] } })
  })
  test('最後の1人も外せる', () => {
    expect(accepted(withSecond(), remove(1)).party.members).toEqual([])
  })
  test('死亡している者も加えられる（寺院に運ぶため）', () => {
    expect(accepted(withSecond({ status: 'Dead', hp: 0 }), add(2)).party.members).toEqual([1, 2])
  })
  test('REQ-10: 7人目は拒否し、6人目は加えられる', () => {
    const withParty = (count: number) =>
      gameIn('Town', (g) => {
        for (let id = 2; id <= 7; id++) g.roster.push(character(id, `仲間${id}`))
        g.party.members = [1, 2, 3, 4, 5, 6].slice(0, count)
      })
    expectRejected(withParty(6), add(7), 'PartyFull')
    expect(accepted(withParty(5), add(7)).party.members).toEqual([1, 2, 3, 4, 5, 7])
    // 満員でも、すでにいる者なら重複を理由にする
    expectRejected(withParty(6), add(1), 'AlreadyInParty')
    // 人数は rules から読む
    expectRejected(withParty(2), add(7), 'PartyFull', { ...rules.limits, party: 2 })
  })
  test('REQ-10: 重複は拒否する', () => {
    expectRejected(withSecond(), add(1), 'AlreadyInParty')
  })
  test.each<[Character['alignment'], Character['alignment'], boolean]>([
    ['Good', 'Evil', false],
    ['Evil', 'Good', false],
    ['Good', 'Good', true],
    ['Evil', 'Evil', true],
    ['Neutral', 'Good', true],
    ['Neutral', 'Evil', true],
    ['Good', 'Neutral', true],
    ['Evil', 'Neutral', true],
  ])('REQ-10: %s のパーティに %s: %s', (first, second, allowed) => {
    const game = gameIn('Town', (g) => {
      g.roster = [
        { ...character(1, '1人目'), alignment: first },
        { ...character(2, '2人目'), alignment: second },
      ]
    })
    if (allowed) expect(accepted(game, add(2)).party.members).toEqual([1, 2])
    else expectRejected(game, add(2), 'AlignmentConflict')
  })
  test('REQ-10: 先頭が Neutral でも、Good と Evil は混在できない', () => {
    const game = gameIn('Town', (g) => {
      g.roster = (['Neutral', 'Good', 'Evil'] as const).map((alignment, i) => ({
        ...character(i + 1, `${i + 1}人目`),
        alignment,
      }))
      g.party.members = [1, 2]
    })
    expectRejected(game, add(3), 'AlignmentConflict')
  })
  test('パーティにいない者は外せない', () => {
    expectRejected(withSecond(), remove(2), 'NotInParty')
  })
})

const COMMANDS: Command[] = [
  start(),
  { type: 'ChangeClass', character: 2, class: 'Priest' },
  { type: 'DeleteCharacter', character: 2, confirmed: true },
  { type: 'RenameCharacter', character: 2, name: '黒騎士' },
  { type: 'AddToParty', character: 2 },
  { type: 'RemoveFromParty', character: 1 },
]
describe('REQ-06, REQ-08: 街のほかでは使えない', () => {
  const outside = MODES.filter((mode) => mode !== 'Town')
  test.each(COMMANDS.flatMap((command) => outside.map((mode) => [command.type, mode, command] as const)))(
    '%s は %s で使えない',
    (_type, mode, command) => {
      expectRejected(gameIn(mode), command, 'WrongMode')
    },
  )
})

test.each(COMMANDS.filter((command) => 'character' in command))(
  '名簿にいない者への $type は拒否する',
  (command) => {
    const reason = command.type === 'RemoveFromParty' ? 'NotInParty' : 'NoCharacter'
    expectRejected(gameIn('Town'), { ...command, character: 99 }, reason)
  },
)
