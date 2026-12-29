import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { createDice } from '../../src/domain/dice.ts'
import type { Game } from '../../src/domain/game.ts'
import { suggestedWeeks, weeksToHeal } from '../../src/domain/inn.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { maxPoints } from '../../src/domain/magic.ts'
import { execute, type Command, type GameEvent, type Reason } from '../../src/domain/turn.ts'
import type { Attributes, Character, CharacterClass, LifeStatus } from '../../src/generated/save-data.ts'
import { character } from '../schema/sample.ts'
import { data, gameIn, MODES, queuedDice, rules, tables } from './games.ts'
import { accepted, expectRejected, find } from './operate.ts'

// 宿屋（Issue #20）。期待する値は、T-03, 04, 07, 11 から手で計算したもの

type Room = Extract<Command, { type: 'RestAtInn' }>['room']
const YEAR = 52
const points = (mage: number[], priest: number[] = []) => {
  const seven = (some: number[]) => Array.from({ length: 7 }, (_, i) => some[i] ?? 0)
  return { Mage: seven(mage), Priest: seven(priest) }
}
/** 1人目（id 1）。26 歳でレベル1の MAGE、HP は 3/20、MP は 0/1、1000 G */
const guest = (change: Partial<Character> = {}): Game =>
  gameIn('Town', (g) => {
    const person = {
      ...{ hp: 3, maxHp: 20, gold: 1000, age: 26 * YEAR },
      ...{ mp: points([]), maxMp: points([1]) },
      ...change,
    }
    Object.assign(g.roster[0] ?? {}, person)
  })
const { attributes } = character(1, '')
const withAttributes = (change: Partial<Attributes>) => ({ attributes: { ...attributes, ...change } })
const stay = (room: Room = 'stables', weeks = 0, id = 1): Command => ({
  ...{ type: 'RestAtInn', character: id },
  ...{ room, weeks },
})
const steady = [false, false, false, false, false, false]
/** 呪文を覚えない FIGHTER。HP が上限なので、どの部屋でも 0 週 */
const fighter = {
  ...{ class: 'Fighter' as const, knownSpells: [] },
  ...{ hp: 20, maxMp: points([]), xp: 1000 },
}

describe('REQ-15, REQ-117: 泊まった週の分だけ、料金を払い、HP を回復し、年を取る', () => {
  test.each<[Room, number, number, number]>([
    // 部屋、週、料金、回復後の HP
    ['cots', 1, 10, 4],
    ['cots', 17, 170, 20],
    ['economy', 5, 250, 18],
    ['economy', 6, 300, 20],
    ['merchant', 3, 600, 20],
    ['royal', 2, 1000, 20],
  ])('%s に %i 週', (room, weeks, cost, hp) => {
    const before = guest()
    const after = accepted(before, stay(room, weeks))
    const person = find(before, 1)
    const expected = { ...person, gold: 1000 - cost, hp, age: 26 * YEAR + weeks, mp: person.maxMp }
    expect(after).toEqual({ ...before, roster: [expected] })
  })
  test('馬小屋では、MP だけが戻る', () => {
    const before = guest({ gold: 0 })
    const person = find(before, 1)
    expect(accepted(before, stay()).roster).toEqual([{ ...person, mp: person.maxMp }])
  })
  test('REQ-141: MP の上限は、レベルが上がらなくても計算し直す', () => {
    const after = find(accepted(guest({ abrielUnlocked: true }), stay()), 1)
    expect(after).toMatchObject({ level: 1, mp: points([1, 0, 0, 0, 0, 0, 1]) })
    expect(after.maxMp).toEqual(after.mp)
  })
  test('HP が上限なら、どの部屋でも 0 週で、料金も年も掛からない', () => {
    const before = guest({ hp: 20, gold: 0 })
    const person = find(before, 1)
    expect(accepted(before, stay('royal')).roster).toEqual([{ ...person, mp: person.maxMp }])
  })
  test.each<[string, Partial<Character>, Command, Reason]>([
    ['馬小屋に 1 週', {}, stay('stables', 1), 'InvalidWeeks'],
    ['HP が上限なのに 1 週', { hp: 20 }, stay('cots', 1), 'InvalidWeeks'],
    ['HP が減っているのに 0 週', {}, stay('cots', 0), 'InvalidWeeks'],
    ['HP が上限になる週を超える', {}, stay('economy', 7), 'InvalidWeeks'],
    ['負の週', {}, stay('cots', -1), 'InvalidWeeks'],
    ['整数でない週', {}, stay('cots', 1.5), 'InvalidWeeks'],
    ['1 G 足りない', { gold: 99 }, stay('economy', 2), 'NoGold'],
  ])('拒否する: %s', (_label, change, command, reason) => {
    expectRejected(guest(change), command, reason)
  })
  test('お金がちょうどあれば泊まれる', () => {
    expect(find(accepted(guest({ gold: 100 }), stay('economy', 2)), 1).gold).toBe(0)
  })
})

