import { describe, expect, test } from 'vitest'
import type { Direction } from '../../src/domain/cells.ts'
import type { Game } from '../../src/domain/game.ts'
import { advance, type Command, type GameEvent } from '../../src/domain/turn.ts'
import type { Item } from '../../src/generated/save-data.ts'
import { lock, putKeyItem, scenarioWith } from './dungeons.ts'
import { addMember, noDice, noDungeon, rules, tables } from './games.ts'
import { accepted, expectRejected, find } from './operate.ts'
import { floorOf, monster, scenarioWithMonsters, walkIn, type Parts, type Walk } from './walks.ts'

const move = (direction: Direction, pickUp = true): Command => ({ type: 'Move', direction, pickUp })
const PICK_UP: Command = { type: 'PickUp' }
const ENTER: Command = { type: 'EnterDungeon' }

const ROOM = ['-------', '|<...>|', '|..@..|', '|.....|', '-------']
const item = (id: number, definitionId: string, extra: Partial<Item> = {}): Item => ({
  ...{ id, definitionId, quantity: 1, curseKnown: false },
  ...extra,
})
describe('REQ-35: 8方向の移動', () => {
  test.each<[Direction, number, number]>([
    ['Left', -1, 0],
    ['Down', 0, 1],
    ['Up', 0, -1],
    ['Right', 1, 0],
    ['UpLeft', -1, -1],
    ['UpRight', 1, -1],
    ['DownLeft', -1, 1],
    ['DownRight', 1, 1],
  ])('%s', (direction, dx, dy) => {
    const { game, at } = walkIn(ROOM)
    const { x, y } = at('@')
    const after = accepted(game, move(direction))
    expect(after.party).toEqual({ ...game.party, position: { depth: 1, x: x + dx, y: y + dy } })
    expect(after).toMatchObject({ turn: game.turn + 1, phase: { kind: 'MonsterPhase' } })
  })

  test('REQ-185: 次の入力を待つときに、着いたマスから見えた所を記録する', () => {
    const { game } = walkIn(ROOM)
    const settled = (from: Game, direction: Direction) =>
      floorOf(
        advance(accepted(from, move(direction)), { dice: noDice, rules, tables, createDungeon: noDungeon })
          .game,
      ).explored
    expect(settled(game, 'Left')).toEqual(ROOM.map(() => '1111111'))

    const dark = walkIn(ROOM, undefined, { lighting: ROOM.map(() => 'DDDDDDD') }).game
    expect(settled(dark, 'Right')).toEqual(['0000000', '0001110', '0001110', '0001110', '0000000'])
  })
})

describe('REQ-40: 通れない方向', () => {
  const MAP = ['-------    ', '|<...@+### ', '|.....|  # ', '|..>..|### ', '-------#   ']
  const from = (x: number, y: number, edit?: (parts: Parts) => void): Walk =>
    walkIn(MAP, (parts) => {
      parts.save.party.position = { depth: 1, x, y }
      edit?.(parts)
    })

  test.each<[string, number, number, Direction]>([
    ['壁', 1, 1, 'Up'],
    ['壁（斜め）', 1, 1, 'UpLeft'],
    ['岩', 9, 1, 'Up'],
    ['地図の外', 7, 4, 'Down'],
    ['ドアへ斜めに入る', 5, 2, 'UpRight'],
    ['ドアから斜めに出る', 6, 1, 'DownLeft'],
    ['道の角を斜めにすり抜ける', 8, 1, 'DownRight'],
    ['道の角を斜めにすり抜ける（逆）', 9, 2, 'UpLeft'],
  ])('%s', (_name, x, y, direction) => {
    expectRejected(from(x, y).game, move(direction), 'Blocked')
  })

  test('ドアは縦か横に通れる', () => {
    expect(accepted(from(5, 1).game, move('Right')).party.position).toEqual({ depth: 1, x: 6, y: 1 })
    expect(accepted(from(6, 1).game, move('Right')).party.position).toEqual({ depth: 1, x: 7, y: 1 })
  })
  test('REQ-186: 見つけていない隠しドアは、壁と同じに拒否する', () => {
    const hide = ({ floor }: Parts) => {
      floor.doors.forEach((door) => (door.hidden = true))
    }
    expectRejected(from(5, 1, hide).game, move('Right'), 'Blocked')
  })
  test('REQ-60: 施錠ドアは通れない', () => {
    const lockUp = ({ floor }: Parts) => {
      floor.doors.forEach((door) => (door.locked = true))
    }
    expectRejected(from(5, 1, lockUp).game, move('Right'), 'DoorLocked')
  })
})

