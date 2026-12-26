import { describe, expect, test } from 'vitest'
import { armorClass } from '../../src/domain/equipment.ts'
import type { Game } from '../../src/domain/game.ts'
import { resistChance } from '../../src/domain/resistance.ts'
import type { Command, GameEvent } from '../../src/domain/turn.ts'
import type { Character, Dungeon, LifeStatus, Position } from '../../src/generated/save-data.ts'
import { digPit, lock, putEvent, putKeyItem, scenarioWith } from './dungeons.ts'
import { addMember, noDice, queuedDice, rules, tables } from './games.ts'
import { accepted, expectRejected, find } from './operate.ts'
import { floorOf, monster, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// 落とし穴のほかの、床の罠（REQ-55, 56, 166, 175, 191）。落とし穴は arrival.test.ts

const RIGHT: Command = { type: 'Move', direction: 'Right', pickUp: true }
const LEFT: Command = { type: 'Move', direction: 'Left', pickUp: true }
const MAP = ['-------', '|<@.>.|', '|.....|', '-------']
const SPOT = { x: 3, y: 1 }
const sprung = (trapType: string): GameEvent => ({ type: 'TrapSprung', trapType })
const died = (character: number): GameEvent => ({ type: 'Died', character })
const hurt = (...damages: { character: number; amount: number }[]): GameEvent => ({ type: 'Hurt', damages })

/** パーティの右隣に罠があるゲーム。1人目を書き換え、2人目を加える */
function beside(
  trapType: string,
  first: Partial<Character> = {},
  second?: Partial<Character>,
  edit: (parts: Parts) => void = () => undefined,
): Game {
  return walkIn(MAP, (parts) => {
    parts.floor.traps = [{ ...SPOT, trapType, state: 'Hidden', dropsTo: null }]
    Object.assign(parts.first, { hp: 9, maxHp: 9 }, first)
    if (second) addMember(parts.save, { hp: 9, maxHp: 9, ...second })
    edit(parts)
  }).game
}
/** 深い階で、右隣に罠があるゲーム */
const deep = (trapType: string, depth = 4): Game =>
  walkIn(MAP, ({ save, dungeon, first }) => {
    Object.assign(first, { hp: 9, maxHp: 9 })
    save.party.position = { depth, x: 1, y: 1 }
    dungeon.floors[depth - 1]?.traps.push({ x: 2, y: 1, trapType, state: 'Hidden', dropsTo: null })
  }).game
const DOWNED: readonly LifeStatus[] = ['Paralyzed', 'Petrified', 'Dead', 'Ashes', 'Lost']
const hpOf = (status: LifeStatus) => (['Dead', 'Ashes', 'Lost'].includes(status) ? { hp: 0 } : {})

describe('REQ-55: 罠の作動', () => {
  test('作動した罠は見つけた状態になり、残る。turn は 1 進む', () => {
    const game = beside('shallow-pit')
    const after = accepted(game, RIGHT, queuedDice({ TrapHits: [false] }).dice, {}, [sprung('shallow-pit')])
    expect(floorOf(after).traps).toEqual([{ ...floorOf(game).traps[0], state: 'Discovered' }])
    expect(after.turn).toBe(game.turn + 1)
    expect(after.party.position).toEqual({ depth: 1, ...SPOT })
  })
  test('見つけた罠も作動し、解除した罠は作動しない', () => {
    const inState = (state: 'Discovered' | 'Disarmed') =>
      beside('bear-trap', {}, undefined, ({ floor }) => {
        floor.traps.forEach((trap) => (trap.state = state))
      })
    expect(accepted(inState('Discovered'), RIGHT, noDice, {}, [sprung('bear-trap')]).party.heldTurns).toBe(3)
    expect(accepted(inState('Disarmed'), RIGHT).party.heldTurns).toBeUndefined()
  })
  test.each(tables.traps.floorTraps.filter(({ effect }) => effect !== 'Fall').map(({ id }) => id))(
    'REQ-56: LITOFEIT が有効なら、%s も作動せず、見つからない',
    (id) => {
      const game = beside(id, {}, undefined, ({ save }) => {
        save.party.activeEffects = [{ spell: 'litofeit', duration: 'WholeExpedition', remainingTurns: null }]
      })
      const after = accepted(game, RIGHT)
      expect(after.party.position).toEqual({ depth: 1, ...SPOT })
      expect(floorOf(after).traps).toEqual(floorOf(game).traps)
      expect(after.roster).toEqual(game.roster)
    },
  )
  test('拾ってから作動し、その後に、同じマスのイベントが起きる', () => {
    const { game } = walkIn(
      MAP,
      ({ floor, dungeon }) => {
        floor.traps = [{ ...SPOT, trapType: 'bear-trap', state: 'Hidden', dropsTo: null }]
        floor.items = [
          { ...SPOT, item: { id: 1500, definitionId: 'dagger', quantity: 1, curseKnown: false } },
        ]
        putEvent(dungeon, { depth: 1, ...SPOT }, 'e1')
      },
      { scenario: scenarioWith({}, { goal: ['e1'] }) },
    )
    accepted(game, RIGHT, noDice, {}, [
      { type: 'ItemPickedUp', character: 1, definitionId: 'dagger', quantity: 1 },
      sprung('bear-trap'),
      { type: 'OneTimeEventOccurred', event: 'e1' },
    ])
  })
  test('REQ-110: 罠で全滅したら、同じマスのイベントは起きず、街に戻る', () => {
    const { game } = walkIn(
      MAP,
      ({ floor, dungeon, first }) => {
        Object.assign(first, { hp: 1, maxHp: 9 })
        floor.traps = [{ ...SPOT, trapType: 'arrow', state: 'Hidden', dropsTo: null }]
        putEvent(dungeon, { depth: 1, ...SPOT }, 'e1')
      },
      { scenario: scenarioWith({}, { goal: ['e1'] }) },
    )
    const remade = structuredClone(game.dungeon) as Dungeon
    const { dice } = queuedDice({ TrapTarget: [0], TrapHits: [true], TrapDamage: [1] })
    const after = accepted(game, RIGHT, dice, { createDungeon: () => remade }, [
      sprung('arrow'),
      hurt({ character: 1, amount: 1 }),
      died(1),
      { type: 'PartyWiped' },
    ])
    expect(after.mode).toBe('Town')
    expect(after.scenario).toEqual(game.scenario)
    expect(find(after, 1)).toMatchObject({ hp: 1, status: 'Ok' })
  })
})

describe('ピット', () => {
  test('1人ずつ素早さで避けるかを判定し、避けられなかった者だけがダメージを受ける', () => {
    const attributes = (agility: number) => ({ ...find(beside('arrow'), 1).attributes, agility })
    const game = beside('shallow-pit', { attributes: attributes(9) }, { attributes: attributes(18) })
    const { dice, asked } = queuedDice({ TrapHits: [true, false], TrapDamage: [3] })
    const after = accepted(game, RIGHT, dice, {}, [sprung('shallow-pit'), hurt({ character: 1, amount: 3 })])
    expect([find(after, 1).hp, find(after, 2).hp]).toEqual([6, 9])
    // 0〜24 の乱数 ＋ 1 が、素早さより大きいとき
    expect(asked).toEqual([
      ['TrapHits', 16 / 25],
      ['TrapDamage', 1, 4],
      ['TrapHits', 7 / 25],
    ])
  })
  test('深い階ほど避けにくい', () => {
    const { dice, asked } = queuedDice({ TrapHits: [false] })
    accepted(deep('shallow-pit'), RIGHT, dice, {}, [sprung('shallow-pit')])
    expect(asked).toEqual([['TrapHits', 19 / 25]])
  })
  test('麻痺や石化の者も落ちるが、死亡した者は判定しない', () => {
    for (const status of DOWNED) {
      const game = beside('shallow-pit', {}, { status, ...hpOf(status) })
      const { dice, asked } = queuedDice({ TrapHits: [false, false] })
      accepted(game, RIGHT, dice, {}, [sprung('shallow-pit')])
      expect(asked.length, status).toBe(hpOf(status).hp === 0 ? 1 : 2)
    }
  })
  test('HP がなくなった者は死亡し、冒険は続く', () => {
    const game = beside('shallow-pit', { hp: 2 }, {})
    const { dice } = queuedDice({ TrapHits: [true, true], TrapDamage: [4, 1] })
    const after = accepted(game, RIGHT, dice, {}, [
      sprung('shallow-pit'),
      hurt({ character: 1, amount: 4 }, { character: 2, amount: 1 }),
      died(1),
    ])
    expect(find(after, 1)).toMatchObject({ hp: 0, status: 'Dead' })
    expect(after.mode).toBe('Exploration')
  })
})

describe('矢と毒矢', () => {
  test('戦闘不能でない者から、1人を狙う。眠っている者も狙われる', () => {
    for (const status of DOWNED) {
      const { dice, asked } = queuedDice({ TrapTarget: [0], TrapHits: [false] })
      accepted(beside('arrow', {}, { status, ...hpOf(status) }), RIGHT, dice, {}, [
        sprung('arrow'),
        { type: 'ArrowMissed', character: 1 },
      ])
      expect(asked[0], status).toEqual(['TrapTarget', 1])
    }
    const { dice, asked } = queuedDice({ TrapTarget: [1], TrapHits: [false], Wake: [false] })
    accepted(beside('arrow', {}, { status: 'Asleep' }), RIGHT, dice, {}, [
      sprung('arrow'),
      { type: 'ArrowMissed', character: 2 },
    ])
    expect(asked[0]).toEqual(['TrapTarget', 2])
  })
  test('AC が良いほど外れやすく、深い階と毒矢は当たりやすい', () => {
    const chanceOf = (game: Game, trapType: string) => {
      const { dice, asked } = queuedDice({ TrapTarget: [0], TrapHits: [false] })
      accepted(game, RIGHT, dice, {}, [sprung(trapType), { type: 'ArrowMissed', character: 1 }])
      return asked[1]?.[1]
    }
    const armored = beside('arrow', {}, undefined, ({ first }) => {
      first.class = 'Fighter'
      first.inventory = [
        { item: { id: 1400, definitionId: 'plate-mail', quantity: 1, curseKnown: false }, equipped: true },
      ]
    })
    const plain = beside('arrow')
    const ac = armorClass(find(armored, 1), tables)
    expect(ac).toBeLessThan(armorClass(find(plain, 1), tables))
    expect(chanceOf(plain, 'arrow')).toBe((10 + 1) / 20)
    expect(chanceOf(armored, 'arrow')).toBe((ac + 1) / 20)
    expect(chanceOf(deep('arrow'), 'arrow')).toBe((10 + 4) / 20)
    expect(chanceOf(beside('poison-arrow'), 'poison-arrow')).toBe((10 + 1 + 2) / 20)
  })
  test('ダメージのダイスは、3階深くなるごとに1個増える', () => {
    const { dice, asked } = queuedDice({ TrapTarget: [0], TrapHits: [true], TrapDamage: [2, 5] })
    const after = accepted(deep('arrow'), RIGHT, dice, {}, [
      sprung('arrow'),
      hurt({ character: 1, amount: 7 }),
    ])
    expect(find(after, 1)).toMatchObject({ hp: 2, poisoned: false })
    expect(asked.slice(2)).toEqual([
      ['TrapDamage', 1, 6],
      ['TrapDamage', 1, 6],
    ])
    expect(rules.trap.depthPerDie).toBe(3)
    const shallow = queuedDice({ TrapTarget: [0], TrapHits: [true], TrapDamage: [2] })
    accepted(deep('arrow', 3), RIGHT, shallow.dice, {}, [sprung('arrow'), hurt({ character: 1, amount: 2 })])
  })
  test('毒矢は、耐性で防げなければ毒を受ける。その turn の終わりから HP が減る', () => {
    const shoot = (resists: boolean) =>
      queuedDice({ TrapTarget: [0], TrapHits: [true], TrapDamage: [2], Resist: [resists] })
    const hit = [sprung('poison-arrow'), hurt({ character: 1, amount: 2 })]
    const game = beside('poison-arrow')
    const { dice, asked } = shoot(false)
    const poisoned = accepted(game, RIGHT, dice, {}, [...hit, { type: 'Poisoned', character: 1 }])
    expect(find(poisoned, 1)).toMatchObject({ hp: 7 - rules.combat.poisonDamage, poisoned: true })
    expect(asked[3]).toEqual(['Resist', resistChance(find(game, 1), 'Poison', tables)])
    expect(find(accepted(game, RIGHT, shoot(true).dice, {}, hit), 1)).toMatchObject({
      hp: 7,
      poisoned: false,
    })
  })
  test('毒を防ぐ品を持っていれば、装備していなくても、毒矢の毒を受けない', () => {
    const item = { id: 1900, definitionId: 'mace-pro-poison', quantity: 1, curseKnown: false }
    const { dice } = queuedDice({ TrapTarget: [0], TrapHits: [true], TrapDamage: [2] })
    const game = beside('poison-arrow', { inventory: [{ item, equipped: false }] })
    const hit = [sprung('poison-arrow'), hurt({ character: 1, amount: 2 })]
    expect(find(accepted(game, RIGHT, dice, {}, hit), 1)).toMatchObject({ hp: 7, poisoned: false })
  })
  test('毒矢で死亡した者と、もう毒を受けている者は、耐性を判定しない', () => {
    const answers = () => queuedDice({ TrapTarget: [0], TrapHits: [true], TrapDamage: [2] }).dice
    const hit = [sprung('poison-arrow'), hurt({ character: 1, amount: 2 })]
    const killed = accepted(beside('poison-arrow', { hp: 2 }, {}), RIGHT, answers(), {}, [...hit, died(1)])
    expect(find(killed, 1)).toMatchObject({ status: 'Dead', poisoned: false })
    accepted(beside('poison-arrow', { poisoned: true }), RIGHT, answers(), {}, hit)
  })
})

describe('眠りガス', () => {
  test('行動可能な者を1人ずつ判定し、耐性で防げなかった者が眠る', () => {
    const game = beside('sleeping-gas', {}, {})
    const { dice, asked } = queuedDice({ Resist: [false, true] })
    const after = accepted(game, RIGHT, dice, {}, [
      sprung('sleeping-gas'),
      { type: 'FellAsleep', characters: [1] },
    ])
    expect([find(after, 1).status, find(after, 2).status]).toEqual(['Asleep', 'Ok'])
    expect(asked[0]).toEqual(['Resist', resistChance(find(game, 1), 'Breath', tables)])
  })
  test('戦闘不能の者と眠っている者は、変わらない', () => {
    for (const status of [...DOWNED, 'Asleep'] as const) {
      const game = beside('sleeping-gas', {}, { status, ...hpOf(status) })
      const { dice } = queuedDice({ Resist: [true] })
      expect(find(accepted(game, RIGHT, dice, {}, [sprung('sleeping-gas')]), 2).status).toBe(status)
    }
  })
  test('REQ-168: 全員が眠っても全滅ではなく、休憩だけができる', () => {
    const { dice } = queuedDice({ Resist: [false] })
    const asleep = accepted(beside('sleeping-gas'), RIGHT, dice, {}, [
      sprung('sleeping-gas'),
      { type: 'FellAsleep', characters: [1] },
    ])
    const waiting: Game = { ...asleep, phase: { kind: 'Input' } }
    expectRejected(waiting, RIGHT, 'NoAbleMember')
    expect(accepted(waiting, { type: 'Rest' }).turn).toBe(asleep.turn + 1)
  })
})

describe('REQ-191: トラバサミ', () => {
  const held = (
    heldTurns: number,
    edit: (parts: Parts) => void = () => undefined,
    scenario = scenarioWith({}),
  ) =>
    walkIn(
      MAP,
      (parts) => {
        parts.save.party.heldTurns = heldTurns
        edit(parts)
      },
      { scenario },
    ).game
  const still: GameEvent = { type: 'StillHeld' }

  test('踏むと、移動できなくなる。踏んだ turn は数えない', () => {
    const after = accepted(beside('bear-trap'), RIGHT, noDice, {}, [sprung('bear-trap')])
    expect(after.party.heldTurns).toBe(3)
  })
  test('移動しようとすると、動かずに turn が進み、残りが減る。0 になると抜け出す', () => {
    const game = held(2)
    const once = accepted(game, RIGHT, noDice, {}, [still])
    expect(once.party).toEqual({ ...game.party, heldTurns: 1 })
    expect(once.turn).toBe(game.turn + 1)
    const freed = accepted({ ...once, phase: { kind: 'Input' } }, LEFT, noDice, {}, [{ type: 'HoldEnded' }])
    expect(freed.party.position).toEqual(game.party.position)
    expect('heldTurns' in freed.party).toBe(false)
    const moved = accepted({ ...freed, phase: { kind: 'Input' } }, RIGHT)
    expect(moved.party.position).toEqual({ depth: 1, ...SPOT })
  })
  test('REQ-40: 通れない方向なら拒否し、残りも turn も変えない', () => {
    expectRejected(held(2), { type: 'Move', direction: 'Up', pickUp: true }, 'Blocked')
  })
  test('REQ-167: 動けない間は、条件の付いた扉の条件を達成しない', () => {
    const { game } = walkIn(
      ['------', '|<@+>|', '------'],
      ({ save, scenario, dungeon }) => {
        save.party.heldTurns = 2
        lock(dungeon, { depth: 1, ...SPOT }, 'c1')
        scenario.keyItems.forEach((item) => (item.state = 'Held'))
      },
      { scenario: scenarioWith({ c1: ['k1'] }) },
    )
    expect(accepted(game, RIGHT, noDice, {}, [still]).scenario).toEqual(game.scenario)
  })
  test('探す、休憩、待つ、キャンプはでき、残りは変わらない', () => {
    const commands: Command[] = [{ type: 'Rest' }, { type: 'Wait' }, { type: 'EnterCamp' }]
    for (const command of commands) expect(accepted(held(2), command).party.heldTurns).toBe(2)
    const searched = accepted(held(2), { type: 'Search' }, noDice, {}, [{ type: 'NothingFound' }])
    expect(searched.party.heldTurns).toBe(2)
  })
  test('街に戻ると、動けるようになる', () => {
    const game = held(2, ({ first }) => Object.assign(first, { hp: 1, poisoned: true }))
    const remade = structuredClone(game.dungeon) as Dungeon
    const after = accepted(game, { type: 'Wait' }, noDice, { createDungeon: () => remade }, [
      died(1),
      { type: 'PartyWiped' },
    ])
    expect('heldTurns' in after.party).toBe(false)
  })
  test('別の所へ移ると、動けるようになる', () => {
    const game = held(2, ({ save, at }) => (save.party.position = at('>')))
    const after = accepted(game, { type: 'UseStairs', direction: 'Down' })
    expect('heldTurns' in after.party).toBe(false)
  })
})

describe('REQ-175: テレポーター', () => {
  /** 扉の右は、条件 c1 が要るので、入ると閉じ込められる */
  const ROOMS = ['---------', '|<@.|...|', '|..>+...|', '---------']
  const spot = (x: number, y: number): Position => ({ depth: 1, x, y })
  function room(edit: (parts: Parts) => void = () => undefined, k1: 'NotFound' | 'Held' = 'NotFound') {
    const base = scenarioWithMonsters({ c1: ['k1'] })
    return walkIn(
      ROOMS,
      (parts) => {
        const { floor, dungeon, scenario } = parts
        floor.traps = [{ ...SPOT, trapType: 'teleporter', state: 'Hidden', dropsTo: null }]
        lock(dungeon, spot(4, 2), 'c1')
        if (k1 === 'NotFound') putKeyItem(dungeon, spot(1, 2), 'k1')
        else scenario.keyItems.forEach((item) => (item.state = 'Held'))
        edit(parts)
      },
      { scenario: base },
    ).game
  }
  /** 何番目の候補を選んでも受理されることを確かめ、移った先を集める */
  function destinations(game: Game): string[] {
    const found: string[] = []
    for (let i = 0, count = 1; i < count; i++) {
      const { dice, asked } = queuedDice({ TeleportCell: [i] })
      const { party } = accepted(game, RIGHT, dice, {}, [sprung('teleporter')])
      count = asked[0]?.[1] ?? 0
      expect(party.position?.depth).toBe(1)
      found.push(`${party.position?.x},${party.position?.y}`)
    }
    return found.sort()
  }

  test('同じ階の、街に戻れる空きマスのどれかに移る。元のマスと、扉のマスには移らない', () => {
    expect(destinations(room())).toEqual(['1,1', '1,2', '2,1', '2,2', '3,2'])
  })
  test('INV-15: モンスターのいるマスには移らない', () => {
    const game = room(({ floor }) => (floor.monsters = [monster(1600, 2, 2)]))
    expect(destinations(game)).toEqual(['1,1', '1,2', '2,1', '3,2'])
  })
  test('ほかのテレポーターのマスには移らない。解除してあれば移る', () => {
    const other = (state: 'Hidden' | 'Disarmed') =>
      room(({ floor }) => floor.traps.push({ x: 2, y: 2, trapType: 'teleporter', state, dropsTo: null }))
    expect(destinations(other('Hidden'))).not.toContain('2,2')
    expect(destinations(other('Disarmed'))).toContain('2,2')
  })
  test('通行条件の先でも、街に戻れるなら移る', () => {
    // k1 を持っているので、扉の内側からも出られる
    expect(destinations(room(undefined, 'Held'))).toContain('6,1')
  })
  test('REQ-125, 173: 同じ階なので追跡は続く。着いたマスの物は拾わない', () => {
    const game = room(({ floor }) => {
      floor.monsters = [{ ...monster(1600, 2, 2), mode: 'Hostile' }]
      floor.items = [
        { x: 1, y: 1, item: { id: 1500, definitionId: 'dagger', quantity: 1, curseKnown: false } },
      ]
    })
    const { dice } = queuedDice({ TeleportCell: [0] })
    const after = accepted(game, RIGHT, dice, {}, [sprung('teleporter')])
    expect(after.party.position).toEqual(spot(1, 1))
    expect(floorOf(after).items).toEqual(floorOf(game).items)
    expect(floorOf(after).monsters).toEqual(floorOf(game).monsters)
    expect(after.turn).toBe(game.turn + 1)
  })
  test('REQ-166: 着いたマスの罠が作動する。元のマスのイベントは起きない', () => {
    const { game } = walkIn(
      MAP,
      ({ floor, dungeon }) => {
        floor.traps = [{ ...SPOT, trapType: 'teleporter', state: 'Hidden', dropsTo: null }]
        digPit(dungeon, spot(1, 2), { depth: 2, x: 2, y: 1 })
        putEvent(dungeon, { depth: 1, ...SPOT }, 'e1')
      },
      { scenario: scenarioWith({}, { goal: ['e1'] }) },
    )
    // 候補は左上から順に並ぶ: (1,1) (2,1) (4,1) (5,1) (1,2)
    const { dice } = queuedDice({ TeleportCell: [4] })
    const after = accepted(game, RIGHT, dice, {}, [sprung('teleporter'), sprung('pit')])
    expect(after.party.position).toEqual({ depth: 2, x: 2, y: 1 })
  })
  test('行き先がなければ移らず、同じマスのイベントが起きる', () => {
    const { game, at } = walkIn(
      ['------', '|<@.>|', '------'],
      ({ floor, dungeon, at: spotOf }) => {
        const trap = { trapType: 'teleporter', state: 'Hidden' as const, dropsTo: null }
        floor.traps = [
          { ...trap, x: spotOf('@').x, y: 1 },
          { ...trap, ...SPOT },
        ]
        floor.monsters = [monster(1600, 1, 1), monster(1601, 4, 1)]
        putEvent(dungeon, { depth: 1, ...SPOT }, 'e1')
      },
      { scenario: { ...scenarioWith({}, { goal: ['e1'] }), letterMap: scenarioWithMonsters().letterMap } },
    )
    const after = accepted(game, RIGHT, noDice, {}, [
      sprung('teleporter'),
      { type: 'OneTimeEventOccurred', event: 'e1' },
    ])
    expect(after.party.position).toEqual({ ...at('@'), ...SPOT })
  })
  test('REQ-110, 166: 着いたマスの罠で全滅すれば、街に戻る', () => {
    const game = beside('teleporter', { hp: 1 }, undefined, ({ floor }) =>
      floor.traps.push({ x: 1, y: 2, trapType: 'arrow', state: 'Hidden', dropsTo: null }),
    )
    const remade = structuredClone(game.dungeon) as Dungeon
    const { dice } = queuedDice({ TeleportCell: [4], TrapTarget: [0], TrapHits: [true], TrapDamage: [1] })
    const after = accepted(game, RIGHT, dice, { createDungeon: () => remade }, [
      ...[sprung('teleporter'), sprung('arrow')],
      ...[hurt({ character: 1, amount: 1 }), died(1), { type: 'PartyWiped' } as const],
    ])
    expect(after.mode).toBe('Town')
  })
  test('REQ-166: 街へのワープ地点に着けば、街に戻る', () => {
    const game = beside('teleporter', {}, undefined, ({ floor }) =>
      floor.repeatableEvents.push({
        ...{ x: 1, y: 2, definitionId: 'town-warp' },
        ...{ effect: 'TownWarp', warpDestinationId: null },
      }),
    )
    const remade = structuredClone(game.dungeon) as Dungeon
    const { dice } = queuedDice({ TeleportCell: [4] })
    const after = accepted(game, RIGHT, dice, { createDungeon: () => remade }, [
      sprung('teleporter'),
      { type: 'RepeatableEventOccurred', definitionId: 'town-warp' },
    ])
    expect(after.mode).toBe('Town')
  })
  test('REQ-185: DarkZone でも、罠のマスは見たマスとして残る', () => {
    const { game } = walkIn(
      MAP,
      ({ floor }) => (floor.traps = [{ ...SPOT, trapType: 'teleporter', state: 'Hidden', dropsTo: null }]),
      { lighting: MAP.map((row) => 'Z'.repeat(row.length)) },
    )
    const { dice } = queuedDice({ TeleportCell: [0] })
    const after = accepted(game, RIGHT, dice, {}, [sprung('teleporter')])
    expect(floorOf(after).explored[SPOT.y]?.[SPOT.x]).toBe('1')
  })
})

describe('耐性（T-03）', () => {
  const chanceOf = (change: Partial<Character>, category: Parameters<typeof resistChance>[1]) => {
    const person = find(beside('arrow'), 1)
    return resistChance({ ...person, ...change }, category, tables)
  }
  const withLuck = (luck: number) => ({ attributes: { ...find(beside('arrow'), 1).attributes, luck } })

  test('値は 20 − レベル ÷ 5 − 運 ÷ 6 − クラスと種族の修正。その値以上の目で防ぐ', () => {
    // 20 − 0 − 9÷6 − 3 − 1 ＝ 15。0〜19 のうち 5 通り
    expect(chanceOf({ class: 'Fighter', race: 'Human', level: 4, ...withLuck(9) }, 'Poison')).toBe(5 / 20)
    // 20 − 2 − 3 − 3 − 4 ＝ 8
    expect(chanceOf({ class: 'Ninja', race: 'Dwarf', level: 10, ...withLuck(18) }, 'Breath')).toBe(12 / 20)
  })
  test('修正がなく、レベルも運も低ければ、防げない', () => {
    expect(chanceOf({ class: 'Mage', race: 'Elf', level: 1, ...withLuck(5) }, 'Poison')).toBe(0)
  })
  test('どれだけレベルが上がっても、必ずは防げない', () => {
    expect(chanceOf({ level: 1000 }, 'Poison')).toBe(19 / 20)
  })
})