describe('REQ-15: 泊まれる者', () => {
  test('パーティにいない者と、名簿にいない者は拒否する', () => {
    const before = gameIn('Town', (g) => g.roster.push(character(2, '2人目')))
    expectRejected(before, stay('stables', 0, 2), 'NotInParty')
    expectRejected(before, stay('stables', 0, 99), 'NotInParty')
  })
  test.each<[LifeStatus, number]>([
    ['Paralyzed', 3],
    ['Petrified', 3],
    ['Dead', 0],
    ['Ashes', 0],
    ['Lost', 0],
  ])('%s の者は拒否する', (status, hp) => {
    expectRejected(guest({ status, hp }), stay(), 'NotOk')
  })
  test.each(MODES.filter((mode) => mode !== 'Town'))('REQ-06: %s では使えない', (mode) => {
    expectRejected(gameIn(mode), stay(), 'WrongMode')
  })
})

describe('REQ-15: 画面に示す週数', () => {
  test.each<[Room, Partial<Character>, number, number]>([
    // 部屋、泊まる者、HP が上限になる週数、最初に示す週数（払える分。1週も払えなければ 1）
    ['stables', {}, 0, 0],
    ['cots', {}, 17, 17],
    ['economy', {}, 6, 6],
    ['economy', { gold: 299 }, 6, 5],
    ['economy', { gold: 49 }, 6, 1],
    ['economy', { hp: 20 }, 0, 0],
  ])('%s, %o', (room, change, full, suggested) => {
    const person = find(guest(change), 1)
    expect(weeksToHeal(person, room, tables)).toBe(full)
    expect(suggestedWeeks(person, room, tables)).toBe(suggested)
  })
})

describe('REQ-15: 経験値が足りていれば、レベルが1つだけ上がる', () => {
  const levelAfter = (change: Partial<Character>, multiplier = 1) => {
    const { dice } = queuedDice({
      AttributeChanged: [...steady],
      LevelHp: Array.from({ length: 20 }, () => 1),
    })
    const context = { ...data, dice, rules: { ...rules, experience: { multiplier } } }
    const result = execute(guest({ ...fighter, ...change }), stay(), context)
    if (result.type === 'Rejected') throw new Error(result.reason)
    return find(result.game, 1).level
  }
  test.each([
    // FIGHTER の累計の経験値。レベル 14 からは、1つごとに 289709 を足す
    { level: 1, needs: 1000 },
    { level: 2, needs: 1724 },
    { level: 12, needs: 400075 },
    { level: 13, needs: 689784 },
    { level: 14, needs: 979493 },
  ])('レベル $level からは $needs', ({ level, needs }) => {
    expect(levelAfter({ level, xp: needs - 1 })).toBe(level)
    expect(levelAfter({ level, xp: needs })).toBe(level + 1)
  })
  test('経験値が余っていても、1回に1つだけ', () => {
    expect(levelAfter({ xp: 999999 })).toBe(2)
  })
  test('必要な経験値に rules の倍率を掛け、端数を切り捨てる', () => {
    // 1724 × 1.4999 = 2585.8…。レベル 14 からの分にも掛ける
    expect(levelAfter({ level: 2, xp: 2584 }, 1.4999)).toBe(2)
    expect(levelAfter({ level: 2, xp: 2585 }, 1.4999)).toBe(3)
    expect(levelAfter({ level: 13, xp: 1379567 }, 2)).toBe(13)
    expect(levelAfter({ level: 13, xp: 1379568 }, 2)).toBe(14)
  })
})