describe('REQ-167: 通行条件', () => {
  const MAP = ['--------', '|<.@+.>|', '--------']
  const doorGame = (state: 'NotFound' | 'Held' | 'Used', locked = false) =>
    walkIn(
      MAP,
      ({ dungeon, scenario, floor, at }) => {
        lock(dungeon, at('+'), 'c1')
        scenario.keyItems.forEach((k) => (k.state = state))
        if (state === 'NotFound') putKeyItem(dungeon, { depth: 1, x: 2, y: 1 }, 'k1')
        floor.doors.forEach((door) => (door.locked = locked))
      },
      { scenario: scenarioWith({ c1: ['k1'] }) },
    ).game

  test('揃っていなければ、扉を通れない', () => {
    expectRejected(doorGame('NotFound'), move('Right'), 'ConditionUnmet')
  })
  test.each(['Held', 'Used'] as const)(
    '%s の品で揃えば、通るときに達成になり、品は使用済みになる',
    (state) => {
      const after = accepted(doorGame(state), move('Right'), noDice, {}, [
        { type: 'ConditionAchieved', condition: 'c1' },
      ])
      expect(after.scenario).toMatchObject({
        conditions: [{ id: 'c1', achieved: true }],
        keyItems: [{ id: 'k1', state: 'Used' }],
      })
      expect(after.party.position).toEqual({ depth: 1, x: 4, y: 1 })
    },
  )
  test('施錠されていれば、条件は達成にならない', () => {
    expectRejected(doorGame('Held', true), move('Right'), 'DoorLocked')
  })
  test('達成済みなら、何も起きずに通れる', () => {
    const game = walkIn(
      MAP,
      ({ dungeon, scenario, at }) => {
        lock(dungeon, at('+'), 'c1')
        scenario.keyItems.forEach((k) => (k.state = 'Used'))
        scenario.conditions.forEach((c) => (c.achieved = true))
      },
      { scenario: scenarioWith({ c1: ['k1'] }) },
    ).game
    accepted(game, move('Right'))
  })

  test('条件の付いた階段に着くと達成になる。ほかの条件の品は、所持のまま', () => {
    const game = walkIn(
      ['-----', '|<@>|', '-----'],
      ({ dungeon, scenario, at }) => {
        lock(dungeon, at('>'), 'c1')
        scenario.keyItems.forEach((k) => (k.state = 'Held'))
      },
      { scenario: scenarioWith({ c1: ['k1'], c2: ['k2'] }) },
    ).game
    const after = accepted(game, move('Right'), noDice, {}, [{ type: 'ConditionAchieved', condition: 'c1' }])
    expect(after.scenario?.keyItems.map((k) => k.state)).toEqual(['Used', 'Held'])
    expect(after.scenario?.conditions.map((c) => c.achieved)).toEqual([true, false])
  })
  test('エレベーターでは、止まるどの階の条件も達成できる', () => {
    const game = walkIn(
      ['-------', '|<@E.>|', '-------'],
      ({ dungeon, scenario, at }) => {
        dungeon.elevators.push({
          stops: [
            { position: at('E'), conditionId: null },
            { position: { depth: 5, x: 2, y: 1 }, conditionId: 'c1' },
          ],
        })
        scenario.keyItems.forEach((k) => (k.state = 'Held'))
      },
      { scenario: scenarioWith({ c1: ['k1'] }) },
    ).game
    accepted(game, move('Right'), noDice, {}, [{ type: 'ConditionAchieved', condition: 'c1' }])
  })
  test('階段の上で、最後の品を拾うと達成になる', () => {
    const game = walkIn(
      ['-----', '|<>@|', '-----'],
      ({ dungeon, save, at }) => {
        save.party.position = at('>')
        lock(dungeon, at('>'), 'c1')
        putKeyItem(dungeon, at('>'), 'k1')
      },
      { scenario: scenarioWith({ c1: ['k1'] }) },
    ).game
    const after = accepted(game, PICK_UP, noDice, {}, [
      { type: 'KeyItemFound', keyItem: 'k1' },
      { type: 'ConditionAchieved', condition: 'c1' },
    ])
    expect(after.turn).toBe(game.turn + 1)
  })
})

