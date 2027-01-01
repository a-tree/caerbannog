import { describe, expect, test } from 'vitest'
import { createDice } from '../../src/domain/dice.ts'
import type { Game } from '../../src/domain/game.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { reveal } from '../../src/domain/mimic.ts'
import { reservedIds } from '../../src/domain/tables.ts'
import { strengthAt } from '../../src/domain/strength.ts'
import { placeChests, tierAt } from '../../src/domain/treasure.ts'
import { advance, execute, type Command, type GameEvent } from '../../src/domain/turn.ts'
import type { Character, Chest } from '../../src/generated/save-data.ts'
import { drawMap } from '../../src/ui/map.ts'
import { HERO, perform, typesOf, type Answers } from './fights.ts'
import { addMember, gameIn, noDice, noDungeon, queuedDice, rules, tables } from './games.ts'
import { chain, samples } from './generated.ts'
import { accepted, expectRejected, find } from './operate.ts'
import { spread } from './seeds.ts'
import { floorOf, monster, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// 宝箱に化けたモンスター（REQ-274〜276, 89）

const MAP = ['---------', '|<.....>|', '|.......|', '|.......|', '---------']
const AT = { x: 3, y: 2 }
const ROWS = MAP.map((row, y) => (y === AT.y ? `${row.slice(0, AT.x)}@${row.slice(AT.x + 1)}` : row))
const mimic = (change: Partial<Chest> = {}): Chest => ({
  ...{ ...AT, mimic: 'mimic', trap: null, opened: false, gold: 0, items: [], ...change },
})
/** 化けた宝箱のマスに立つゲーム。1人目は THIEF */
const on = (
  change: Partial<Character> = {},
  edit: (parts: Parts) => void = () => undefined,
  chests: Chest[] = [mimic()],
): Game =>
  walkIn(
    ROWS,
    (parts) => {
      Object.assign(parts.first, HERO, { class: 'Thief' }, change)
      parts.floor.chests = chests
      edit(parts)
    },
    { scenario: scenarioWithMonsters() },
  ).game
const command = (type: 'InspectChest' | 'OpenChest' | 'DisarmChest'): Command => ({ type, character: 1 })
const [INSPECT, OPEN, DISARM] = [command('InspectChest'), command('OpenChest'), command('DisarmChest')]
const REVEALED: GameEvent = { type: 'MimicRevealed' }
/** 8d8+30 */
const HP: Answers = { MonsterHp: Array<number>(8).fill(5) }
const found: Answers = { InspectSucceeds: [true], ...HP }
/** 1人だけのパーティを、1体が2回打つ。正体は初めから分かっているが、見破りの判定は行う */
const bite = (...hits: boolean[]): Answers => ({
  ...{ ...HP, Identifies: [false, false], MonsterInitiative: [5], MonsterTarget: [0], MonsterHits: hits },
  ...{ IdentifiedGroup: [] },
})
const partyOf = (game: Game) => {
  const party = floorOf(game).monsters.find((other) => other.mimic)
  if (!party) throw new Error('正体を現していない')
  return party
}

describe('REQ-274: 置き方', () => {
  /** 形状ごとに、違う種で置く */
  const place = (percent: number, count: number) =>
    samples.slice(0, count).flatMap((shape, i) => {
      const using = { ...rules, mimic: { ...rules.mimic, percent } }
      const context = { rules: using, tables, dice: createDice(spread[i] ?? []), nextId: 1 }
      const { floors } = placeChests(
        { ...shape, floors: shape.floors.map((f) => ({ ...f, chests: [] })) },
        chain,
        context,
      )
      return floors.flatMap(({ depth, chests }) =>
        chests.map((chest) => ({ chest, tier: tierAt(strengthAt(chain, depth), tables) })),
      )
    })
  test('必ず化けるなら、深い5段階の宝箱は全て、段階で決まるモンスターになり、浅い5段階には出ない', () => {
    const placed = place(100, 40)
    expect(new Set(placed.map(({ tier }) => tier.mimic))).toEqual(new Set([null, 'mimic', 'greater-mimic']))
    for (const { chest, tier } of placed) {
      expect(chest.mimic ?? null).toBe(tier.mimic)
      if (tier.mimic) expect(chest).toMatchObject({ trap: null, opened: false, gold: 0, items: [] })
    }
  })
  test('T-13: 出るのは、浅い方から6番目からの段階', () => {
    expect(tables.treasures.chests.map((tier) => tier.mimic)).toEqual([
      ...[null, null, null, null, null],
      ...['mimic', 'mimic', 'mimic', 'greater-mimic', 'greater-mimic'],
    ])
  })
  test('決めた確率で化ける', () => {
    const deep = place(rules.mimic.percent, samples.length).filter(({ tier }) => tier.mimic)
    const rate = deep.filter(({ chest }) => chest.mimic).length / deep.length
    expect(deep.length).toBeGreaterThan(1000)
    expect(rate).toBeCloseTo(rules.mimic.percent / 100, 1)
    expect(place(0, 40).filter(({ chest }) => chest.mimic)).toEqual([])
  })
})

describe('REQ-274: 正体が分かるまでは、罠のない宝箱と同じに見える', () => {
  test('地図では $。モンスターの表示も、見えたという知らせもない', () => {
    const game = on({}, undefined, [mimic({ x: 5 })])
    const drawn = drawMap(game, tables).map((row) => row.map(({ text }) => text).join(''))
    expect(drawn[2]?.[5]).toBe('$')
    expect(floorOf(game).monsters).toEqual([])
  })
  test('REQ-192: 見破れなければ、罠のない宝箱と同じ知らせになる', () => {
    const failing: Answers = { InspectSucceeds: [false], InspectSlips: [0] }
    const { game, events } = perform(on(), INSPECT, failing, tables)
    expect(events).toEqual([{ type: 'InspectFailed', character: 1 }])
    expect(floorOf(game).chests).toEqual([mimic()])
    const plain = on({}, undefined, [{ ...AT, trap: null, opened: false, gold: 0, items: [] }])
    expect(perform(plain, INSPECT, { InspectSucceeds: [false] }, tables).events).toEqual(events)
  })
  test('射撃は、宝箱を通り過ぎる', () => {
    const bow = { id: 1700, definitionId: 'long-bow', quantity: 1, curseKnown: false }
    const arrows = { id: 1701, definitionId: 'arrow', quantity: 5, curseKnown: false }
    const game = on(
      {
        class: 'Fighter',
        inventory: [
          { item: bow, equipped: true },
          { item: arrows, equipped: false },
        ],
      },
      undefined,
      [mimic({ x: 5 })],
    )
    const shot: Command = { type: 'Shoot', character: 1, direction: 'Right' }
    const { game: after } = perform(game, shot, {}, tables)
    expect(floorOf(after).chests).toEqual([mimic({ x: 5 })])
  })
})

describe('REQ-275: 見破る', () => {
  test('調べて見破ると、宝箱は消え、隣のマスで追ってくる組になる。turn が 1 進み、戦闘にはならない', () => {
    const before = on()
    const { game, events } = perform(before, INSPECT, found, tables)
    expect(events).toEqual([REVEALED])
    expect(game).toMatchObject({ mode: 'Exploration', turn: before.turn + 1, nextId: before.nextId + 1 })
    expect(floorOf(game).chests).toEqual([])
    expect(partyOf(game)).toEqual({
      ...{ id: before.nextId, x: 2, y: 1, letter: 'm', mode: 'Hostile', mimic: true, lastSeen: AT },
      ...{ friendly: false, boss: false, lostSightTurns: 0, dazed: true },
      groups: [
        { monsterId: 'mimic', identified: true, members: [{ hp: 70, status: 'Ok', silenced: false }] },
      ],
    })
  })
  test('見破られた turn には襲わず、離れなければ、次の turn に襲ってくる', () => {
    const context = { rules, tables, createDungeon: noDungeon }
    const { game } = perform(on(), INSPECT, found, tables)
    const first = advance(game, { ...context, dice: noDice })
    expect(first.game.mode).toBe('Exploration')
    expect(partyOf(first.game).dazed).toBe(false)
    const waited = accepted(first.game, { type: 'Wait' })
    const second = advance(waited, { ...context, dice: queuedDice({ Identifies: [false] }).dice })
    expect(second.game.mode).toBe('Combat')
  })
  test('見破られた turn に、ほかの組が襲ってきても、加わるのは次の turn から', () => {
    const context = { rules, tables, createDungeon: noDungeon, dice: createDice([1, 2, 3, 4]) }
    const start = on({ hp: 90, maxHp: 90 }, ({ floor }) => {
      const other = monster(1800, 4, 2)
      floor.monsters = [
        {
          ...{ ...other, mode: 'Hostile', lastSeen: AT },
          groups: other.groups.map((g) => ({ ...g, members: [{ hp: 9, status: 'Ok', silenced: false }] })),
        },
      ]
    })
    const { game } = perform(start, INSPECT, found, tables)
    const { id } = partyOf(game)
    const met = advance(game, context)
    expect(typesOf(met.events)).not.toContain('Reinforced')
    expect(met.game).toMatchObject({
      mode: 'Combat',
      phase: { kind: 'Input' },
      combat: { participants: [1800] },
    })
    const round: Command = {
      type: 'ResolveRound',
      actions: [{ character: 1, action: { type: 'Defend' } }],
    }
    const resolved = execute(met.game, round, context)
    if (resolved.type === 'Rejected') throw new Error(resolved.reason)
    let next = resolved.game
    while (next.phase.kind !== 'Input') next = advance(next, context).game
    expect(next.combat?.participants).toEqual([1800, id])
  })
  test('すぐに離れれば、歩いて逃げられる', () => {
    const wide = [
      '--------------------',
      `|<@${'.'.repeat(16)}|`,
      `|>${'.'.repeat(17)}|`,
      '--------------------',
    ]
    const start = walkIn(
      wide,
      (parts) => {
        Object.assign(parts.first, HERO, { class: 'Thief' })
        parts.floor.chests = [mimic({ x: 2, y: 1 })]
      },
      { scenario: scenarioWithMonsters() },
    ).game
    const context = { rules, tables, createDungeon: noDungeon, dice: noDice }
    let { game } = advance(perform(start, INSPECT, found, tables).game, context)
    for (let i = 0; i < 12; i++) {
      game = accepted(game, { type: 'Move', direction: 'Right', pickUp: false })
      game = advance(game, context).game
      expect(game.mode, `${i + 1} 歩目`).toBe('Exploration')
    }
    expect((game.party.position?.x ?? 0) - partyOf(game).x).toBeGreaterThan(4)
  })
  const cast: Command = { type: 'CastInField', character: 1, spell: 'calfo', direction: 'Right' }
  const points = { Mage: [0, 0, 0, 0, 0, 0, 0], Priest: [0, 2, 0, 0, 0, 0, 0] }
  const priest: Partial<Character> = {
    ...{ class: 'Priest', silenced: false, knownSpells: ['calfo'], mp: points, maxMp: points },
  }
  const castAt = (chest: Chest, edit?: (parts: Parts) => void) =>
    perform(on(priest, edit, [chest]), cast, HP, tables)
  test('CALFO なら、離れた所から必ず見破り、宝箱のマスで正体を現す', () => {
    const { game, events } = castAt(mimic({ x: 6 }))
    expect(events).toEqual([{ type: 'SpellCast', character: 1, spell: 'calfo' }, REVEALED])
    expect(partyOf(game)).toMatchObject({ x: 6, y: 2, mode: 'Hostile', lastSeen: AT })
  })
  test('INV-15: 宝箱のマスに、ほかのモンスターがいれば、隣に現れる', () => {
    const { game } = castAt(mimic({ x: 6 }), ({ floor }) => {
      floor.monsters = [monster(1800, 6, 2)]
    })
    expect(partyOf(game)).toMatchObject({ x: 5, y: 1 })
  })
  test('INV-13: 前に始めたシナリオで、決まった文字が編成に使われていれば、空いている文字にする', () => {
    const { game } = perform(
      on({}, ({ scenario }) => {
        for (const letter of ['m', 'b']) {
          const [row] = scenario.letterMap
          if (row) scenario.letterMap.push({ ...row, letter })
        }
      }),
      INSPECT,
      found,
      tables,
    )
    expect(partyOf(game).letter).toBe('c')
  })
  test('INV-15: どの形状の、どの宝箱でも、正しい状態になる', () => {
    let count = 0
    for (const shape of samples.slice(0, 15)) {
      const context = { rules, tables, dice: createDice([1, 2, 3, 4]), createDungeon: noDungeon }
      const always = { ...rules, mimic: { ...rules.mimic, percent: 100 } }
      const { floors } = placeChests(shape, chain, { ...context, rules: always, nextId: 5000 })
      for (const { depth, chests } of floors) {
        for (const chest of chests) {
          if (!chest.mimic) continue
          const game: Game = {
            ...gameIn('Exploration', (save) => {
              save.party.position = { depth, x: chest.x, y: chest.y }
            }),
            ...{ nextId: 9000, dungeon: { ...shape, floors } },
          }
          const base = findViolations(game, context)
          const after = reveal(game, chest, chest.mimic, context)
          expect(findViolations(after.game, context)).toEqual(base)
          const { x, y } = partyOf({
            ...after.game,
            dungeon: { ...shape, floors: [floorOf(after.game, depth)] },
          })
          expect(Math.max(Math.abs(x - chest.x), Math.abs(y - chest.y))).toBe(1)
          count++
        }
      }
    }
    expect(count).toBeGreaterThan(20)
  })
})

describe('REQ-276: 不意打ち', () => {
  const AMBUSHED = ['MimicRevealed', 'CombatStarted', 'Ambushed', 'MonsterAttacked']
  test.each([
    ['開ける', OPEN, {}, []],
    ['罠を外す', DISARM, {}, []],
    [
      '調べるのに失敗し、素早さの判定にも失敗する',
      INSPECT,
      { InspectSucceeds: [false], InspectSlips: [19] },
      ['InspectFailed'],
    ],
  ] as [string, Command, Answers, string[]][])(
    '%sと、味方が行動できないまま襲われ、次のラウンドの入力を待つ',
    (_, chosen, answers, told) => {
      const before = on()
      const { game, events } = perform(
        before,
        chosen,
        { ...answers, ...bite(true, true), MonsterDamage: [1, 2, 3, 4], Resist: [true] },
        tables,
      )
      expect(typesOf(events)).toEqual([...told, ...AMBUSHED])
      expect(events).toContainEqual({ type: 'CombatStarted', surprised: false })
      expect(events.at(-1)).toMatchObject({ character: 1, hits: 2, damage: 10 })
      expect(find(game, 1).hp).toBe(40)
      expect(game).toMatchObject({ mode: 'Combat', turn: before.turn + 1, combat: { round: 1 } })
      expect(floorOf(game).chests).toEqual([])
    },
  )
  test('ほかの戦闘と同じく、続けてモンスターが行動し、その後に味方が行動できる', () => {
    const { game } = perform(on(), OPEN, bite(false, false), tables)
    expect(game.phase.kind).toBe('MonsterPhase')
    const next = advance(game, { rules, tables, createDungeon: noDungeon, dice: noDice })
    expect(next.game).toMatchObject({ mode: 'Combat', phase: { kind: 'Input' } })
  })
  test('REQ-130: MASOPIC が効いていても襲われ、効果は消える', () => {
    const hidden = on({}, ({ save }) => {
      save.party.activeEffects = [{ spell: 'masopic', duration: 'WholeExpedition', remainingTurns: null }]
    })
    const { game } = perform(hidden, OPEN, bite(false, false), tables)
    expect(game.mode).toBe('Combat')
    expect(game.party.activeEffects).toEqual([])
  })
  test('REQ-109: 全滅したら、街に戻る', () => {
    const { game, events } = perform(
      on({ hp: 1 }),
      OPEN,
      { ...bite(true, false), Identifies: [false], MonsterDamage: [1, 1] },
      tables,
    )
    expect(game.mode).toBe('Town')
    expect(typesOf(events)).toEqual(expect.arrayContaining(['Ambushed', 'Died', 'PartyWiped']))
  })
  test('REQ-06: 行動できない者は選べない。化けていることも、教えない', () => {
    const game = on({ status: 'Asleep' }, ({ save }) => {
      addMember(save, {})
    })
    for (const chosen of [INSPECT, OPEN, DISARM]) expectRejected(game, chosen, 'NotOk')
  })
})

describe('REQ-89: 報酬', () => {
  // 地下1階なので、2段深い reward-12。お金は 6d5 × 10
  const reward: Answers = {
    ...{ ChestTrapKind: [0], ChestGold: [1, 1, 1, 1, 1, 1], ChestGoldMultiplier: [1] },
    ChestHasItem: [false, false],
  }
  const weak = (game: Game): Game => {
    const copy = structuredClone(game)
    for (const { groups } of floorOf(copy).monsters)
      for (const { members } of groups) for (const member of members) Object.assign(member, { hp: 1 })
    return copy
  }
  test('戦闘で倒すと、段階を2つ深くした、本物の宝箱を残す', () => {
    const met = perform(on(), OPEN, bite(false, false), tables).game
    const { id } = partyOf(met)
    const { game, events } = perform(
      { ...weak(met), phase: { kind: 'Input' } },
      {
        type: 'ResolveRound',
        actions: [{ character: 1, action: { type: 'Fight', target: { monsterParty: id, group: 0 } } }],
      },
      {
        ...{ MemberInitiative: [0], MonsterInitiative: [9], MonsterTarget: [0] },
        ...{ MemberHits: [true], MemberDamage: [1, 1], ...reward },
      },
      tables,
    )
    expect(typesOf(events)).toContain('CombatWon')
    expect(floorOf(game).chests).toMatchObject([{ x: 2, y: 1, gold: 60, opened: false }])
    expect(floorOf(game).chests[0]?.mimic).toBeUndefined()
  })
  test('移動画面で毒で倒しても、同じ', () => {
    const revealed = structuredClone(perform(on(), INSPECT, found, tables).game)
    for (const { members } of partyOf(revealed).groups)
      for (const member of members) Object.assign(member, { hp: 1, poison: 3 })
    const { game } = perform({ ...revealed, phase: { kind: 'Input' } }, { type: 'Wait' }, reward, tables)
    expect(floorOf(game).chests).toMatchObject([{ x: 2, y: 1, gold: 60 }])
  })
})

test('REQ-246: 編成にも召喚にも、ボスの ABRIEL の増援にも使わない', () => {
  const reserved = reservedIds(tables)
  expect([...reserved]).toEqual(expect.arrayContaining(['mimic', 'greater-mimic']))
})
test('REQ-131: 友好的にならない', () => {
  for (const id of ['mimic', 'greater-mimic'])
    expect(tables.monsters.monsters.find((row) => row.id === id)).toMatchObject({ canBeFriendly: false })
})
