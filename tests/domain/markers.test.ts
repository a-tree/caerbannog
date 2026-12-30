import { describe, expect, test } from 'vitest'
import type { Game } from '../../src/domain/game.ts'
import type { Command } from '../../src/domain/turn.ts'
import type { WarpTarget } from '../../src/domain/warp.ts'
import type { Character, Dungeon, Position, Scenario } from '../../src/generated/save-data.ts'
import { lock, putKeyItem } from './dungeons.ts'
import { addMember, noDice, noDungeon, queuedDice, rules, tables, withPhase } from './games.ts'
import { accepted, expectRejected, find, passed } from './operate.ts'
import { floorOf, monster, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// 目印を置く・消すことと、行き先を選ぶキャンプの MALOR（Issue #118）

const points = (left: number) => Array.from({ length: 7 }, () => left)
const CASTER: Partial<Character> = {
  ...{ class: 'Mage', knownSpells: ['malor'] },
  ...{ mp: { Mage: points(2), Priest: points(0) }, maxMp: { Mage: points(2), Priest: points(0) } },
}
const spot = (x: number, y: number, depth = 1): Position => ({ depth, x, y })
const markerAt = (x: number, y: number, depth = 1): WarpTarget => ({
  ...{ kind: 'Marker', position: spot(x, y, depth) },
})
const W1: WarpTarget = { kind: 'Warp', id: 'w1' }
const bag = (quantity: number) => [
  { item: { id: 1500, definitionId: 'marker', quantity, curseKnown: false }, equipped: false },
]
const ROOM = ['---------', '|<..@..>|', '|.......|', '---------']

const camp = (
  edit: (parts: Parts) => void = () => undefined,
  {
    rows = ROOM,
    scenario = scenarioWithMonsters(),
    mode = 'Camp',
  }: { rows?: string[]; scenario?: Scenario; mode?: 'Camp' | 'Exploration' | 'Town' } = {},
): Game =>
  walkIn(
    rows,
    (parts) => {
      Object.assign(parts.first, { hp: 9, maxHp: 9, inventory: bag(2) }, CASTER)
      edit(parts)
    },
    { scenario, mode },
  ).game
/** w1 は (6,2)、w2 は地下2階。registered の分だけ登録済み */
const withWarps =
  (...registered: string[]) =>
  ({ dungeon, floor, scenario }: Parts) => {
    const ids = ['w1', 'w2']
    floor.repeatableEvents.push(
      ...ids.map((warpDestinationId, i) => ({
        ...{ x: 5 + i, y: 1, definitionId: 'warp-registration', warpDestinationId },
        effect: 'WarpRegistration' as const,
      })),
    )
    scenario.warpDestinations = ids.map((id) => ({
      ...{ id, definitionId: 'moon-altar', registered: registered.includes(id) },
    }))
    dungeon.warpPoints = [
      { warpDestinationId: 'w1', position: spot(6, 2) },
      { warpDestinationId: 'w2', position: spot(1, 1, 2) },
    ]
  }

describe('REQ-136, 137: 目印を置く', () => {
  const place = (character = 1, item = 1500): Command => ({ type: 'PlaceMarker', character, item })
  const PLACED = { type: 'MarkerPlaced' as const }
  test('今いるマスに置き、束から1つ減る。キャンプのまま', () => {
    const before = camp()
    const after = accepted(before, place(), noDice, {}, [PLACED])
    expect(after).toEqual({
      ...passed(before),
      dungeon: { ...before.dungeon, markers: [spot(4, 1)] },
      roster: before.roster.map((c) => ({ ...c, inventory: bag(1) })),
    })
  })
  test('最後の1つなら、持ち物からなくなる', () => {
    expect(
      find(
        accepted(
          camp(({ first }) => (first.inventory = bag(1))),
          place(),
          noDice,
          {},
          [PLACED],
        ),
        1,
      ).inventory,
    ).toEqual([])
  })
  test('ほかの階の同じ座標に置いてあっても、置ける', () => {
    const after = accepted(
      camp(({ dungeon }) => (dungeon.markers = [spot(1, 1, 2)])),
      place(),
      noDice,
      {},
      [PLACED],
    )
    expect(after.dungeon?.markers).toEqual([spot(1, 1, 2), spot(4, 1)])
  })
  test('枠が1つ空いていれば置け、一杯なら拒否する。登録していないワープ先は数えない', () => {
    const filled = (count: number) =>
      camp((parts) => {
        withWarps('w1')(parts)
        parts.dungeon.markers = Array.from({ length: count }, (_, i) =>
          i < 3 ? spot(i + 1, 1) : spot(i - 2, 2),
        )
      })
    expect(
      accepted(filled(rules.limits.warpSlots - 2), place(), noDice, {}, [PLACED]).dungeon?.markers,
    ).toHaveLength(7)
    expectRejected(filled(rules.limits.warpSlots - 1), place(), 'WarpSlotsFull')
  })
  test('同じマスには2つ置けない', () => {
    expectRejected(
      camp(({ dungeon }) => (dungeon.markers = [spot(4, 1)])),
      place(),
      'AlreadyPlaced',
    )
  })
  test('REQ-239: ドアのマスには置けない', () => {
    const rows = ['---------', '|<..+..>|', '|...|...|', '---------']
    const onDoor = camp(({ save }) => (save.party.position = spot(4, 1)), {
      rows: rows.map((row, y) => (y === 2 ? '|..@|...|' : row)),
    })
    expectRejected(onDoor, place(), 'OnDoor')
  })
  test('目印でない品、持っていない品、パーティにいない者では置けない', () => {
    const dagger = [
      { item: { id: 1500, definitionId: 'dagger', quantity: 1, curseKnown: false }, equipped: false },
    ]
    expectRejected(
      camp(({ first }) => (first.inventory = dagger)),
      place(),
      'NotUsable',
    )
    expectRejected(camp(), place(1, 1501), 'NoItem')
    expectRejected(camp(), place(9), 'NotInParty')
  })
  test('キャンプでなければ置けない。処理の途中にも置けない', () => {
    expectRejected(camp(undefined, { mode: 'Town' }), place(), 'WrongMode')
    expectRejected(camp(undefined, { mode: 'Exploration' }), place(), 'WrongMode')
    expectRejected(withPhase(camp(), { kind: 'MonsterPhase' }), place(), 'Busy')
  })
})

describe('REQ-162: 行き先を消す', () => {
  const remove = (target: WarpTarget): Command => ({ type: 'RemoveWarp', target })
  const before = camp((parts) => {
    withWarps('w1')(parts)
    parts.dungeon.markers = [spot(2, 1), spot(1, 1, 2)]
  })
  test('選んだ目印だけが消え、手元に戻らない', () => {
    const after = accepted(before, remove(markerAt(1, 1, 2)))
    expect(after).toEqual({ ...before, dungeon: { ...before.dungeon, markers: [spot(2, 1)] } })
  })
  test('ワープ先は未登録になり、目印は残る', () => {
    const after = accepted(before, remove(W1))
    expect(after.scenario?.warpDestinations.map(({ registered }) => registered)).toEqual([false, false])
    expect(after.dungeon).toEqual(before.dungeon)
  })
  test('ないものは消せない。キャンプでだけ消せる', () => {
    expectRejected(before, remove(markerAt(3, 1)), 'NothingToRemove')
    expectRejected(before, remove({ kind: 'Warp', id: 'w2' }), 'NothingToRemove')
    expectRejected({ ...before, mode: 'Exploration' }, remove(W1), 'WrongMode')
  })
})

describe('REQ-97: キャンプの MALOR', () => {
  const malor = (destination?: WarpTarget): Command => ({
    ...{ type: 'CastInCamp', character: 1, spell: 'malor' },
    ...(destination && { destination }),
  })
  const TOLD = [
    { type: 'SpellCast', character: 1, spell: 'malor' },
    { type: 'Relocated', to: 'ChosenWarp' },
  ] as const
  const marked =
    (...markers: Position[]) =>
    ({ dungeon }: Parts) =>
      (dungeon.markers = markers)

  test('目印へ移り、キャンプを出る。MP が1減り、目印は残る。turn は進まず、モンスターも動かない', () => {
    const before = camp((parts) => {
      marked(spot(2, 2))(parts)
      parts.floor.monsters = [monster(1600, 6, 2)]
    })
    const after = accepted(before, malor(markerAt(2, 2)), noDice, {}, [...TOLD])
    expect(after).toMatchObject({ mode: 'Exploration', phase: { kind: 'Input' }, turn: before.turn })
    expect(after.party.position).toEqual(spot(2, 2))
    expect(after.dungeon?.markers).toEqual([spot(2, 2)])
    expect(find(after, 1).mp.Mage).toEqual([2, 2, 2, 2, 2, 2, 1])
    expect(floorOf(after).monsters).toEqual(floorOf(before).monsters)
  })
  test('登録済みのワープ先へ移る。登録は残る', () => {
    const after = accepted(camp(withWarps('w1')), malor(W1), noDice, {}, [...TOLD])
    expect(after.party.position).toEqual(spot(6, 2))
    expect(after.scenario?.warpDestinations[0]?.registered).toBe(true)
  })
  test('REQ-125: 別の階へも移れ、元の階の追跡はやめさせる', () => {
    const before = camp((parts) => {
      withWarps('w2')(parts)
      const awake = monster(1600, 6, 2)
      awake.groups.forEach((g) => {
        g.members.forEach((m) => (m.status = 'Ok'))
      })
      parts.floor.monsters = [{ ...awake, mode: 'Hostile', dazed: true }]
    })
    const after = accepted(before, malor({ kind: 'Warp', id: 'w2' }), noDice, {}, [...TOLD])
    expect(after.party.position).toEqual(spot(1, 1, 2))
    expect(floorOf(after).monsters).toMatchObject([{ x: 6, y: 2, mode: 'IdleWandering', dazed: false }])
  })
  test('REQ-140: 行き先が1つもなければ拒否する。選んでいないか、登録していない行き先も同じ', () => {
    expectRejected(camp(), malor(), 'NoDestination')
    expectRejected(camp(withWarps('w1')), malor(), 'NoDestination')
    expectRejected(camp(withWarps('w1')), malor({ kind: 'Warp', id: 'w2' }), 'NoDestination')
    expectRejected(camp(marked(spot(2, 2))), malor(markerAt(3, 2)), 'NoDestination')
  })
  test('REQ-101: 唱えられない理由は、行き先より先に示す', () => {
    expectRejected(
      camp(({ first }) => (first.silenced = true)),
      malor(),
      'Silenced',
    )
    expectRejected(
      camp(({ first }) => (first.mp = { Mage: points(0), Priest: points(0) })),
      malor(),
      'NoPoints',
    )
  })

  /** 右の部屋は、入口のドアも上り階段も、条件 c1 が要る */
  const locked = (isHeld: boolean) =>
    camp(
      ({ dungeon, scenario, at }) => {
        lock(dungeon, spot(7, 2), 'c1')
        lock(dungeon, spot(9, 1), 'c1')
        putKeyItem(dungeon, at('<'), 'k1')
        dungeon.markers = [spot(10, 2)]
        if (!isHeld) return
        dungeon.floors.forEach((floor) => (floor.keyItems = []))
        scenario.keyItems.forEach((item) => (item.state = 'Held'))
      },
      {
        rows: ['-------------', '|<>...@|.<..|', '|......+....|', '-------------'],
        scenario: scenarioWithMonsters({ c1: ['k1'] }),
      },
    )
  test('REQ-163, 240: 生きて街に戻れない行き先は拒否し、戻れるようになれば選べる', () => {
    expectRejected(locked(false), malor(markerAt(10, 2)), 'UnsafeDestination')
    const after = accepted(locked(true), malor(markerAt(10, 2)), noDice, {}, [...TOLD])
    expect(after.party.position).toEqual(spot(10, 2))
  })
  test('REQ-158: モンスターがいれば、最も近い空きマスに着く', () => {
    const before = camp((parts) => {
      marked(spot(2, 2))(parts)
      parts.floor.monsters = [monster(1600, 2, 2)]
    })
    const after = accepted(before, malor(markerAt(2, 2)), noDice, {}, [...TOLD])
    expect(after.party.position).toEqual(spot(1, 1))
  })
  test('REQ-240: 1マスだけの区画をモンスターがふさいでいれば、拒否する', () => {
    const rows = ['-----------', '|<..@+.+.>|', '|....|.|..|', '-----------'].map((row, y) =>
      y === 2 ? '|....|-|..|' : row,
    )
    const narrow = (isBlocked: boolean) =>
      camp(
        (parts) => {
          marked(spot(6, 1))(parts)
          if (isBlocked) parts.floor.monsters = [monster(1600, 6, 1)]
        },
        { rows },
      )
    expectRejected(narrow(true), malor(markerAt(6, 1)), 'DestinationBlocked')
    expect(accepted(narrow(false), malor(markerAt(6, 1)), noDice, {}, [...TOLD]).party.position).toEqual(
      spot(6, 1),
    )
  })
  test('REQ-56, 240: 落とし穴のマスの目印では、下の階へ落ちる。LITOFEIT 中は落ちず、モンスターがいれば選べない', () => {
    const pit = (edit: (parts: Parts) => void = () => undefined) =>
      camp((parts) => {
        marked(spot(2, 2))(parts)
        const trapType = tables.traps.floorTraps.find(({ effect }) => effect === 'Fall')?.id ?? ''
        parts.floor.traps = [{ x: 2, y: 2, trapType, state: 'Discovered', dropsTo: spot(1, 1, 2) }]
        edit(parts)
      })
    const { trapType } = floorOf(pit()).traps[0] ?? { trapType: '' }
    const fallen = accepted(pit(), malor(markerAt(2, 2)), noDice, {}, [
      ...TOLD,
      { type: 'TrapSprung', trapType },
    ])
    expect(fallen.party.position).toEqual(spot(1, 1, 2))
    const floating = pit(({ save }) => {
      save.party.activeEffects = [{ spell: 'litofeit', duration: 'WholeExpedition', remainingTurns: null }]
    })
    const hovering = accepted(floating, malor(markerAt(2, 2)), noDice, {}, [...TOLD])
    expect(hovering.party.position).toEqual(spot(2, 2))
    const blocked = pit(({ floor }) => (floor.monsters = [monster(1600, 2, 2)]))
    expectRejected(blocked, malor(markerAt(2, 2)), 'DestinationBlocked')
  })
  test('REQ-139: 登録するイベントのマスに着くと登録を待ち、その後もモンスターの番にならない', () => {
    const before = camp((parts) => {
      withWarps()(parts)
      marked(spot(5, 1))(parts)
    })
    const after = accepted(before, malor(markerAt(5, 1)), noDice, {}, [
      ...[...TOLD, { type: 'RepeatableEventOccurred', definitionId: 'warp-registration' } as const],
    ])
    expect(after.phase).toEqual({ kind: 'WarpChoice', warp: 'w1', monstersNext: false })
  })
  test('REQ-166, 173: 着いたマスの罠は作動し、品は拾わない。全滅したら街に戻る', () => {
    const before = camp((parts) => {
      marked(spot(2, 2))(parts)
      parts.first.hp = 1
      const item = { id: 1501, definitionId: 'dagger', quantity: 1, curseKnown: false }
      parts.floor.items = [{ x: 2, y: 2, item }]
      parts.floor.traps = [{ x: 2, y: 2, trapType: 'arrow', state: 'Hidden', dropsTo: null }]
    })
    const { dice } = queuedDice({ TrapTarget: [0], TrapHits: [true], TrapDamage: [1] })
    const remade = { createDungeon: () => ({ ...(structuredClone(before.dungeon) as Dungeon), markers: [] }) }
    const after = accepted(before, malor(markerAt(2, 2)), dice, remade, [
      ...[...TOLD, { type: 'TrapSprung', trapType: 'arrow' } as const],
      { type: 'Hurt', damages: [{ character: 1, amount: 1 }] },
      ...[{ type: 'Died', character: 1 } as const, { type: 'PartyWiped' } as const],
    ])
    expect(after).toMatchObject({ mode: 'Town', turn: before.turn })
    const missed = queuedDice({ TrapTarget: [0], TrapHits: [false] }).dice
    const alive = accepted(before, malor(markerAt(2, 2)), missed, {}, [
      ...[...TOLD, { type: 'TrapSprung', trapType: 'arrow' } as const],
      { type: 'ArrowMissed', character: 1 },
    ])
    expect(floorOf(alive).items).toEqual(floorOf(before).items)
  })

  describe('REQ-102: 転移の兜', () => {
    const helmet = { id: 1700, definitionId: 'diadem-of-malor', quantity: 1, curseKnown: false }
    const wearing = (equipped: boolean, ...markers: Position[]) =>
      camp((parts) => {
        marked(...markers)(parts)
        Object.assign(parts.first, {
          class: 'Fighter',
          knownSpells: [],
          inventory: [{ item: helmet, equipped }],
        })
      })
    const use = (destination?: WarpTarget): Command => ({
      ...{ type: 'UseItem', character: 1, item: 1700 },
      ...(destination && { destination }),
    })
    test('行き先を選んで使え、兜に変わる。MP は減らない', () => {
      const before = wearing(true, spot(2, 2))
      const { dice } = queuedDice({ ItemBreaks: [true] })
      const after = accepted(before, use(markerAt(2, 2)), dice, {}, [
        { type: 'ItemUsed', character: 1, definitionId: 'diadem-of-malor' },
        { type: 'ItemBroke', character: 1, definitionId: 'diadem-of-malor', becomes: 'helm' },
        { type: 'Relocated', to: 'ChosenWarp' },
      ])
      expect(after).toMatchObject({ mode: 'Exploration', party: { position: spot(2, 2) }, turn: before.turn })
      expect(find(after, 1)).toEqual({
        ...find(before, 1),
        inventory: [{ item: { ...helmet, definitionId: 'helm' }, equipped: true }],
      })
    })
    test('REQ-240: 行き先がふさがれていれば拒否し、兜は変わらない', () => {
      const before = wearing(true, spot(2, 2))
      const dungeon = structuredClone(before.dungeon) as Dungeon
      const trapType = tables.traps.floorTraps.find(({ effect }) => effect === 'Fall')?.id ?? ''
      dungeon.floors[0]?.traps.push({ x: 2, y: 2, trapType, state: 'Discovered', dropsTo: spot(1, 1, 2) })
      dungeon.floors[0]?.monsters.push(monster(1600, 2, 2))
      expectRejected({ ...before, dungeon }, use(markerAt(2, 2)), 'DestinationBlocked')
    })
    test('行き先がないか、装備していなければ拒否し、兜は変わらない', () => {
      expectRejected(wearing(true), use(), 'NoDestination')
      expectRejected(wearing(false, spot(2, 2)), use(markerAt(2, 2)), 'NotEquipped')
    })
  })
  test('仲間がいても、全員で移る', () => {
    const before = camp((parts) => {
      marked(spot(2, 2))(parts)
      addMember(parts.save, { hp: 0, status: 'Dead' })
    })
    const after = accepted(before, malor(markerAt(2, 2)), noDice, { createDungeon: noDungeon }, [...TOLD])
    expect(after.party.members).toEqual(before.party.members)
  })
})