describe('REQ-37, 38, 39, 41: 拾う', () => {
  const RIGHT = { x: 4, y: 2 }
  /** 1人目の空きを slots 個だけ残し、2人目を加える */
  const itemsAt = (cell: { x: number; y: number }, items: Item[], slots = 8, others = 0) =>
    walkIn(ROOM, ({ save, floor, first }) => {
      const fill = (count: number, base: number) =>
        Array.from({ length: rules.limits.inventory - count }, (_, i) => ({
          item: item(base + i, 'staff'),
          equipped: false,
        }))
      first.inventory = fill(slots, 1100)
      addMember(save, { inventory: fill(others, 1200) })
      floor.items = items.map((placed) => ({ ...cell, item: placed }))
    }).game
  const picked = (character: number, definitionId: string, quantity = 1): GameEvent => ({
    type: 'ItemPickedUp',
    character,
    definitionId,
    quantity,
  })

  test('通常の移動で入ると、全て拾う。空きのある、並び順で最初の者が持つ', () => {
    const game = itemsAt(RIGHT, [item(1500, 'dagger'), item(1501, 'marker')], 1, 1)
    const after = accepted(game, move('Right'), noDice, {}, [picked(1, 'dagger'), picked(2, 'marker')])
    expect(find(after, 1).inventory.at(-1)).toEqual({ item: item(1500, 'dagger'), equipped: false })
    expect(find(after, 2).inventory.at(-1)).toEqual({ item: item(1501, 'marker'), equipped: false })
    expect(floorOf(after).items).toEqual([])
  })
  test('ダーツは、装備中の束に空きのある者が、その束に拾う。いなければ、並び順で最初の者が拾う', () => {
    const game = itemsAt(RIGHT, [item(1500, 'dart')], 1, 1)
    const holding = (quantity: number): Game => {
      const spare = { item: { ...item(1601, 'dart'), quantity: 5 }, equipped: false }
      const worn = { item: { ...item(1602, 'dart'), quantity }, equipped: true }
      const roster = game.roster.map((c) =>
        c.id === 2 ? { ...c, class: 'Thief' as const, inventory: [spare, worn] } : c,
      )
      return { ...game, roster }
    }
    const after = accepted(holding(3), move('Right'), noDice, {}, [picked(2, 'dart')])
    expect(find(after, 2).inventory.map(({ item }) => item.quantity)).toEqual([5, 4])
    accepted(holding(20), move('Right'), noDice, {}, [picked(1, 'dart')])
  })
  test('REQ-38: m の移動では拾わない', () => {
    const game = itemsAt(RIGHT, [item(1500, 'dagger')])
    const after = accepted(game, move('Right', false))
    expect(floorOf(after).items).toEqual(floorOf(game).items)
    expect(after.party.position).toMatchObject(RIGHT)
  })
  test('REQ-41: 持てる分だけ拾い、残りは床に残す。移動はできる', () => {
    const game = itemsAt(RIGHT, [item(1500, 'dagger'), item(1501, 'staff')], 1)
    const after = accepted(game, move('Right'), noDice, {}, [
      picked(1, 'dagger'),
      { type: 'ItemLeft', definitionId: 'staff' },
    ])
    expect(floorOf(after).items).toEqual([{ ...RIGHT, item: item(1501, 'staff') }])
    expect(after.party.position).toMatchObject(RIGHT)
  })
  test('ほかのマスの物は拾わない', () => {
    const game = itemsAt({ x: 1, y: 3 }, [item(1500, 'dagger')])
    expect(floorOf(accepted(game, move('Right'))).items).toEqual(floorOf(game).items)
  })

  test('REQ-39: , で足元の物を拾い、turn を進める', () => {
    const game = itemsAt({ x: 3, y: 2 }, [item(1500, 'dagger')])
    const after = accepted(game, PICK_UP, noDice, {}, [picked(1, 'dagger')])
    expect(after).toMatchObject({ turn: game.turn + 1, phase: { kind: 'MonsterPhase' } })
    expect(after.party.position).toEqual(game.party.position)
  })
  test('REQ-39, 41: 拾える物がなければ拒否する', () => {
    expectRejected(itemsAt(RIGHT, [item(1500, 'dagger')]), PICK_UP, 'NothingToPick')
    expectRejected(itemsAt({ x: 3, y: 2 }, [item(1500, 'dagger')], 0), PICK_UP, 'NoRoom')
  })

  test('REQ-41: キーアイテムは、持ち物が一杯でも専用の枠に入る', () => {
    const game = walkIn(
      ROOM,
      ({ dungeon, first }) => {
        first.inventory = Array.from({ length: rules.limits.inventory }, (_, i) => ({
          item: item(1100 + i, 'staff'),
          equipped: false,
        }))
        putKeyItem(dungeon, { depth: 1, ...RIGHT }, 'k1')
      },
      { scenario: scenarioWith({}, { goal: ['k1'] }) },
    ).game
    const after = accepted(game, move('Right'), noDice, {}, [{ type: 'KeyItemFound', keyItem: 'k1' }])
    expect(after.scenario?.keyItems).toMatchObject([{ id: 'k1', state: 'Held' }])
    expect(floorOf(after).keyItems).toEqual([])
  })

  const cursed = tables.items.items.find((row) => row.cursed)?.id ?? ''
  test.each([
    ['行動可能な BISHOP がいれば、呪いが判明する', 'Ok', true],
    ['BISHOP が行動可能でなければ、判明しない', 'Paralyzed', false],
  ] as const)('REQ-118: %s', (_name, status, known) => {
    const { game } = walkIn(ROOM, ({ save, floor }) => {
      addMember(save, { class: 'Bishop', status })
      floor.items = [{ ...RIGHT, item: item(1500, cursed) }]
    })
    const detected: GameEvent = { type: 'CurseDetected', character: 1, item: 1500 }
    const after = accepted(game, move('Right'), noDice, {}, [picked(1, cursed), ...(known ? [detected] : [])])
    expect(find(after, 1).inventory.at(-1)?.item.curseKnown).toBe(known)
  })
})