describe('REQ-15: レベルが上がるとき', () => {
  /** レベルを上げて、その者を返す。用意した抽選が全て使われたことも確かめる */
  const levelUp = (
    change: Partial<Character>,
    answers: Parameters<typeof queuedDice>[0],
    events: GameEvent[] | null = null,
  ) => {
    const { dice, asked, unused } = queuedDice({ AttributeChanged: [...steady], ...answers })
    const before = guest(change)
    const result = execute(before, stay(), { ...data, dice })
    if (result.type === 'Rejected') throw new Error(result.reason)
    expect(findViolations(result.game, data)).toEqual([])
    if (events) expect(result.events).toEqual(events)
    expect(unused()).toBe(0)
    return { person: find(result.game, 1), asked }
  }

  test('呪文、能力値、HP の順に決まり、MP は新しい上限まで戻る', () => {
    const { person, asked } = levelUp(
      { xp: 1100, age: 36 * YEAR },
      {
        SpellLearned: [true, false, true],
        AttributeChanged: [true, true, false, true, false, true],
        AttributeLost: [false, true, false, true],
        LevelHp: [4, 3],
      },
      [
        { type: 'LeveledUp', character: 1, level: 2 },
        { type: 'SpellLearned', character: 1, spell: 'halito' },
        { type: 'SpellLearned', character: 1, spell: 'mogref' },
        { type: 'AttributeChanged', character: 1, attribute: 'strength', change: 1 },
        { type: 'AttributeChanged', character: 1, attribute: 'iq', change: -1 },
        { type: 'AttributeChanged', character: 1, attribute: 'vitality', change: 1 },
        { type: 'AttributeChanged', character: 1, attribute: 'luck', change: -1 },
      ],
    )
    expect(person).toMatchObject({
      ...{ level: 2, xp: 1100, status: 'Ok', hp: 4, maxHp: 21, age: 36 * YEAR },
      knownSpells: ['katino', 'halito', 'mogref'],
      attributes: { strength: 9, iq: 11, piety: 10, vitality: 9, agility: 9, luck: 5 },
      // 式では 2 だが、覚えている呪文が3つある
      ...{ mp: points([3]), maxMp: points([3]) },
    })
    // 習得の確率は、変わる前の知恵 12 で決まる。30代は、増えるのが 64%、減るのが 10%
    expect(asked).toEqual([
      ...[1, 2, 3].map(() => ['SpellLearned', 12 / 30]),
      ...[
        ['AttributeChanged', 0.74],
        ['AttributeLost', 10 / 74],
        ['AttributeChanged', 0.74],
        ['AttributeLost', 10 / 74],
        ['AttributeChanged', 0.74],
        ['AttributeChanged', 0.74],
        ['AttributeLost', 10 / 74],
        ['AttributeChanged', 0.74],
        ['AttributeChanged', 0.74],
        ['AttributeLost', 10 / 74],
      ],
      ['LevelHp', 1, 4],
      ['LevelHp', 1, 4],
    ])
  })

  test('回復と加齢は、レベルの上昇より先に起きる', () => {
    const { dice, asked } = queuedDice({
      AttributeChanged: [true, ...steady.slice(1)],
      AttributeLost: [false],
      LevelHp: [10, 10],
    })
    const before = guest({ ...fighter, hp: 3, maxHp: 4, age: 30 * YEAR - 1 })
    const result = execute(before, stay('royal', 1), { ...data, dice })
    if (result.type === 'Rejected') throw new Error(result.reason)
    // HP は、上がる前の上限 4 まで回復してから、上限と同じだけ増える。30 歳になってから判定する
    expect(find(result.game, 1)).toMatchObject({ hp: 20, maxHp: 20, gold: 500, age: 30 * YEAR })
    expect(asked[1]).toEqual(['AttributeLost', 10 / 74])
  })

  describe('呪文の習得', () => {
    const level1 = ['katino', 'halito', 'dumapic', 'mogref']
    test('その呪文レベルを1つも覚えていなければ、最初の1つは必ず覚える', () => {
      const { person, asked } = levelUp(
        { level: 2, xp: 1896, knownSpells: level1 },
        { SpellLearned: [false, false, false, false, false, false], LevelHp: [1, 1, 1] },
      )
      expect(person.knownSpells).toEqual([...level1, 'bolatu'])
      expect(asked.filter(([kind]) => kind === 'SpellLearned')).toHaveLength(6)
      expect(person.maxMp).toEqual(points([4, 1]))
    })
    test('BISHOP は、僧侶の呪文を信仰心で覚える', () => {
      const { person, asked } = levelUp(
        { class: 'Bishop', level: 3, xp: 3692, knownSpells: level1 },
        { SpellLearned: [true, false, false, false], LevelHp: [1, 1, 1, 1] },
      )
      // 僧侶の LV1 は dios, porfic, milwa, badios, kalki の順
      expect(person.knownSpells).toEqual([...level1, 'dios', 'porfic'])
      expect(asked[0]).toEqual(['SpellLearned', 10 / 30])
      expect(person.maxMp).toEqual(points([4], [2]))
    })
    test('転職した FIGHTER も、覚えている呪文レベルの残りを覚えることがある', () => {
      const { person } = levelUp(
        { ...fighter, knownSpells: ['katino'], maxMp: points([1]) },
        { SpellLearned: [false, true, false], LevelHp: [1, 1] },
      )
      expect(person.knownSpells).toEqual(['katino', 'dumapic'])
      expect(person.mp).toEqual(points([2]))
    })
    test('REQ-141: ABRIEL の MP だけでは、LV7 の呪文を覚えない', () => {
      const { person } = levelUp({ ...fighter, abrielUnlocked: true }, { LevelHp: [1, 1] })
      expect(person.knownSpells).toEqual([])
      expect(person.mp).toEqual(points([0, 0, 0, 0, 0, 0, 1]))
    })
    test('ABRIEL は、宿屋では覚えない', () => {
      const known = tables.spellLearning.spells.filter((s) => s.learnable).map((s) => s.id)
      const xp = 439874 + 318529 * 10
      const { person } = levelUp(
        { level: 20, xp, knownSpells: known },
        { LevelHp: Array.from({ length: 21 }, () => 1) },
      )
      expect(person.knownSpells).toEqual(known)
      // T-07: MP は 9 まで。僧侶の分は、覚えている呪文の数
      expect(person.maxMp).toEqual(points([9, 9, 9, 9, 9, 9, 9], [5, 5, 5, 5, 7, 5, 5]))
    })
  })

  describe('能力値の増減', () => {
    const changed = (index: number) => steady.map((_, i) => i === index)
    const ALL_TEN = { strength: 10, iq: 10, piety: 10, vitality: 10, agility: 10, luck: 10 }
    test.each([
      { label: '18 からは増えない', from: 18, answers: { AttributeLost: [false] }, to: 18 },
      {
        label: '18 から減るのを免れる',
        from: 18,
        answers: { AttributeLost: [true], MaxAttributeLost: [false] },
        to: 18,
      },
      {
        label: '18 から減る',
        from: 18,
        answers: { AttributeLost: [true], MaxAttributeLost: [true] },
        to: 17,
      },
      { label: '17 から減る', from: 17, answers: { AttributeLost: [true] }, to: 16 },
      { label: '0 より下がらない', from: 0, answers: { AttributeLost: [true] }, to: 0 },
    ])('$label', ({ from, answers, to }) => {
      const { person, asked } = levelUp(
        { ...fighter, ...withAttributes({ strength: from }) },
        { AttributeChanged: changed(0), ...answers, LevelHp: [1, 1] },
        [
          { type: 'LeveledUp', character: 1, level: 2 },
          ...(from === to
            ? []
            : [
                {
                  type: 'AttributeChanged' as const,
                  character: 1,
                  attribute: 'strength' as const,
                  change: -1 as const,
                },
              ]),
        ],
      )
      expect(person.attributes.strength).toBe(to)
      const oneIn6 = asked.filter(([kind]) => kind === 'MaxAttributeLost')
      expect(oneIn6).toEqual('MaxAttributeLost' in answers ? [['MaxAttributeLost', 1 / 6]] : [])
    })
    test.each([
      // 年代ごとの、増える確率、減る確率、減る数の上限（Issue #154）
      { from: 14, to: 20, gain: 64, loss: 0, most: 0 },
      { from: 20, to: 30, gain: 64, loss: 5, most: 1 },
      { from: 30, to: 40, gain: 64, loss: 10, most: 2 },
      { from: 40, to: 50, gain: 50, loss: 15, most: 2 },
      { from: 50, to: 60, gain: 35, loss: 20, most: 3 },
      { from: 60, to: 200, gain: 20, loss: 25, most: 3 },
    ])('$from 歳から $to 歳になる前まで: 増える $gain%、減る $loss%、減るのは $most つまで', (row) => {
      const { from, to, gain, loss, most } = row
      for (const age of [from * YEAR, to * YEAR - 1]) {
        const { person, asked } = levelUp(
          { ...fighter, age, ...withAttributes(ALL_TEN) },
          {
            AttributeChanged: steady.map(() => true),
            AttributeLost: steady.map(() => true),
            LevelHp: [1, 1],
          },
        )
        expect(asked.slice(0, 2)).toEqual([
          ['AttributeChanged', (gain + loss) / 100],
          ['AttributeLost', loss / (gain + loss)],
        ])
        // 上限に達した後は、減るはずだった能力値は変わらない
        const lowered = Object.values(person.attributes).filter((value) => value === 9)
        expect(lowered).toHaveLength(most)
        expect(Object.values(person.attributes).filter((value) => value === 10)).toHaveLength(6 - most)
      }
    })
    test('減る数の上限に達した後も、増えることはある', () => {
      const { person } = levelUp(
        { ...fighter, age: 20 * YEAR, ...withAttributes(ALL_TEN) },
        {
          AttributeChanged: steady.map(() => true),
          AttributeLost: [true, true, false, true, false, false],
          LevelHp: [1, 1],
        },
      )
      expect(Object.values(person.attributes)).toEqual([9, 10, 11, 10, 11, 11])
    })
    test('減るのを免れた能力値は、減る数に数えない', () => {
      const { person } = levelUp(
        { ...fighter, age: 20 * YEAR, ...withAttributes({ ...ALL_TEN, strength: 18 }) },
        {
          AttributeChanged: [true, true, false, false, false, false],
          AttributeLost: [true, true],
          MaxAttributeLost: [false],
          LevelHp: [1, 1],
        },
      )
      expect(Object.values(person.attributes)).toEqual([18, 9, 10, 10, 10, 10])
    })
    test('INV-03: 生命力が 2 になると老衰で消失し、宿泊はそこで終わる', () => {
      const before = { xp: 1100, ...withAttributes({ vitality: 3 }) }
      const { person } = levelUp(
        before,
        {
          SpellLearned: [true, true, true],
          // 素早さと運は、もう判定しない
          AttributeChanged: [false, false, false, true],
          AttributeLost: [true],
        },
        [
          { type: 'LeveledUp', character: 1, level: 2 },
          ...['halito', 'dumapic', 'mogref'].map(
            (spell) => ({ type: 'SpellLearned', character: 1, spell }) as const,
          ),
          { type: 'AttributeChanged', character: 1, attribute: 'vitality', change: -1 },
          { type: 'DiedOfOldAge', character: 1 },
        ],
      )
      expect(person).toMatchObject({ status: 'Lost', hp: 0, maxHp: 20, mp: points([]) })
    })
  })

  describe('HP の上限の振り直し', () => {
    test.each([
      // 生命力、ダイスの目、今の上限、新しい上限
      { vitality: 8, rolls: [10, 9], maxHp: 12, to: 19 },
      { vitality: 8, rolls: [1, 1], maxHp: 12, to: 13 },
      { vitality: 8, rolls: [6, 6], maxHp: 12, to: 13 },
      { vitality: 18, rolls: [5, 6], maxHp: 5, to: 17 },
      // 1 - 2 は 1 に、10 - 2 は 8 に
      { vitality: 3, rolls: [1, 10], maxHp: 5, to: 9 },
    ])('生命力 $vitality、$rolls、$maxHp から $to', ({ vitality, rolls, maxHp, to }) => {
      const { person } = levelUp(
        { ...fighter, maxHp, hp: maxHp, ...withAttributes({ vitality }) },
        { LevelHp: rolls },
      )
      expect(person).toMatchObject({ maxHp: to, hp: to })
    })
    test.each([
      { hp: 6, to: 10 },
      { hp: 8, to: 12 },
      { hp: 1, to: 5 },
    ])('上限が 8 から 12 になると、HP は $hp から $to', ({ hp, to }) => {
      const { person } = levelUp({ ...fighter, maxHp: 8, hp }, { LevelHp: [6, 6] })
      expect(person).toMatchObject({ maxHp: 12, hp: to })
    })
    test('変わった後の生命力で計算する', () => {
      const { person } = levelUp(
        { ...fighter, maxHp: 5, hp: 5, ...withAttributes({ vitality: 15 }) },
        { AttributeChanged: steady.map((_, i) => i === 3), AttributeLost: [false], LevelHp: [5, 5] },
      )
      expect(person.maxHp).toBe(12)
    })
    test.each<[CharacterClass, number, number, number]>([
      ['Samurai', 1250, 3, 8],
      ['Lord', 1300, 2, 10],
      ['Priest', 1050, 2, 8],
      ['Thief', 900, 2, 6],
    ])('%s', (chosen, xp, count, sides) => {
      const { asked } = levelUp(
        { ...fighter, class: chosen, xp, knownSpells: ['dios', 'badios', 'milwa', 'porfic', 'kalki'] },
        { LevelHp: Array.from({ length: count }, () => 1) },
      )
      expect(asked.filter(([kind]) => kind === 'LevelHp')).toEqual(
        Array.from({ length: count }, () => ['LevelHp', 1, sides]),
      )
    })
  })
})

