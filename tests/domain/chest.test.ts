import { describe, expect, test } from 'vitest'
import type { Game } from '../../src/domain/game.ts'
import type { Command, GameEvent } from '../../src/domain/turn.ts'
import type { Character, CharacterClass, Chest, Dungeon, Item } from '../../src/generated/save-data.ts'
import { putEvent, scenarioWith } from './dungeons.ts'
import { addMember, gameIn, MODES, noDice, queuedDice, rules, tables, withPhase } from './games.ts'
import { accepted, expectRejected, find } from './operate.ts'
import { floorOf, monster, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// 宝箱を調べる・開ける・罠を外す（REQ-61, 62, 175, 192, 193）

const MAP = ['-------', '|<@.>.|', '|.....|', '-------']
const HERE = { x: 2, y: 1 }
const command = (type: 'InspectChest' | 'OpenChest' | 'DisarmChest', character = 1): Command => ({
  type,
  character,
})
const [INSPECT, OPEN, DISARM] = [command('InspectChest'), command('OpenChest'), command('DisarmChest')]
const sprung = (trapType: string): GameEvent => ({ type: 'TrapSprung', trapType })
const hurt = (...damages: { character: number; amount: number }[]): GameEvent => ({ type: 'Hurt', damages })
const inspected = (trapType: string | null): GameEvent => ({ type: 'ChestInspected', character: 1, trapType })
const notInspected: GameEvent = { type: 'InspectFailed', character: 1 }
const disarmed = (trapType: string): GameEvent => ({ type: 'TrapDisarmed', character: 1, trapType })
const notDisarmed: GameEvent = { type: 'DisarmFailed', character: 1 }
const gold = (amount: number): GameEvent => ({ type: 'GoldFound', amount })
const EMPTY: GameEvent = { type: 'ChestEmpty' }

const item = (id: number, definitionId = 'dagger'): Item => ({
  ...{ id, definitionId },
  ...{ quantity: 1, curseKnown: false },
})
const chest = (trapType: string | null, change: Partial<Chest> = {}): Chest => ({
  ...HERE,
  trap: trapType === null ? null : { trapType, state: 'Hidden' },
  opened: false,
  gold: 0,
  items: [],
  ...change,
})

/** 宝箱のマスに立つゲーム。1人目は THIEF */
const on = (
  placed: Chest,
  change: Partial<Character> = {},
  edit: (parts: Parts) => void = () => undefined,
  scenario = scenarioWith({}),
): Game =>
  walkIn(
    MAP,
    (parts) => {
      Object.assign(
        parts.first,
        { class: 'Thief', level: 1, hp: 9, maxHp: 9, gold: 0, inventory: [] },
        change,
      )
      parts.floor.chests = [placed]
      parts.save.consecutiveRests = 2
      edit(parts)
    },
    { scenario },
  ).game
const agile = (agility: number): Pick<Character, 'attributes'> => ({
  attributes: { ...find(on(chest(null)), 1).attributes, agility },
})
const withSecond =
  (change: Partial<Character> = {}) =>
  ({ save }: Parts) => {
    addMember(save, { hp: 9, maxHp: 9, gold: 0, inventory: [], ...change })
  }
/** 深い階の宝箱のマスに立つゲーム */
const deep = (placed: Chest, depth: number, change: Partial<Character> = {}): Game =>
  on(chest(null), change, ({ save, dungeon, floor }) => {
    floor.chests = []
    save.party.position = { depth, x: 1, y: 1 }
    dungeon.floors[depth - 1]?.chests.push({ ...placed, x: 1, y: 1 })
  })
const chestOf = (game: Game) => floorOf(game).chests[0]
const isOpened = { opened: true, gold: 0, items: [] }

describe('REQ-61: 開ける', () => {
  test('罠がなければ、中身を渡して開封済みになる。turn が 1 進み、動かない', () => {
    const game = on(chest(null, { gold: 30, items: [item(1500)] }))
    const after = accepted(game, OPEN, noDice, {}, [
      gold(30),
      { type: 'ItemPickedUp', character: 1, definitionId: 'dagger', quantity: 1 },
    ])
    expect(chestOf(after)).toMatchObject(isOpened)
    expect(find(after, 1).gold).toBe(30)
    expect(find(after, 1).inventory).toEqual([{ item: item(1500), equipped: false }])
    expect(after).toMatchObject({ turn: game.turn + 1, phase: { kind: 'MonsterPhase' }, consecutiveRests: 0 })
    expect(after.party).toEqual(game.party)
  })
  test('空なら、空だと知らせる', () => {
    expect(chestOf(accepted(on(chest(null)), OPEN, noDice, {}, [EMPTY]))).toMatchObject(isOpened)
  })
  test('お金は、戦闘不能でない者で等しく分け、余りは並び順で前の者から 1 ずつ受け取る', () => {
    const shared = (amount: number, status: Character['status']) => {
      const game = on(chest(null, { gold: amount }), { gold: 5 }, (parts) => {
        withSecond({ status, gold: 5 })(parts)
        parts.save.party.members = [2, 1]
      })
      const { dice } = queuedDice({ Wake: [false] })
      const after = accepted(game, OPEN, dice, {}, [gold(amount)])
      return [2, 1].map((id) => find(after, id).gold)
    }
    expect(shared(11, 'Ok')).toEqual([11, 10])
    expect(shared(11, 'Asleep')).toEqual([11, 10])
    expect(shared(11, 'Paralyzed')).toEqual([5, 16])
    expect(shared(1, 'Ok')).toEqual([6, 5])
  })
  test('REQ-41: 持てない品は、足元の床に残す', () => {
    const inventory = Array.from({ length: rules.limits.inventory - 1 }, (_, i) => ({
      item: item(1600 + i),
      equipped: false,
    }))
    const items = [item(1500), item(1501, 'staff')]
    const after = accepted(on(chest(null, { items }), { inventory }), OPEN, noDice, {}, [
      { type: 'ItemPickedUp', character: 1, definitionId: 'dagger', quantity: 1 },
      { type: 'ItemLeft', definitionId: 'staff' },
    ])
    expect(floorOf(after).items).toEqual([{ ...HERE, item: item(1501, 'staff') }])
  })
  test('REQ-118: BISHOP がいれば、中の呪われた品を見分ける', () => {
    const game = on(chest(null, { items: [item(1500, 'mace-minus-1')] }), {}, withSecond({ class: 'Bishop' }))
    const after = accepted(game, OPEN, noDice, {}, [
      { type: 'ItemPickedUp', character: 1, definitionId: 'mace-minus-1', quantity: 1 },
      { type: 'CurseDetected', character: 1, item: 1500 },
    ])
    expect(find(after, 1).inventory[0]?.item.curseKnown).toBe(true)
  })
  test.each(['Hidden', 'Discovered'] as const)('罠が %s なら、作動してから中身を渡す', (state) => {
    const game = on(chest(null, { trap: { trapType: 'poison-needle', state }, gold: 10 }))
    const after = accepted(game, OPEN, noDice, {}, [
      ...[sprung('poison-needle'), { type: 'Poisoned', character: 1 } as const, gold(10)],
    ])
    expect(chestOf(after)).toMatchObject(isOpened)
  })
  test('REQ-56: LITOFEIT は、宝箱の罠には効かない', () => {
    const game = on(chest('stunner'), {}, (parts) => {
      withSecond()(parts)
      parts.save.party.activeEffects = [
        { spell: 'litofeit', duration: 'WholeExpedition', remainingTurns: null },
      ]
    })
    accepted(game, OPEN, noDice, {}, [sprung('stunner'), { type: 'Paralyzed', characters: [1] }, EMPTY])
  })
  test('REQ-166: 動いていないので、同じマスの床の罠もイベントも起きず、床の品も拾わない', () => {
    const game = on(
      chest(null),
      {},
      ({ floor, dungeon }) => {
        floor.traps = [{ ...HERE, trapType: 'bear-trap', state: 'Hidden', dropsTo: null }]
        floor.items = [{ ...HERE, item: item(1500) }]
        putEvent(dungeon, { depth: 1, ...HERE }, 'e1')
      },
      scenarioWith({}, { goal: ['e1'] }),
    )
    const after = accepted(game, OPEN, noDice, {}, [EMPTY])
    expect(floorOf(after).items).toHaveLength(1)
  })
})

describe('REQ-192: 調べる', () => {
  const chanceOf = (id: CharacterClass, agility: number) => {
    const { dice, asked } = queuedDice({ InspectSucceeds: [true] })
    accepted(on(chest('alarm'), { class: id, ...agile(agility) }), INSPECT, dice, {}, [inspected('alarm')])
    return asked[0]?.[1]
  }
  test('成功すると罠の種類が分かる。開かず、turn が 1 進む', () => {
    const game = on(chest('gas-bomb', { gold: 10 }))
    const { dice } = queuedDice({ InspectSucceeds: [true] })
    const after = accepted(game, INSPECT, dice, {}, [inspected('gas-bomb')])
    expect(chestOf(after)).toEqual(
      chest('gas-bomb', { gold: 10, trap: { trapType: 'gas-bomb', state: 'Discovered' } }),
    )
    expect(after).toMatchObject({ turn: game.turn + 1, consecutiveRests: 0 })
  })
  test('罠がないことも分かる', () => {
    const game = on(chest(null))
    const after = accepted(game, INSPECT, queuedDice({ InspectSucceeds: [true] }).dice, {}, [inspected(null)])
    expect(chestOf(after)).toEqual({ ...chestOf(game), foundSafe: true })
    expectRejected(withPhase(after, { kind: 'Input' }), INSPECT, 'TrapKnown')
  })
  test('確率は 素早さ × 技能 %。技能は THIEF 6、NINJA 4、その他 1。上限がある', () => {
    expect(chanceOf('Thief', 10)).toBe(0.6)
    expect(chanceOf('Ninja', 10)).toBe(0.4)
    for (const id of ['Fighter', 'Mage', 'Priest', 'Bishop', 'Samurai', 'Lord'] as const) {
      expect(chanceOf(id, 10), id).toBe(0.1)
    }
    expect(chanceOf('Thief', 18)).toBe(rules.exploration.maxPercent / 100)
  })
  test('失敗したとき、0〜19 の乱数が素早さより小さければ、分からないだけで済む', () => {
    const game = on(chest('alarm', { gold: 10 }), agile(12))
    const slip = (roll: number) => queuedDice({ InspectSucceeds: [false], InspectSlips: [roll] })
    const { dice, asked } = slip(11)
    const after = accepted(game, INSPECT, dice, {}, [notInspected])
    expect(asked[1]).toEqual(['InspectSlips', 0, 19])
    expect(chestOf(after)).toEqual(chestOf(game))
    expect(after.turn).toBe(game.turn + 1)
    const opened = accepted(game, INSPECT, slip(12).dice, {}, [notInspected, sprung('alarm'), gold(10)])
    expect(chestOf(opened)).toMatchObject(isOpened)
  })
  test('罠のない宝箱では、失敗しても何も起きず、罠がないことも分からない', () => {
    accepted(on(chest(null)), INSPECT, queuedDice({ InspectSucceeds: [false] }).dice, {}, [notInspected])
  })
  test('罠の種類が分かっていれば、調べられない', () => {
    const known = on(chest(null, { trap: { trapType: 'alarm', state: 'Discovered' } }))
    expectRejected(known, INSPECT, 'TrapKnown')
  })
})

describe('REQ-194: 罠を外す', () => {
  const chanceOf = (game: Game) => {
    const { dice, asked } = queuedDice({ DisarmSucceeds: [true] })
    accepted(game, DISARM, dice, {}, [disarmed('alarm'), EMPTY])
    return asked[0]?.[1]
  }
  test.each(['Hidden', 'Discovered'] as const)(
    '罠が %s でも外せる。成功すると、そのまま開けて中身を渡す',
    (state) => {
      const game = on(chest(null, { trap: { trapType: 'alarm', state }, gold: 10 }))
      const { dice } = queuedDice({ DisarmSucceeds: [true] })
      const after = accepted(game, DISARM, dice, {}, [disarmed('alarm'), gold(10)])
      expect(chestOf(after)).toMatchObject({ ...isOpened, trap: { trapType: 'alarm', state: 'Disarmed' } })
      expect(after.turn).toBe(game.turn + 1)
    },
  )
  test('成功率は床の罠と同じ (レベル − 階 ＋ 技能) ÷ 70', () => {
    expect(chanceOf(on(chest('alarm')))).toBe(50 / 70)
    expect(chanceOf(on(chest('alarm'), { class: 'Ninja', level: 8 }))).toBe(42 / 70)
    expect(chanceOf(deep(chest('alarm'), 4))).toBe(47 / 70)
    expect(chanceOf(deep(chest('alarm'), 4, { class: 'Fighter' }))).toBe(0)
    expect(chanceOf(on(chest('alarm'), { level: 99 }))).toBe(rules.exploration.maxPercent / 100)
  })
  test('失敗したとき、素早さの判定にも失敗したら作動し、宝箱が開く', () => {
    const game = on(chest('alarm', { gold: 10 }), agile(12))
    const slip = (roll: number) => queuedDice({ DisarmSucceeds: [false], DisarmSlips: [roll] })
    expect(chestOf(accepted(game, DISARM, slip(11).dice, {}, [notDisarmed]))).toEqual(chestOf(game))
    const opened = accepted(game, DISARM, slip(12).dice, {}, [notDisarmed, sprung('alarm'), gold(10)])
    expect(chestOf(opened)).toMatchObject(isOpened)
  })
  test('罠がなければ、判定せずに、罠がなかったと知らせて開ける', () => {
    const after = accepted(on(chest(null, { gold: 10 })), DISARM, noDice, {}, [inspected(null), gold(10)])
    expect(chestOf(after)).toMatchObject(isOpened)
  })
})

describe('T-10: 宝箱の罠', () => {
  const trapped = (
    trapType: string,
    first: Partial<Character> = {},
    second: Partial<Character> = {},
    opener = 1,
  ) => ({ game: on(chest(trapType), first, withSecond(second)), open: command('OpenChest', opener) })

  test('毒針は、担当者だけが毒を受ける。すでに毒なら変わらない', () => {
    const { game, open } = trapped('poison-needle', {}, {}, 2)
    const after = accepted(game, open, noDice, {}, [
      ...[sprung('poison-needle'), { type: 'Poisoned', character: 2 } as const, EMPTY],
    ])
    expect(find(after, 1).poisoned).toBe(false)
    expect(find(after, 2).poisoned).toBe(true)
    const already = trapped('poison-needle', { poisoned: true })
    accepted(already.game, already.open, noDice, {}, [sprung('poison-needle'), EMPTY])
  })
  test('毒を防ぐ品を持っていれば、毒針とガス爆弾の毒を受けない', () => {
    const item = { id: 1900, definitionId: 'mace-pro-poison', quantity: 1, curseKnown: false }
    const safe = { inventory: [{ item, equipped: false }] }
    const needle = trapped('poison-needle', safe)
    accepted(needle.game, needle.open, noDice, {}, [sprung('poison-needle'), EMPTY])
    const gas = trapped('gas-bomb', safe)
    accepted(gas.game, gas.open, queuedDice({ Resist: [false, false] }).dice, {}, [
      ...[sprung('gas-bomb'), { type: 'Poisoned', character: 2 } as const, EMPTY],
    ])
  })
  test('ガス爆弾は、死亡していない全員が、それぞれブレスへの耐性で防ぐ', () => {
    const { game, open } = trapped('gas-bomb', {}, { status: 'Paralyzed' })
    const { dice, asked } = queuedDice({ Resist: [true, false] })
    const after = accepted(game, open, dice, {}, [
      ...[sprung('gas-bomb'), { type: 'Poisoned', character: 2 } as const, EMPTY],
    ])
    expect(asked.map(([kind]) => kind)).toEqual(['Resist', 'Resist'])
    expect(find(after, 1).poisoned).toBe(false)
    const dead = trapped('gas-bomb', {}, { status: 'Dead', hp: 0 })
    accepted(dead.game, dead.open, queuedDice({ Resist: [true] }).dice, {}, [sprung('gas-bomb'), EMPTY])
  })
  test('石弓の矢は、担当者に必ず当たる。ダイスの個数は階と同じ', () => {
    const game = deep(chest('crossbow-bolt'), 3, { hp: 20, maxHp: 20 })
    const { dice, asked } = queuedDice({ TrapDamage: [1, 8, 5] })
    const events = [sprung('crossbow-bolt'), hurt({ character: 1, amount: 14 }), EMPTY]
    expect(find(accepted(game, OPEN, dice, {}, events), 1).hp).toBe(6)
    expect(asked).toEqual(Array.from({ length: 3 }, () => ['TrapDamage', 1, 8]))
  })
  test.each([
    ['exploding-box', 0.5, 8, 5],
    ['splinters', 0.7, 6, 4],
    ['blades', 0.3, 12, 7],
  ])(
    '%s は、全員がそれぞれ当たるか判定する。外れたら、弱いほうをもう一度判定する',
    (id, chance, full, half) => {
      const { game, open } = trapped(id, { hp: 15, maxHp: 15 }, { hp: 15, maxHp: 15 })
      const { dice, asked } = queuedDice({ TrapHits: [true, false, true], TrapDamage: [2, 3] })
      accepted(game, open, dice, {}, [
        ...[sprung(id), hurt({ character: 1, amount: 2 }, { character: 2, amount: 3 }), EMPTY],
      ])
      expect(asked).toEqual([
        ...[
          ['TrapHits', chance],
          ['TrapDamage', 1, full],
        ],
        ...[
          ['TrapHits', chance],
          ['TrapHits', chance],
          ['TrapDamage', 1, half],
        ],
      ])
      const missed = queuedDice({ TrapHits: [false, false, false, false] })
      accepted(game, open, missed.dice, {}, [sprung(id), EMPTY])
    },
  )
  test('死亡した担当者を除いて、残りの者が中身を受け取る', () => {
    const game = on(chest('crossbow-bolt', { gold: 7 }), { hp: 1 }, withSecond())
    const after = accepted(game, OPEN, queuedDice({ TrapDamage: [1] }).dice, {}, [
      ...[sprung('crossbow-bolt'), hurt({ character: 1, amount: 1 })],
      ...[{ type: 'Died', character: 1 } as const, gold(7)],
    ])
    expect([1, 2].map((id) => find(after, id).gold)).toEqual([0, 7])
  })
  test('スタナーは、担当者を麻痺させる', () => {
    const { game, open } = trapped('stunner')
    const after = accepted(game, open, noDice, {}, [
      ...[sprung('stunner'), { type: 'Paralyzed', characters: [1] } as const, EMPTY],
    ])
    expect(find(after, 1).status).toBe('Paralyzed')
  })
  describe.each([
    ['anti-mage', 'Mage', 'Samurai'],
    ['anti-priest', 'Priest', 'Bishop'],
  ] as const)('%s', (id, caster, halfCaster) => {
    test('防げなければ重く、防げば軽い', () => {
      const { game, open } = trapped(id, { class: caster }, { class: halfCaster })
      // 全滅しないように、3人目を加える
      const third = { ...find(game, 1), id: 3, name: '3人目', class: 'Fighter' as const, inventory: [] }
      const three = {
        ...game,
        roster: [...game.roster, third],
        party: { ...game.party, members: [1, 2, 3] },
      }
      const paralyzed = (...characters: number[]): GameEvent => ({ type: 'Paralyzed', characters })
      const petrified: GameEvent = { type: 'Petrified', characters: [1] }
      const cases: [resists: boolean[], events: GameEvent[], statuses: string[]][] = [
        [
          [false, false],
          [paralyzed(2), petrified],
          ['Petrified', 'Paralyzed', 'Ok'],
        ],
        [[true, true], [paralyzed(1)], ['Paralyzed', 'Ok', 'Ok']],
        [[true, false], [paralyzed(1, 2)], ['Paralyzed', 'Paralyzed', 'Ok']],
        [[false, true], [petrified], ['Petrified', 'Ok', 'Ok']],
      ]
      for (const [resists, events, statuses] of cases) {
        const { dice } = queuedDice({ Resist: resists })
        const after = accepted(three, open, dice, {}, [sprung(id), ...events, EMPTY])
        expect([1, 2, 3].map((n) => find(after, n).status)).toEqual(statuses)
      }
    })
    test('すでにもっと重い状態の者は、変わらない', () => {
      for (const status of ['Petrified', 'Dead'] as const) {
        const { game, open } = trapped(id, {}, { class: caster, status, hp: status === 'Dead' ? 0 : 9 })
        const { dice } = queuedDice({})
        expect(find(accepted(game, open, dice, {}, [sprung(id), EMPTY]), 2).status).toBe(status)
      }
    })
  })
  test('REQ-175: 転移の罠は、中身を受け取ってから、同じ階の別のマスに移り、着いたマスの罠が作動する', () => {
    const game = on(chest('teleporting-chest', { gold: 10 }), {}, ({ floor }) => {
      floor.traps = [{ x: 1, y: 2, trapType: 'bear-trap', state: 'Hidden', dropsTo: null }]
      floor.items = [{ x: 1, y: 2, item: item(1500) }]
    })
    // 候補は左上から並ぶ。今いるマスは含めない
    const { dice, asked } = queuedDice({ TeleportCell: [4] })
    const after = accepted(game, OPEN, dice, {}, [
      ...[sprung('teleporting-chest'), gold(10), sprung('bear-trap')],
    ])
    expect(asked).toEqual([['TeleportCell', 9]])
    expect(after.party).toMatchObject({ position: { depth: 1, x: 1, y: 2 }, heldTurns: 3 })
    // REQ-173
    expect(floorOf(after).items).toHaveLength(1)
    expect(chestOf(after)).toMatchObject(isOpened)
  })
  test('REQ-41, 175: 転移の罠でも、持てない品は、宝箱のマスに残る', () => {
    const inventory = Array.from({ length: rules.limits.inventory }, (_, i) => ({
      item: item(1600 + i),
      equipped: false,
    }))
    const game = on(chest('teleporting-chest', { items: [item(1501, 'staff')] }), { inventory })
    const after = accepted(game, OPEN, queuedDice({ TeleportCell: [4] }).dice, {}, [
      sprung('teleporting-chest'),
      { type: 'ItemLeft', definitionId: 'staff' },
    ])
    expect(floorOf(after).items).toEqual([{ ...HERE, item: item(1501, 'staff') }])
  })
  test('REQ-175: 移った先の罠で全滅したら、街に戻る', () => {
    const game = on(chest('teleporting-chest', { gold: 10 }), { hp: 1 }, ({ floor }) => {
      floor.traps = [{ x: 1, y: 2, trapType: 'arrow', state: 'Hidden', dropsTo: null }]
    })
    const remade = structuredClone(game.dungeon) as Dungeon
    const { dice } = queuedDice({ TeleportCell: [4], TrapTarget: [0], TrapHits: [true], TrapDamage: [1] })
    const after = accepted(game, OPEN, dice, { createDungeon: () => remade }, [
      ...[sprung('teleporting-chest'), gold(10), sprung('arrow'), hurt({ character: 1, amount: 1 })],
      ...[{ type: 'Died', character: 1 } as const, { type: 'PartyWiped' } as const],
    ])
    expect(after.mode).toBe('Town')
    expect(find(after, 1).gold).toBe(5)
  })
  test('REQ-118: 罠で行動できなくなった BISHOP は、中の呪いを見分けない', () => {
    const placed = chest('anti-priest', { items: [item(1500, 'mace-minus-1')] })
    const game = on(placed, {}, withSecond({ class: 'Bishop' }))
    accepted(game, OPEN, queuedDice({ Resist: [false] }).dice, {}, [
      ...[sprung('anti-priest'), { type: 'Paralyzed', characters: [2] } as const],
      { type: 'ItemPickedUp', character: 1, definitionId: 'mace-minus-1', quantity: 1 },
    ])
  })
  test('同じマスに宝箱が2つあれば、1つずつ開ける', () => {
    const second = chest('alarm', { items: [item(1501)] })
    const game = on(chest(null, { gold: 10 }), {}, ({ floor }) => floor.chests.push(second))
    const after = accepted(game, OPEN, noDice, {}, [gold(10)])
    expect(floorOf(after).chests).toEqual([chest(null, { opened: true }), second])
  })
  test('REQ-175: 行き先がなければ、移らずに中身を受け取る', () => {
    const { game } = walkIn(
      ['------', '|<@.>|', '------'],
      ({ floor }) => {
        floor.chests = [chest('teleporting-chest')]
        floor.monsters = [monster(1600, 1, 1), monster(1601, 3, 1), monster(1602, 4, 1)]
      },
      { scenario: scenarioWithMonsters() },
    )
    const after = accepted(game, OPEN, noDice, {}, [sprung('teleporting-chest'), EMPTY])
    expect(after.party).toEqual(game.party)
  })
  test('REQ-193: 警報は、歩いて来られる規則のマス数まで聞こえる。道のない所には聞こえない', () => {
    const far = rules.trap.alarmDistance
    const line = (rest: string) =>
      ['-', '|', '-'].map((edge, i) => (i === 1 ? `|<>@${rest}|` : edge.repeat(rest.length + 5)))
    const ring = (rows: string[], x: number, isLocked = false) => {
      const { game } = walkIn(
        rows,
        ({ floor, at }) => {
          floor.chests = [chest('alarm', { x: at('@').x, y: at('@').y })]
          floor.monsters = [monster(1600, x, 1)]
          floor.doors.forEach((door) => (door.locked = isLocked))
        },
        { scenario: scenarioWithMonsters() },
      )
      const after = accepted(game, OPEN, noDice, {}, [sprung('alarm'), EMPTY])
      return floorOf(after).monsters[0]?.mode
    }
    const open = line('.'.repeat(far + 2))
    expect(ring(open, 3 + far)).toBe('Hostile')
    expect(ring(open, 4 + far)).toBe('IdleAsleep')
    expect(ring(line('.+...'), 7)).toBe('Hostile')
    expect(ring(line('.+...'), 7, true)).toBe('IdleAsleep')
  })
  test('REQ-193: 警報は、近くのモンスターを全て目覚めさせ、Hostile にする。友好的な相手と、ほかの階は変わらない', () => {
    const game = on(
      chest('alarm'),
      {},
      ({ floor, dungeon }) => {
        floor.monsters = [
          monster(1600, 4, 2),
          { ...monster(1601, 5, 2), mode: 'IdleWandering' },
          { ...monster(1602, 5, 1), mode: 'Hostile', lostSightTurns: 5 },
          { ...monster(1603, 1, 2), friendly: true },
        ]
        dungeon.floors[1]?.monsters.push(monster(1604, 1, 1))
      },
      {
        ...scenarioWithMonsters(),
        letterMap: [1, 2].map((depth) => ({
          ...{ depth, letter: 'a', fromRest: false },
          formation: [{ monsterId: 'm1', min: 1, max: 1 }],
        })),
      },
    )
    const after = accepted(game, OPEN, noDice, {}, [sprung('alarm'), EMPTY])
    const [first, second, third, friend] = floorOf(after).monsters
    for (const party of [first, second, third]) {
      // 音のした所へ集まる（REQ-77）
      const { x, y } = game.party.position ?? {}
      expect(party).toMatchObject({ mode: 'Hostile', lostSightTurns: 0, lastSeen: { x, y } })
      expect(party?.groups[0]?.members[0]?.status).toBe('Ok')
    }
    expect(friend).toEqual(floorOf(game).monsters[3])
    expect(floorOf(after, 2)).toEqual(floorOf(game, 2))
  })
  test.each([
    [
      '死亡',
      'crossbow-bolt',
      { TrapDamage: [8] },
      [hurt({ character: 1, amount: 8 }), { type: 'Died', character: 1 }],
    ],
    ['麻痺', 'stunner', {}, [{ type: 'Paralyzed', characters: [1] }]],
  ] as [string, string, Parameters<typeof queuedDice>[0], GameEvent[]][])(
    'REQ-108: 罠の%sで全滅したら、中身を受け取らずに街に戻る',
    (_, id, answers, events) => {
      const game = on(chest(id, { gold: 10 }), { hp: 8 })
      const remade = structuredClone(game.dungeon) as Dungeon
      const after = accepted(game, OPEN, queuedDice(answers).dice, { createDungeon: () => remade }, [
        ...[sprung(id), ...events, { type: 'PartyWiped' } as const],
      ])
      expect(after.mode).toBe('Town')
      expect(find(after, 1).gold).toBe(0)
    },
  )
})

describe.each([INSPECT, OPEN, DISARM])('REQ-06: $type ができない', (operation) => {
  test('REQ-62: 開封済みの宝箱と、宝箱のない所', () => {
    expectRejected(on(chest(null, { opened: true })), operation, 'NoChest')
    expectRejected(on(chest('alarm', { x: 3 })), operation, 'NoChest')
  })
  test('行動可能でない者と、パーティにいない者', () => {
    const game = on(chest('alarm'), {}, (parts) => {
      withSecond({ status: 'Paralyzed' })(parts)
      parts.save.roster.push({ ...structuredClone(parts.first), id: 3, name: '留守番' })
    })
    expectRejected(game, { ...operation, character: 2 } as Command, 'NotOk')
    expectRejected(game, { ...operation, character: 3 } as Command, 'NotInParty')
  })
  test('移動中でない、処理の途中、行動可能な者がいない', () => {
    for (const mode of MODES.filter((m) => m !== 'Exploration')) {
      expectRejected(gameIn(mode), operation, 'WrongMode')
    }
    expectRejected(withPhase(on(chest('alarm')), { kind: 'MonsterPhase' }), operation, 'Busy')
    expectRejected(on(chest('alarm'), { status: 'Asleep' }), operation, 'NoAbleMember')
  })
})

test('T-15: 調べる技能は THIEF > NINJA > ほかのクラス', () => {
  const skills = Object.fromEntries(tables.exploration.classes.map((c) => [c.id, c.inspect]))
  const { Thief: thief = 0, Ninja: ninja = 0, ...others } = skills
  expect(thief).toBeGreaterThan(ninja)
  expect(ninja).toBeGreaterThan(Math.max(...Object.values(others)))
})