describe('REQ-16, 17, 158, 173: ダンジョンに入る', () => {
  const MAP = ['------', '|<..>|', '|@...|', '------']
  const inTown = (edit?: (parts: Parts) => void) =>
    walkIn(MAP, edit, { mode: 'Town', scenario: scenarioWithMonsters() }).game

  test('入口に着く。turn は進まず、物も拾わない', () => {
    const game = inTown(({ floor }) => (floor.items = [{ x: 1, y: 1, item: item(1500, 'dagger') }]))
    const after = accepted(game, ENTER)
    expect(after).toMatchObject({ mode: 'Exploration', turn: game.turn, phase: { kind: 'Input' } })
    expect(after.party.position).toEqual({ depth: 1, x: 1, y: 1 })
    expect(floorOf(after).items).toEqual(floorOf(game).items)
    expect(floorOf(after).explored).toEqual(MAP.map(() => '111111'))
  })
  test('REQ-158: 入口にモンスターがいれば、同じ区画の最も近い空きマスに着く', () => {
    const block = (...cells: [number, number][]) =>
      accepted(
        inTown(({ floor }) => (floor.monsters = cells.map(([x, y], i) => monster(1600 + i, x, y)))),
        ENTER,
      ).party.position
    expect(block([1, 1])).toEqual({ depth: 1, x: 1, y: 2 })
    expect(block([1, 1], [1, 2])).toEqual({ depth: 1, x: 2, y: 1 })
    expect(block([1, 1], [1, 2], [2, 1], [2, 2])).toEqual({ depth: 1, x: 3, y: 1 })
  })
  test('REQ-158: 同じ近さなら、左、次に上のマスに着く', () => {
    const { game } = walkIn(
      ['-----', '|...|', '|.<>|', '|@..|', '-----'],
      ({ floor }) => (floor.monsters = [monster(1600, 2, 2)]),
      { mode: 'Town', scenario: scenarioWithMonsters() },
    )
    expect(accepted(game, ENTER).party.position).toEqual({ depth: 1, x: 1, y: 1 })
  })
  test('REQ-158: ドアやその向こうではなく、同じ区画のマスに着く', () => {
    const rows = ['------', '|<+.>|', '|.|..|', '|@|..|', '------']
    const { game } = walkIn(
      rows,
      ({ floor }) => (floor.monsters = [monster(1600, 1, 1), monster(1601, 1, 2)]),
      {
        mode: 'Town',
        scenario: scenarioWithMonsters(),
      },
    )
    expect(accepted(game, ENTER).party.position).toEqual({ depth: 1, x: 1, y: 3 })
  })

  test('REQ-167: 着いたのがエレベーターなら、そこで条件が達成になる', () => {
    const scenario = scenarioWithMonsters({ c1: ['k1'] })
    const { game } = walkIn(
      MAP,
      ({ dungeon, floor }) => {
        floor.monsters = [monster(1600, 1, 1)]
        scenario.keyItems.forEach((k) => (k.state = 'Held'))
        dungeon.elevators.push({
          stops: [
            { position: { depth: 1, x: 1, y: 2 }, conditionId: null },
            { position: { depth: 5, x: 2, y: 1 }, conditionId: 'c1' },
          ],
        })
      },
      { mode: 'Town', scenario },
    )
    accepted(game, ENTER, noDice, {}, [{ type: 'ConditionAchieved', condition: 'c1' }])
  })

  test('REQ-17: 行動可能な者がいないか、進行中のシナリオがなければ入れない', () => {
    expectRejected(
      inTown(({ save }) => (save.party.members = [])),
      ENTER,
      'NoAbleMember',
    )
    expectRejected(
      inTown(({ first }) => (first.status = 'Paralyzed')),
      ENTER,
      'NoAbleMember',
    )
    expectRejected(
      inTown(({ scenario }) => (scenario.status = 'Abandoned')),
      ENTER,
      'NoActiveCommission',
    )
    expectRejected(
      inTown(({ save }) => {
        save.scenario = null
        save.dungeon = null
      }),
      ENTER,
      'NoActiveCommission',
    )
  })
})

test('REQ-06, 168: 使えない状態と、行動可能な者がいないとき', () => {
  const { game } = walkIn(ROOM)
  for (const command of [move('Left'), PICK_UP]) {
    expectRejected({ ...game, mode: 'Camp' }, command, 'WrongMode')
    expectRejected(walkIn(ROOM, ({ first }) => (first.status = 'Asleep')).game, command, 'NoAbleMember')
  }
  expectRejected(game, ENTER, 'WrongMode')
})
