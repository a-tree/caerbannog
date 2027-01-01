import { describe, expect, test } from 'vitest'
import type { Game } from '../../src/domain/game.ts'
import type { Context } from '../../src/domain/result.ts'
import { advance, canAdvance, execute, type Command, type GameEvent } from '../../src/domain/turn.ts'
import type { Character, Dungeon, Position, Scenario } from '../../src/generated/save-data.ts'
import { giveCommission } from './commissions.ts'
import { digPit, draw, floorAt, lock, putEvent, putKeyItem, scenarioWith } from './dungeons.ts'
import { addMember, freeze, noDice, noDungeon, rules, tables } from './games.ts'
import { accepted, expectRejected, find } from './operate.ts'
import { floorOf, monster, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// 階を移る、着いたマスの落とし穴とイベント、街への帰還

const RIGHT: Command = { type: 'Move', direction: 'Right', pickUp: true }
const DOWN: Command = { type: 'UseStairs', direction: 'Down' }
const UP: Command = { type: 'UseStairs', direction: 'Up' }
const ride = (depth: number): Command => ({ type: 'RideElevator', depth })

/** 地下2階から下は、どの階も `<` が x=1、`>` が x=2（walks.ts の BELOW） */
const MAP = ['-------', '|<@.>.|', '|.....|', '-------']
const UP_AT = { x: 1, y: 1 }
const at2 = (x: number): Position => ({ depth: 2, x, y: 1 })
const standOn =
  (mark: string, edit: (parts: Parts) => void = () => undefined) =>
  (parts: Parts) => {
    parts.save.party.position = parts.at(mark)
    edit(parts)
  }
const dagger = (id: number) => ({ id, definitionId: 'dagger', quantity: 1, curseKnown: false })
const sprung: GameEvent = { type: 'TrapSprung', trapType: 'pit' }

/** 下の階にも編成があるシナリオ */
const scenarioBelow = (): Scenario => {
  const scenario = scenarioWithMonsters()
  const [row] = scenario.letterMap
  if (!row) throw new Error('編成がない')
  scenario.letterMap = [1, 2, 3, 4, 5].map((depth) => ({ ...row, depth }))
  return scenario
}

describe('REQ-42〜44: 階段', () => {
  test('下り階段で、1つ下の階の上り階段に着く。turn が 1 進む', () => {
    const { game } = walkIn(MAP, standOn('>'))
    const after = accepted(game, DOWN)
    expect(after.party.position).toEqual(at2(1))
    expect(after).toMatchObject({
      mode: 'Exploration',
      turn: game.turn + 1,
      phase: { kind: 'MonsterPhase' },
    })
  })
  test('上り階段で、1つ上の階の下り階段に着く', () => {
    const { game, at } = walkIn(MAP, ({ save }) => (save.party.position = at2(1)))
    expect(accepted(game, UP).party.position).toEqual(at('>'))
  })
  test('REQ-43: その向きの階段の上にいなければ拒否する', () => {
    const { game } = walkIn(MAP)
    expectRejected(game, DOWN, 'NotOnStairs')
    expectRejected(game, UP, 'NotOnStairs')
    expectRejected(walkIn(MAP, standOn('>')).game, UP, 'NotOnStairs')
    expectRejected(walkIn(MAP, standOn('<')).game, DOWN, 'NotOnStairs')
  })
  test('REQ-43: 通行条件が達成されていなければ拒否し、達成済みなら通れる', () => {
    const gated = (achieved: boolean) =>
      walkIn(
        MAP,
        standOn('>', ({ dungeon, scenario, at }) => {
          lock(dungeon, at('>'), 'c1')
          if (!achieved) {
            putKeyItem(dungeon, { depth: 1, x: 5, y: 1 }, 'k1')
            return
          }
          scenario.keyItems.forEach((k) => (k.state = 'Used'))
          scenario.conditions.forEach((c) => (c.achieved = true))
        }),
        { scenario: scenarioWith({ c1: ['k1'] }) },
      ).game
    expectRejected(gated(false), DOWN, 'ConditionUnmet')
    expect(accepted(gated(true), DOWN).party.position).toEqual(at2(1))
  })

  test('REQ-125: 元の階の追跡をやめさせる。ほかの階と、眠っている者は変えない', () => {
    const chaser = { ...monster(1600, 1, 2), mode: 'Hostile' as const, lostSightTurns: 3, dazed: true }
    const { game } = walkIn(
      MAP,
      standOn('>', ({ floor, dungeon }) => {
        floor.monsters = [chaser, monster(1601, 2, 2)]
        // 階を移った後は、その階の時間が動き出すだけで、ここでは変わらない
        floorAt(dungeon, at2(2)).monsters = [{ ...chaser, id: 1602, x: 2, y: 1 }]
      }),
      { scenario: scenarioBelow() },
    )
    const after = accepted(game, DOWN)
    expect(floorOf(after).monsters).toEqual([
      { ...chaser, mode: 'IdleWandering', lostSightTurns: 0, dazed: false },
      monster(1601, 2, 2),
    ])
    expect(floorOf(after, 2)).toEqual(floorOf(game, 2))
  })
  test('REQ-158: 着く先にモンスターがいれば、同じ区画の最も近い空きマスに着く', () => {
    const { game } = walkIn(
      MAP,
      standOn('>', ({ dungeon }) => {
        floorAt(dungeon, at2(1)).monsters = [monster(1600, 1, 1)]
      }),
      { scenario: scenarioBelow() },
    )
    expect(accepted(game, DOWN).party.position).toEqual(at2(2))
  })
  test('REQ-173, 167: 着いたマスの物は拾わないが、そこの通行条件は達成になる', () => {
    const { game } = walkIn(
      MAP,
      standOn('>', ({ dungeon, scenario }) => {
        const below = floorAt(dungeon, at2(1))
        below.items = [{ ...UP_AT, item: dagger(1500) }]
        lock(dungeon, at2(1), 'c1')
        scenario.keyItems.forEach((k) => (k.state = 'Held'))
      }),
      { scenario: scenarioWith({ c1: ['k1'] }) },
    )
    const after = accepted(game, DOWN, noDice, {}, [{ type: 'ConditionAchieved', condition: 'c1' }])
    expect(floorOf(after, 2).items).toEqual(floorOf(game, 2).items)
  })
})

describe('REQ-45: エレベーター', () => {
  const elevator = (conditionId: string | null = null) =>
    walkIn(
      ['-------', '|<E.>.|', '|@....|', '-------'],
      standOn('E', ({ dungeon, at }) => {
        dungeon.elevators.push({
          stops: [
            { position: at('E'), conditionId: null },
            { position: { depth: 3, x: 2, y: 1 }, conditionId },
            { position: { depth: 5, x: 2, y: 1 }, conditionId: null },
          ],
        })
        if (conditionId) putKeyItem(dungeon, at('@'), 'k1')
      }),
      { scenario: scenarioWith(conditionId ? { [conditionId]: ['k1'] } : {}) },
    ).game

  test('選んだ階に着く。turn が 1 進む', () => {
    const game = elevator()
    for (const depth of [3, 5]) {
      const after = accepted(game, ride(depth))
      expect(after.party.position).toEqual({ depth, x: 2, y: 1 })
      expect(after).toMatchObject({ turn: game.turn + 1, phase: { kind: 'MonsterPhase' } })
    }
  })
  test('行き先の階の条件だけを調べる', () => {
    expectRejected(elevator('c1'), ride(3), 'ConditionUnmet')
    expect(accepted(elevator('c1'), ride(5)).party.position).toMatchObject({ depth: 5 })
  })
  test('エレベーターの上にいないか、止まらない階か、今いる階なら拒否する', () => {
    expectRejected(walkIn(MAP).game, ride(3), 'NotOnElevator')
    expectRejected(elevator(), ride(2), 'NoSuchStop')
    expectRejected(elevator(), ride(1), 'NoSuchStop')
  })
})

describe('REQ-55, 56, 166: 落とし穴', () => {
  const PIT = { x: 3, y: 1 }
  const dropTo = (to: Position, edit: (parts: Parts) => void = () => undefined, scenario?: Scenario) =>
    walkIn(
      MAP,
      (parts) => {
        digPit(parts.dungeon, { depth: 1, ...PIT }, to)
        edit(parts)
      },
      scenario && { scenario },
    ).game

  test('入ると下の階に落ちる。罠は見つけた状態になり、turn は 1 だけ進む', () => {
    const game = dropTo(at2(2))
    const after = accepted(game, RIGHT, noDice, {}, [sprung])
    expect(after.party.position).toEqual(at2(2))
    expect(after.turn).toBe(game.turn + 1)
    expect(floorOf(after).traps).toMatchObject([{ ...PIT, state: 'Discovered' }])
  })
  test('見つけた罠にも落ちる。解除した罠には落ちない', () => {
    const inState = (state: 'Discovered' | 'Disarmed') =>
      dropTo(at2(2), ({ floor }) => {
        floor.traps.forEach((trap) => (trap.state = state))
      })
    expect(accepted(inState('Discovered'), RIGHT, noDice, {}, [sprung]).party.position).toEqual(at2(2))
    expect(accepted(inState('Disarmed'), RIGHT).party.position).toEqual({ depth: 1, ...PIT })
  })
  test('REQ-56: LITOFEIT が有効なら落ちず、罠も見つからない', () => {
    const game = dropTo(at2(2), ({ save }) => {
      save.party.activeEffects = [{ spell: 'litofeit', duration: 'WholeExpedition', remainingTurns: null }]
    })
    const after = accepted(game, RIGHT)
    expect(after.party.position).toEqual({ depth: 1, ...PIT })
    expect(floorOf(after).traps).toEqual(floorOf(game).traps)
  })
  test('REQ-37, 173: 穴のマスの物は拾い、落ちた先の物は拾わない', () => {
    const game = dropTo(at2(2), ({ floor, dungeon }) => {
      floor.items = [{ ...PIT, item: dagger(1500) }]
      floorAt(dungeon, at2(2)).items = [{ x: 2, y: 1, item: dagger(1501) }]
    })
    const after = accepted(game, RIGHT, noDice, {}, [
      { type: 'ItemPickedUp', character: 1, definitionId: 'dagger', quantity: 1 },
      sprung,
    ])
    expect(floorOf(after).items).toEqual([])
    expect(floorOf(after, 2).items).toEqual(floorOf(game, 2).items)
  })
  test('REQ-125, 158: 元の階の追跡が切れ、着く先のモンスターを避ける', () => {
    const game = dropTo(
      at2(2),
      ({ floor, dungeon }) => {
        floor.monsters = [{ ...monster(1600, 1, 2), mode: 'Hostile' }]
        floorAt(dungeon, at2(2)).monsters = [monster(1601, 2, 1)]
      },
      scenarioBelow(),
    )
    const after = accepted(game, RIGHT, noDice, {}, [sprung])
    expect(after.party.position).toEqual(at2(1))
    expect(floorOf(after).monsters).toMatchObject([{ mode: 'IdleWandering' }])
  })
  test('REQ-166: 落ちた先のイベントが起きる。穴のマスのイベントは起きない', () => {
    const last: Position = { depth: 5, x: 2, y: 1 }
    const game = dropTo(
      last,
      ({ dungeon }) => {
        putEvent(dungeon, { depth: 1, ...PIT }, 'e1')
        putEvent(dungeon, last, 'e2')
      },
      scenarioWith({}, { goal: ['e2'], grants: { e1: [] } }),
    )
    const after = accepted(game, RIGHT, noDice, {}, [sprung, { type: 'OneTimeEventOccurred', event: 'e2' }])
    expect(after.party.position).toEqual(last)
    expect(after.turn).toBe(game.turn + 1)
    expect(floorOf(after).oneTimeEvents).toEqual(floorOf(game).oneTimeEvents)
  })
})

describe('REQ-158, 166: モンスターを避けて着いたマスのイベントも起きる', () => {
  /** 2階に着くと、モンスターを避けて、ワープ先の登録のマスに着く */
  const arriveBeside = (mark: string, edit?: (parts: Parts) => void) =>
    walkIn(
      ['-------', '|<E>..|', '|@....|', '-------'],
      standOn(mark, (parts) => {
        const { dungeon, scenario } = parts
        const landing = floorAt(dungeon, at2(1))
        landing.repeatableEvents = [
          {
            x: 2,
            y: 1,
            definitionId: 'warp-registration',
            effect: 'WarpRegistration',
            warpDestinationId: 'w1',
          },
        ]
        landing.monsters = [monster(1600, 1, 1)]
        scenario.warpDestinations = [{ id: 'w1', definitionId: 'moon-altar', registered: false }]
        dungeon.warpPoints = [{ warpDestinationId: 'w1', position: { depth: 5, x: 2, y: 1 } }]
        edit?.(parts)
      }),
      { scenario: scenarioBelow() },
    ).game
  const event: GameEvent = { type: 'RepeatableEventOccurred', definitionId: 'warp-registration' }
  const waiting = {
    phase: { kind: 'WarpChoice', warp: 'w1', monstersNext: true },
    party: { position: at2(2) },
  }

  test('階段', () => {
    expect(accepted(arriveBeside('>'), DOWN, noDice, {}, [event])).toMatchObject(waiting)
  })
  test('REQ-94: 続く効果は、着いたときに1だけ減り、ワープ先の登録では減らない', () => {
    const effect = { spell: 'milwa', duration: 'LongTurns' as const, remainingTurns: 2 }
    const game = arriveBeside('>', ({ save }) => (save.party.activeEffects = [effect]))
    const arrived = accepted(game, DOWN, noDice, {}, [event])
    const registered = advance(arrived, { dice: noDice, rules, tables, createDungeon: noDungeon }).game
    for (const { party } of [arrived, registered])
      expect(party.activeEffects).toEqual([{ ...effect, remainingTurns: 1 }])
  })
  test('エレベーター', () => {
    const game = arriveBeside('E', ({ dungeon, at }) => {
      dungeon.elevators.push({
        stops: [at('E'), at2(1)].map((position) => ({ position, conditionId: null })),
      })
    })
    expect(accepted(game, ride(2), noDice, {}, [event])).toMatchObject(waiting)
  })
})

describe('REQ-104: イベントA', () => {
  const HERE: Position = { depth: 1, x: 3, y: 1 }
  test('一度だけ起き、マスから消える。与えるキーアイテムを持つ', () => {
    const { game } = walkIn(
      MAP,
      ({ dungeon }) => {
        putEvent(dungeon, HERE, 'e1')
        putEvent(dungeon, { depth: 1, x: 5, y: 2 }, 'e2')
      },
      { scenario: scenarioWith({}, { goal: ['e1'], grants: { e1: ['k1', 'k2'], e2: ['k3'] } }) },
    )
    const after = accepted(game, RIGHT, noDice, {}, [
      { type: 'OneTimeEventOccurred', event: 'e1' },
      { type: 'KeyItemFound', keyItem: 'k1' },
      { type: 'KeyItemFound', keyItem: 'k2' },
    ])
    expect(after.scenario?.events.map(({ occurred }) => occurred)).toEqual([true, false])
    expect(after.scenario?.keyItems.map(({ id, state }) => [id, state])).toEqual(
      expect.arrayContaining([
        ['k1', 'Held'],
        ['k2', 'Held'],
        ['k3', 'NotFound'],
      ]),
    )
    expect(floorOf(after).oneTimeEvents).toEqual([{ x: 5, y: 2, eventId: 'e2' }])
  })
  test('REQ-38: m の移動でも起きる', () => {
    const { game } = walkIn(
      MAP,
      ({ dungeon }) => {
        putEvent(dungeon, HERE, 'e1')
      },
      {
        scenario: scenarioWith({}, { goal: ['e1'] }),
      },
    )
    accepted(game, { ...RIGHT, pickUp: false }, noDice, {}, [{ type: 'OneTimeEventOccurred', event: 'e1' }])
  })
  test('REQ-167: 階段の上のイベントで必要なものが揃えば、続けて達成になる', () => {
    const { game } = walkIn(
      ['-----', '|<@>|', '-----'],
      ({ dungeon, at }) => {
        lock(dungeon, at('>'), 'c1')
        putEvent(dungeon, at('>'), 'e1')
      },
      { scenario: scenarioWith({ c1: ['k1'] }, { grants: { e1: ['k1'] } }) },
    )
    const after = accepted(game, RIGHT, noDice, {}, [
      { type: 'OneTimeEventOccurred', event: 'e1' },
      { type: 'KeyItemFound', keyItem: 'k1' },
      { type: 'ConditionAchieved', condition: 'c1' },
    ])
    expect(after.scenario?.keyItems).toMatchObject([{ id: 'k1', state: 'Used' }])
  })
  test('REQ-166: ダンジョンに入って着いたマスでは、罠もイベントも起きない', () => {
    const { game } = walkIn(
      ['-----', '|<@>|', '|...|', '-----'],
      ({ floor, dungeon }) => {
        floor.monsters = [monster(1600, 1, 1)]
        putEvent(dungeon, { depth: 1, x: 1, y: 2 }, 'e1')
      },
      {
        mode: 'Town',
        scenario: { ...scenarioWith({}, { goal: ['e1'] }), letterMap: scenarioBelow().letterMap },
      },
    )
    const after = accepted(game, { type: 'EnterDungeon' })
    expect(after.party.position).toEqual({ depth: 1, x: 1, y: 2 })
    expect(after.scenario).toEqual(game.scenario)
  })
})

describe('REQ-105: イベントB は毎回起きる', () => {
  test('入り直すと、もう一度起きる。マスからは消えない', () => {
    const { game } = walkIn(MAP, ({ floor }) =>
      floor.repeatableEvents.push({
        ...{ x: 3, y: 1, definitionId: 'spring', effect: 'Other', warpDestinationId: null },
      }),
    )
    const event: GameEvent = { type: 'RepeatableEventOccurred', definitionId: 'spring' }
    const first = accepted(game, RIGHT, noDice, {}, [event])
    expect(floorOf(first).repeatableEvents).toEqual(floorOf(game).repeatableEvents)
    const back: Game = { ...first, party: game.party, phase: { kind: 'Input' } }
    accepted(back, RIGHT, noDice, {}, [event])
  })
})

describe('REQ-139, 161: ワープ先の登録', () => {
  const SLOTS = rules.limits.warpSlots
  const context: Context = { dice: noDice, rules, tables, createDungeon: noDungeon }
  /** 登録するイベントのマスに入る手前。w1 が登録するもので、w2 は登録済み。目印を markers 個置いてある */
  const before = (markers: number, w1Registered = false) =>
    walkIn(MAP, ({ dungeon, floor, scenario }) => {
      const altar = { definitionId: 'warp-registration', effect: 'WarpRegistration' as const }
      floor.repeatableEvents = [
        { x: 3, y: 1, ...altar, warpDestinationId: 'w1' },
        { x: 5, y: 2, ...altar, warpDestinationId: 'w2' },
      ]
      scenario.warpDestinations = [
        { id: 'w1', definitionId: 'moon-altar', registered: w1Registered },
        { id: 'w2', definitionId: 'moon-altar', registered: true },
      ]
      dungeon.warpPoints = ['w1', 'w2'].map((warpDestinationId) => ({ warpDestinationId, position: at2(1) }))
      dungeon.markers = Array.from({ length: markers }, (_, i) => ({
        ...{ depth: 1 + (i % 5), x: i < 5 ? 1 : 2, y: 1 },
      }))
    }).game
  const event: GameEvent = { type: 'RepeatableEventOccurred', definitionId: 'warp-registration' }
  const registeredOf = (game: Game) =>
    game.scenario?.warpDestinations.filter((warp) => warp.registered).map(({ id }) => id)
  const enter = (game: Game) => accepted(game, RIGHT, noDice, {}, [event])

  test('枠に空きがあれば、選ばせずに登録し、モンスターの行動に続く', () => {
    const game = before(SLOTS - 2)
    const waiting = enter(game)
    expect(waiting).toMatchObject({
      phase: { kind: 'WarpChoice', warp: 'w1', monstersNext: true },
      turn: game.turn + 1,
    })
    expect(canAdvance(waiting, rules)).toBe(true)
    const { game: after, events } = advance(freeze(waiting), context)
    expect(events).toEqual([{ type: 'WarpRegistered', warp: 'w1' }])
    expect(registeredOf(after)).toEqual(['w1', 'w2'])
    expect(after).toMatchObject({ phase: { kind: 'MonsterPhase' }, turn: game.turn + 1 })
    expect(after.dungeon).toEqual(waiting.dungeon)
  })
  test('登録済みなら、イベントは起きるが、登録も選択もない', () => {
    expect(enter(before(SLOTS - 2, true)).phase).toEqual({ kind: 'MonsterPhase' })
  })

  const full = () => enter(before(SLOTS - 1))
  const registered: GameEvent[] = [{ type: 'WarpRegistered', warp: 'w1' }]
  const register = (replace: Extract<Command, { type: 'RegisterWarp' }>['replace']): Command => ({
    type: 'RegisterWarp',
    replace,
  })
  test('一杯なら選択を待つ', () => {
    expect(canAdvance(full(), rules)).toBe(false)
    expect(registeredOf(full())).toEqual(['w2'])
  })
  test('目印を1つ消して登録する。手元には戻らない', () => {
    const waiting = full()
    const [first, ...rest] = waiting.dungeon?.markers ?? []
    if (!first) throw new Error('目印がない')
    const after = accepted(waiting, register({ kind: 'Marker', position: first }), noDice, {}, registered)
    expect(after.dungeon?.markers).toEqual(rest)
    expect(registeredOf(after)).toEqual(['w1', 'w2'])
    expect(after.roster).toEqual(waiting.roster)
    expect(after).toMatchObject({ phase: { kind: 'MonsterPhase' }, turn: waiting.turn })
  })
  test('登録済みのワープ先を1つ消して登録する', () => {
    const after = accepted(full(), register({ kind: 'Warp', id: 'w2' }), noDice, {}, registered)
    expect(registeredOf(after)).toEqual(['w1'])
    expect(after.dungeon?.markers).toHaveLength(SLOTS - 1)
  })
  test('見送れば、枠は変わらない', () => {
    const waiting = full()
    const after = accepted(waiting, { type: 'DeclineWarp' })
    expect(after).toEqual({ ...waiting, phase: { kind: 'MonsterPhase' } })
  })
  test('ない目印と、登録していないワープ先は選べない', () => {
    expectRejected(
      full(),
      register({ kind: 'Marker', position: { depth: 1, x: 5, y: 2 } }),
      'NothingToRemove',
    )
    expectRejected(full(), register({ kind: 'Warp', id: 'w1' }), 'NothingToRemove')
  })
  test('REQ-168: 行動可能な者がいなくなっていても選べる', () => {
    const waiting = full()
    const asleep: Game = { ...waiting, roster: waiting.roster.map((c) => ({ ...c, status: 'Asleep' })) }
    accepted(asleep, { type: 'DeclineWarp' })
  })
  test('枠に空きがあれば自動で登録されるので、見送ることも入れ替えることもできない', () => {
    const waiting = enter(before(SLOTS - 2))
    expectRejected(waiting, { type: 'DeclineWarp' }, 'Busy')
    expectRejected(waiting, register({ kind: 'Warp', id: 'w2' }), 'Busy')
  })
  test('登録を待っていないときは答えられず、待っている間はほかの操作ができない', () => {
    expectRejected(before(1), { type: 'DeclineWarp' }, 'WrongMode')
    expectRejected(before(1), register({ kind: 'Warp', id: 'w2' }), 'WrongMode')
    expectRejected(full(), RIGHT, 'Busy')
  })
})

describe('街への帰還', () => {
  const { dungeon: rebuilt } = draw(
    ['------', '|.<.>|', '------'],
    ...Array.from({ length: 3 }, () => ['----', '|<>|', '----']),
    ['----', '|<.|', '----'],
  )
  /** 形状の作り直しに渡されたシナリオを覚えておく */
  const rebuilding = () => {
    const asked: unknown[] = []
    const createDungeon: Context['createDungeon'] = (scenario) => {
      asked.push(scenario)
      return structuredClone(rebuilt)
    }
    return { createDungeon, asked }
  }
  const home = (edit?: (parts: Parts) => void, scenario = scenarioWith({}), events: GameEvent[] = []) => {
    const { game } = walkIn(MAP, standOn('<', edit), { scenario })
    const using = rebuilding()
    return { game, after: accepted(game, UP, noDice, using, events), asked: using.asked }
  }

  test('REQ-44, 26: 地下1階の上り階段で街に戻り、形状だけを作り直す。turn が 1 進む', () => {
    const { game, after, asked } = home(({ dungeon }) => {
      dungeon.markers = [{ depth: 1, x: 1, y: 1 }]
    })
    expect(after).toEqual({
      ...game,
      mode: 'Town',
      phase: { kind: 'Input' },
      turn: game.turn + 1,
      party: { ...game.party, position: null },
      dungeon: rebuilt,
    })
    expect(asked).toEqual([game.scenario])
  })
  test('REQ-96: 有効な効果が全て消え、眠り・毒・沈黙が治る', () => {
    const ailing: Partial<Character> = { poisoned: true, silenced: true }
    const { after } = home(({ save, first }) => {
      Object.assign(first, ailing)
      addMember(save, { ...ailing, status: 'Asleep' })
      const add = (id: number, status: Character['status'], hp = 1) => {
        save.roster.push({ ...first, ...ailing, id, name: `${id}人目`, status, hp, inventory: [] })
        save.party.members.push(id)
      }
      add(3, 'Paralyzed')
      add(4, 'Dead', 0)
      save.party.activeEffects = [
        { spell: 'milwa', duration: 'LongTurns', remainingTurns: 5 },
        { spell: 'maporfic', duration: 'WholeExpedition', remainingTurns: null },
      ]
    })
    expect(after.party.activeEffects).toEqual([])
    expect(after.roster.map((c) => c.status)).toEqual(['Ok', 'Ok', 'Paralyzed', 'Dead'])
    expect(after.roster.map((c) => c.poisoned || c.silenced)).toEqual([false, false, false, false])
  })
  test('INV-11, 20: ワープ先の登録、集めた品、起きたイベント、達成済みの条件は、そのまま残る', () => {
    const scenario = scenarioWith({ c1: ['k1'] }, { goal: ['k2', 'e2'], grants: { e1: [] } })
    scenario.keyItems.forEach((k) => (k.state = k.id === 'k1' ? 'Used' : 'Held'))
    scenario.events.forEach((e) => (e.occurred = e.id === 'e1'))
    scenario.conditions.forEach((c) => (c.achieved = true))
    scenario.warpDestinations = [
      { id: 'w1', definitionId: 'moon-altar', registered: true },
      { id: 'w2', definitionId: 'moon-altar', registered: false },
    ]
    /** まだ起きていないイベントと、ワープ先を置く */
    const furnish = (dungeon: Dungeon): Dungeon => {
      const spot: Position = { depth: 1, x: 3, y: 1 }
      const warps = ['w1', 'w2']
      putEvent(dungeon, spot, 'e2')
      dungeon.warpPoints = warps.map((warpDestinationId) => ({ warpDestinationId, position: spot }))
      floorAt(dungeon, spot).repeatableEvents = warps.map((warpDestinationId) => ({
        ...{ x: 3, y: 1, definitionId: 'warp-registration', effect: 'WarpRegistration', warpDestinationId },
      }))
      return dungeon
    }
    const { game } = walkIn(
      MAP,
      standOn('<', ({ dungeon }) => {
        furnish(dungeon)
      }),
      { scenario },
    )
    const after = accepted(game, UP, noDice, { createDungeon: () => furnish(structuredClone(rebuilt)) })
    expect(after.scenario).toEqual(game.scenario)
    expect(after.roster).toEqual(game.roster)
  })

  test('REQ-143, 141: 目的を果たしていれば達成になり、パーティの MAGE だけが ABRIEL を使えるようになる', () => {
    const scenario = { ...scenarioWith({}), status: 'GoalMet' as const }
    const { after, asked } = home(
      ({ save, first }) => {
        first.class = 'Mage'
        const add = (id: number, change: Partial<Character>) =>
          save.roster.push({ ...first, id, name: `${id}人目`, inventory: [], ...change })
        add(2, { class: 'Bishop' })
        add(3, { class: 'Samurai' })
        add(4, { class: 'Mage', status: 'Dead', hp: 0 })
        add(5, { class: 'Mage' })
        add(6, { class: 'Fighter', abrielUnlocked: true })
        save.party.members.push(2, 3, 4, 6)
      },
      scenario,
      [
        { type: 'ScenarioCompleted' },
        ...[1, 4].map((character) => ({ type: 'AbrielUnlocked', character }) as const),
      ],
    )
    expect(after.scenario?.status).toBe('Completed')
    expect(after.roster.map((c) => c.abrielUnlocked)).toEqual([true, false, false, true, false, true])
    expect(asked).toEqual([after.scenario])
  })
  test('REQ-256: 達成して戻ると、パーティの死亡・灰・消失でない者に称号が付き、前からの称号は残る', () => {
    const scenario = { ...scenarioWith({}), status: 'GoalMet' as const }
    const { after } = home(
      ({ save, first }) => {
        first.class = 'Fighter'
        const add = (id: number, change: Partial<Character>) =>
          save.roster.push({ ...first, id, name: `${id}人目`, inventory: [], ...change })
        add(2, { status: 'Petrified' })
        add(3, { status: 'Dead', hp: 0 })
        add(4, { status: 'Ashes', hp: 0 })
        add(5, { status: 'Lost', hp: 0 })
        add(6, { status: 'Dead', hp: 0, honored: true })
        add(7, {})
        save.party.members.push(2, 3, 4, 5, 6)
      },
      scenario,
      [{ type: 'ScenarioCompleted' }],
    )
    expect(after.roster.map((c) => c.honored)).toEqual([true, true, false, false, false, true, false])
  })
  test('REQ-143, INV-34, 36: 目的を果たして戻っても、報酬はまだ渡さず、依頼の内容と一覧は変わらない', () => {
    const scenario = { ...scenarioWith({}), status: 'GoalMet' as const }
    const { game, after } = home(
      ({ save, first }) => {
        first.class = 'Fighter'
        giveCommission(save)
      },
      scenario,
      [{ type: 'ScenarioCompleted' }],
    )
    const { commissionBoard, guildTrust, nextId } = game
    expect(after).toMatchObject({ commissionBoard, guildTrust, nextId })
    expect(after.scenario).toEqual({ ...game.scenario, status: 'Completed' })
    expect(after.roster).toEqual(game.roster.map((c) => ({ ...c, honored: true })))
  })
  test('REQ-141, 256: 称号と ABRIEL を得られない依頼では、どちらも得ない', () => {
    const scenario = { ...scenarioWith({}), status: 'GoalMet' as const, honors: false }
    const { after } = home(({ first }) => (first.class = 'Mage'), scenario, [{ type: 'ScenarioCompleted' }])
    expect(after.scenario?.status).toBe('Completed')
    expect(find(after, 1)).toMatchObject({ honored: false, abrielUnlocked: false })
  })
  test('REQ-256: 目的を果たしていなければ、称号は付かない', () => {
    expect(find(home().after, 1).honored).toBe(false)
  })
  test('REQ-141: 目的を果たしていなければ、使えるようにならない', () => {
    expect(find(home().after, 1).abrielUnlocked).toBe(false)
  })

  test('REQ-105, 157: 街へのワープ地点に着くと、そのまま街に戻る', () => {
    const rows = ['-------', '|<@W>.|', '|.....|', '-------']
    const { game } = walkIn(rows)
    const after = accepted(game, RIGHT, noDice, rebuilding(), [
      { type: 'RepeatableEventOccurred', definitionId: 'town-warp' },
    ])
    expect(after).toMatchObject({
      mode: 'Town',
      turn: game.turn + 1,
      phase: { kind: 'Input' },
      dungeon: rebuilt,
    })
    expect(after.party.position).toBeNull()
  })
})

describe('REQ-48, 126: キャンプに入る', () => {
  const CAMP: Command = { type: 'EnterCamp' }
  test('時間を止めて Camp になる', () => {
    const { game } = walkIn(MAP)
    expect(accepted(game, CAMP)).toEqual({ ...game, mode: 'Camp' })
  })
  const withFoe = (change: Partial<ReturnType<typeof monster>>, rows = MAP) =>
    walkIn(rows, ({ floor }) => (floor.monsters = [{ ...monster(1600, 5, 1), mode: 'Hostile', ...change }]), {
      scenario: scenarioBelow(),
    }).game
  const awake = [
    {
      monsterId: 'm1',
      identified: false,
      members: [
        { hp: 3, status: 'Asleep' as const, silenced: false },
        { hp: 3, status: 'Ok' as const, silenced: false },
      ],
    },
  ]

  test('Hostile のモンスターパーティに見られていれば拒否する', () => {
    expectRejected(withFoe({ groups: awake }), CAMP, 'SeenByHostile')
  })
  test('全員が眠っているか、Hostile でないか、見通せなければ入れる', () => {
    accepted(withFoe({}), CAMP)
    accepted(withFoe({ groups: awake, mode: 'IdleWandering' }), CAMP)
    accepted(withFoe({ groups: awake }, ['-------', '|<@+>.|', '|.|...|', '-------']), CAMP)
  })
})

test('REQ-06, 168: 使えない状態と、行動可能な者がいないとき', () => {
  const commands: Command[] = [DOWN, UP, ride(2), { type: 'EnterCamp' }]
  const { game } = walkIn(MAP, standOn('>'))
  const helpless = walkIn(
    MAP,
    standOn('>', ({ first }) => (first.status = 'Asleep')),
  ).game
  for (const command of commands) {
    expectRejected({ ...game, mode: 'Camp' }, command, 'WrongMode')
    expectRejected(helpless, command, 'NoAbleMember')
  }
  expect(execute(game, DOWN, { dice: noDice, rules, tables, createDungeon: noDungeon }).type).toBe('Accepted')
})