test('どのクラスで何度泊まっても、不変条件を満たし、レベルと上限は下がらない', () => {
  const classes = fc.constantFrom(...tables.classRequirements.classes.map((row) => row.id))
  const word = fc.integer({ min: 0, max: 0xffffffff })
  void fc.assert(
    fc.property(
      classes,
      fc.tuple(word, word, word, word),
      fc.integer({ min: 14, max: 120 }),
      (chosen, seed, years) => {
        const made = { class: chosen, xp: 10_000_000, age: years * YEAR, knownSpells: [] }
        const caster = { ...made, level: 1, abrielUnlocked: false }
        let game = guest({ ...made, mp: points([]), maxMp: maxPoints(caster, tables) })
        const dice = createDice(seed)
        for (let i = 0; i < 20 && find(game, 1).status === 'Ok'; i++) {
          const before = find(game, 1)
          const result = execute(game, stay(), { ...data, dice })
          if (result.type === 'Rejected') throw new Error(result.reason)
          game = result.game
          const after = find(game, 1)
          expect(findViolations(game, data)).toEqual([])
          expect(after.level).toBe(before.level + 1)
          expect(after.maxHp).toBeGreaterThanOrEqual(before.maxHp)
          if (after.status !== 'Ok') continue
          expect(after.mp).toEqual(maxPoints(after, tables))
          expect(after.maxHp - after.hp).toBe(before.maxHp - before.hp)
        }
      },
    ),
    { numRuns: 50 },
  )
})
