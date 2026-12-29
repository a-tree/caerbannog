import { describe, expect, test } from 'vitest'
import { STEPS, type Direction } from '../../src/domain/cells.ts'
import type { Game } from '../../src/domain/game.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { advance, execute } from '../../src/domain/turn.ts'
import type { MonsterParty } from '../../src/generated/save-data.ts'
import {
  data,
  freeze,
  gameIn,
  noDice,
  noDungeon,
  queuedDice,
  rules,
  tables,
  withPhase,
  withParticipants,
} from './games.ts'
import { floorOf, monster, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// モンスターの行動（REQ-74〜80, 164, 172）。遠隔攻撃は Issue #9、接触と戦闘は combat.test.ts

const FOE = 1600
const { distance, percent, sopicPercent, masopicResistedPercent } = rules.sight
const NOTICES = percent / 100
const LIMIT = rules.monster.lostSightTurns
const PARTY_WAKES = rules.wakePercent.idleParty / 100
const ONE_WAKES = rules.wakePercent.individual / 100

/** `Wander` の答え。その方向を選ぶ */
const go = (direction: Direction) => Object.keys(STEPS).indexOf(direction)

type Member = MonsterParty['groups'][number]['members'][number]
type Status = Member['status']
const group = (monsterId: string, ...statuses: Status[]): MonsterParty['groups'][number] => ({
  ...{ monsterId, identified: false },
  members: statuses.map((status) => ({ hp: 3, status, silenced: false })),
})
/** 麻痺が解けない */
const STIFF = { ParalysisEnds: [false] }
/** 徘徊しているモンスターパーティ */
const foe = (x: number, y: number, change: Partial<MonsterParty> = {}, id = FOE): MonsterParty => ({
  ...monster(id, x, y),
  mode: 'IdleWandering',
  groups: [group('m1', 'Ok')],
  ...change,
})
const hunter = (x: number, y: number, change: Partial<MonsterParty> = {}, id = FOE): MonsterParty =>
  foe(x, y, { mode: 'Hostile', ...change }, id)

/** モンスターの行動を待つゲーム */
function waiting(
  rows: readonly string[],
  monsters: readonly MonsterParty[],
  edit: (parts: Parts) => void = () => undefined,
  lighting?: readonly string[],
): Game {
  const { game } = walkIn(
    rows,
    (parts) => {
      parts.floor.monsters = [...monsters]
      edit(parts)
    },
    { scenario: scenarioWithMonsters(), ...(lighting && { lighting }) },
  )
  return withPhase(game, { kind: 'MonsterPhase' })
}
/** モンスターの行動を1回進める。抽選は、answers にあるものだけが、ちょうどその回数だけ起きる */
function act(game: Game, answers: Parameters<typeof queuedDice>[0] = {}) {
  const { dice, asked, unused } = queuedDice(answers)
  const result = advance(freeze(game), { dice, rules, tables, createDungeon: noDungeon })
  expect(findViolations(result.game, data)).toEqual([])
  expect(unused()).toBe(0)
  return { ...result, asked, foes: floorOf(result.game).monsters }
}
const again = (game: Game, answers?: Parameters<typeof queuedDice>[0]) =>
  act(withPhase(game, { kind: 'MonsterPhase' }), answers)
const partyAt = (game: Game, x: number, y: number): Game => ({
  ...game,
  party: { ...game.party, position: { depth: 1, x, y } },
})
/** 1組目のモンスターと target の間の歩数。壁は考えない */
function gapTo(game: Game, target: { x: number; y: number }): number {
  const [party] = floorOf(game).monsters
  if (!party) throw new Error('モンスターがいない')
  return Math.max(Math.abs(party.x - target.x), Math.abs(party.y - target.y))
}
const withSpells =
  (...spells: string[]) =>
  ({ save }: Parts) => {
    save.party.activeEffects = spells.map((spell) => ({
      ...{ spell, duration: 'WholeExpedition' as const, remainingTurns: null },
    }))
  }

/** 右の部屋からは、壁とドアに遮られて、パーティが見えない */
const SPLIT = ['-----------', '|<>@.|....|', '|....|....|', '|....+....|', '-----------']
/** 部屋の端から端まで、9マス */
const HALL = ['------------', '|<>........|', '|@.........|', '|..........|', '------------']

describe('REQ-74: 徘徊', () => {
  test.each(Object.entries(STEPS))('%s: 無作為に選んだ方向へ、1マス動く', (direction, { dx, dy }) => {
    const { foes, asked, events } = act(waiting(SPLIT, [foe(8, 2)]), { Wander: [go(direction as Direction)] })
    expect(foes).toEqual([foe(8 + dx, 2 + dy)])
    expect(asked).toEqual([['Wander', 8]])
    expect(events).toEqual([])
  })

  test('壁の方向を選んだら、その場にとどまる', () => {
    expect(act(waiting(SPLIT, [foe(9, 1)]), { Wander: [go('Right')] }).foes).toEqual([foe(9, 1)])
  })
  test('ほかのモンスターパーティのいるマスには入らない。前の者が動いて空いたマスには入れる', () => {
    const [first, second] = [foe(7, 1), foe(8, 1, {}, FOE + 1)]
    expect(act(waiting(SPLIT, [first, second]), { Wander: [go('Right'), go('Up')] }).foes).toEqual([
      first,
      second,
    ])
    expect(act(waiting(SPLIT, [first, second]), { Wander: [go('Down'), go('Left')] }).foes).toEqual([
      { ...first, y: 2 },
      { ...second, x: 7 },
    ])
  })
  test('INV-17: パーティのマスには入らず、隣にいても戦闘にならない', () => {
    const { game, foes } = act(waiting(SPLIT, [foe(4, 1)]), {
      Wander: [go('Left')],
      MonsterNotices: [false],
    })
    expect(foes).toEqual([foe(4, 1)])
    expect(game).toMatchObject({ mode: 'Exploration', phase: { kind: 'Input' } })
  })
  test('友好的な相手も徘徊する', () => {
    const friend = foe(8, 2, { friendly: true })
    expect(act(waiting(SPLIT, [friend]), { Wander: [go('Left')] }).foes).toEqual([{ ...friend, x: 7 }])
  })
  test('床の罠の上を通っても、何も起きない', () => {
    const game = waiting(SPLIT, [foe(8, 2)], ({ floor }) => {
      floor.traps = [{ x: 7, y: 2, trapType: 'arrow', state: 'Hidden', dropsTo: null }]
    })
    const { game: after, events } = act(game, { Wander: [go('Left')] })
    expect(floorOf(after).monsters).toEqual([foe(7, 2)])
    expect(floorOf(after).traps).toEqual(floorOf(game).traps)
    expect(events).toEqual([])
  })
  test('今いる階だけが動く（REQ-125）', () => {
    const game = waiting(SPLIT, [], ({ dungeon, scenario }) => {
      dungeon.floors[1]?.monsters.push(foe(1, 1))
      scenario.letterMap.push({
        ...{ depth: 2, letter: 'a', strongWanderer: false },
        formation: [{ monsterId: 'm1', min: 1, max: 1 }],
      })
    })
    expect(floorOf(act(game).game, 2)).toEqual(floorOf(game, 2))
  })
  test('動けない者だけのモンスターパーティは、動かない', () => {
    const stiff = foe(8, 2, { groups: [group('m1', 'Paralyzed')] })
    expect(act(waiting(SPLIT, [stiff]), STIFF).foes).toEqual([stiff])
  })
  test('REQ-87: 逃げられた直後の者は、1回だけ動けない', () => {
    const dazed = hunter(1, 3, { dazed: true })
    const once = act(waiting(SPLIT, [dazed]))
    expect(once.foes).toEqual([{ ...dazed, dazed: false }])
    expect(again(once.game).foes[0]).toMatchObject({ y: 2 })
  })
})

describe('REQ-164: 徘徊でも、区画の最後の空きマスには入らない', () => {
  // 右の部屋は2マスだけ
  const MAP = ['---------', '|<>@.+..|', '---------']
  test('空きマスが1つなら入らず、2つなら入る', () => {
    const sleeper = monster(FOE + 1, 7, 1)
    const wanderer = foe(5, 1)
    const full = act(waiting(MAP, [wanderer, sleeper]), {
      Wander: [go('Right')],
      MonsterNotices: [false],
      MonsterWakes: [false],
    })
    expect(full.foes).toEqual([wanderer, sleeper])
    const roomy = act(waiting(MAP, [wanderer]), { Wander: [go('Right')] })
    expect(roomy.foes).toEqual([{ ...wanderer, x: 6 }])
  })
  test('同じ区画の中なら、空きマスの数は変わらないので動ける', () => {
    const { foes } = act(waiting(MAP, [foe(6, 1)]), { Wander: [go('Right')] })
    expect(foes).toEqual([foe(7, 1)])
  })
  test('追跡でも入らない', () => {
    // 左のドアに遮られて、パーティは見えない
    const rows = ['-----------', '|<>@+..+..|', '-----------']
    const chaser = hunter(7, 1, { lastSeen: { x: 8, y: 1 } })
    expect(act(waiting(rows, [chaser])).foes[0]).toMatchObject({ x: 8 })
    // 着けないので、忘れて徘徊する
    const blocked = act(waiting(rows, [chaser, monster(FOE + 1, 9, 1)]), {
      ...{ Wander: [go('Right')], MonsterWakes: [false] },
    })
    expect(blocked.foes[0]).toEqual(hunter(7, 1, { lostSightTurns: 1 }))
  })
})

describe('モンスターとドア', () => {
  const at = { x: 5, y: 2 }
  const step = (
    change: { hidden?: boolean; locked?: boolean; conditionId?: string },
    mode: 'Idle' | 'Hostile',
  ) => {
    const party = mode === 'Idle' ? foe(at.x, at.y) : hunter(at.x, at.y, { lastSeen: { x: 7, y: 2 } })
    const { game } = walkIn(
      // 右の部屋とは、ドアだけでつながる
      ['---------', '|<>@|.|.|', '|...|.+.|', '|...|.|.|', '---------'],
      ({ floor }) => {
        floor.monsters = [party]
        floor.doors = [{ x: 6, y: 2, hidden: false, locked: false, conditionId: null, ...change }]
      },
      { scenario: scenarioWithMonsters({ c1: [] }) },
    )
    const { dice } = queuedDice({ Wander: [go('Right')] })
    const waitingGame = withPhase(game, { kind: 'MonsterPhase' })
    // 形状の正しさ（どの部屋にも行けるか）は、ここでは問わない
    const [after] = floorOf(
      advance(freeze(waitingGame), { dice, rules, tables, createDungeon: noDungeon }).game,
    ).monsters
    return { x: after?.x, y: after?.y }
  }
  test.each(['Idle', 'Hostile'] as const)('%s: 見つかっている普通のドアは通る', (mode) => {
    expect(step({}, mode)).toEqual({ x: 6, y: 2 })
  })
  test.each([
    ['隠しドア', { hidden: true }],
    ['施錠されたドア', { locked: true }],
    ['通行条件の付いたドア', { conditionId: 'c1' }],
  ])('%s は通らない', (_name, change) => {
    expect(step(change, 'Idle')).toEqual(at)
    expect(step(change, 'Hostile')).toEqual(at)
  })
})

describe('REQ-75: 視認', () => {
  const STAY = go('Down')
  test('見通せる相手には、規則の確率で気づき、Hostile になって、見た場所を覚える', () => {
    const game = waiting(HALL, [foe(8, 3)])
    const noticed = act(game, { Wander: [STAY], MonsterNotices: [true] })
    expect(noticed.asked).toEqual([
      ['Wander', 8],
      ['MonsterNotices', NOTICES],
    ])
    expect(noticed.foes).toEqual([hunter(8, 3, { lastSeen: { x: 1, y: 2 } })])
    expect(noticed.game.mode).toBe('Exploration')
    expect(noticed.events).toEqual([{ type: 'Noticed' }])
    expect(act(game, { Wander: [STAY], MonsterNotices: [false] }).foes).toEqual([foe(8, 3)])
  })
  test('見えないモンスターに気づかれても、知らせない', () => {
    const ghost = foe(8, 3, { groups: [group('shade', 'Ok')] })
    const { foes, events } = act(waiting(HALL, [ghost]), { Wander: [STAY], MonsterNotices: [true] })
    expect(foes[0]?.mode).toBe('Hostile')
    expect(events).toEqual([])
  })
  test('すでに追っている相手のことは、知らせない', () => {
    expect(act(waiting(HALL, [hunter(8, 2)])).events).toEqual([])
  })
  test('ドアに立つと、部屋の壁沿いのパーティを見落とす', () => {
    const rows = ['-----------', '|<>.|@....|', '|...|.....|', '|...|.....|', '|...+.....|', '-----------']
    const game = waiting(rows, [foe(4, 4)])
    // 視認の抽選も起きない
    act(partyAt(game, 5, 1), { Wander: [STAY] })
    act(partyAt(game, 8, 4), { Wander: [STAY], MonsterNotices: [false] })
  })
  test('動いた後のマスから見る', () => {
    // ドアのマスに出ると、部屋の中が見える
    const rows = ['---------', '|<>@.+..|', '---------']
    const { foes } = act(waiting(rows, [foe(6, 1)]), { Wander: [go('Left')], MonsterNotices: [true] })
    expect(foes[0]).toMatchObject({ x: 5, mode: 'Hostile' })
  })
  test('距離は、規則のマス数まで', () => {
    const rows = ['----------------', '|<>............|', '|@.............|', '----------------']
    const party = (x: number) => waiting(rows, [foe(x, 2)])
    expect(distance).toBe(10)
    expect(act(party(11), { Wander: [STAY], MonsterNotices: [true] }).foes[0]?.mode).toBe('Hostile')
    // 抽選も起きない
    expect(act(party(12), { Wander: [STAY] }).foes[0]?.mode).toBe('IdleWandering')
  })
  test('壁とドアの向こうは見えない', () => {
    act(waiting(SPLIT, [foe(6, 1)]), { Wander: [go('Up')] })
    const rows = ['---------', '|<>@.+..|', '---------']
    act(waiting(rows, [foe(7, 1)]), { Wander: [go('Up')] })
  })
  test.each(['D', 'Z'])('明るさ %s でも気づく', (light) => {
    const lighting = HALL.map((row) => light.repeat(row.length))
    const { foes } = act(waiting(HALL, [foe(8, 3)], undefined, lighting), {
      Wander: [STAY],
      MonsterNotices: [true],
    })
    expect(foes[0]?.mode).toBe('Hostile')
  })
  test('REQ-208: 麻痺した者は、動けず、気づかない', () => {
    const stiff = foe(8, 3, { groups: [group('m1', 'Paralyzed')] })
    expect(act(waiting(HALL, [stiff]), STIFF).foes).toEqual([stiff])
  })
  test('INV-28: 友好的な相手は、見えていても Hostile にならない', () => {
    const friend = foe(8, 3, { friendly: true })
    expect(act(waiting(HALL, [friend]), { Wander: [STAY] }).foes).toEqual([friend])
  })
})

describe('REQ-79, REQ-80: 気づかれにくくする呪文', () => {
  const chanceOf = (
    spells: string[],
    change: Partial<MonsterParty> = {},
    boss = false,
  ): number | undefined => {
    const target = foe(8, 3, { ...change, ...(boss && { boss: true, letter: 'R' }) })
    const { game } = walkIn(
      HALL,
      (parts) => {
        parts.floor.monsters = [target]
        withSpells(...spells)(parts)
      },
      { scenario: scenarioWithMonsters() },
    )
    const { dice, asked } = queuedDice({ Wander: [go('Down')], MonsterNotices: [false] })
    advance(freeze(withPhase(game, { kind: 'MonsterPhase' })), {
      dice,
      rules,
      tables,
      createDungeon: noDungeon,
    })
    return asked.find(([kind]) => kind === 'MonsterNotices')?.[1]
  }
  const resisted = masopicResistedPercent / 100
  const kindOf = (kind: string) => tables.monsters.monsters.find((row) => row.kind === kind)?.id ?? ''

  test('SOPIC は、確率を下げる', () => {
    expect(sopicPercent).toBeLessThan(percent)
    expect(chanceOf([])).toBe(NOTICES)
    expect(chanceOf(['sopic'])).toBe(sopicPercent / 100)
  })
  test('MASOPIC なら、気づかれない', () => {
    expect(chanceOf(['masopic'])).toBeUndefined()
    expect(chanceOf(['sopic', 'masopic'])).toBeUndefined()
  })
  test('MASOPIC は、ボス、透明な者、悪魔、ドラゴンには効きにくい', () => {
    expect(masopicResistedPercent).toBeGreaterThan(0)
    expect(masopicResistedPercent).toBeLessThan(percent)
    expect(chanceOf(['masopic'], {}, true)).toBe(resisted)
    for (const id of ['shade', kindOf('Demon'), kindOf('Dragon')]) {
      expect(chanceOf(['masopic'], { groups: [group(id, 'Ok')] })).toBe(resisted)
      expect(chanceOf([], { groups: [group(id, 'Ok')] })).toBe(NOTICES)
    }
    expect(chanceOf(['sopic', 'masopic'], {}, true)).toBe(
      Math.min(sopicPercent, masopicResistedPercent) / 100,
    )
  })
  test('起きている者に、効きにくい者が1体でもいれば、全体に効きにくい', () => {
    expect(chanceOf(['masopic'], { groups: [group('m1', 'Ok'), group('shade', 'Ok')] })).toBe(resisted)
  })
  test('効きにくい者が眠っていれば、数えない', () => {
    const { foes } = act(
      waiting(
        HALL,
        [foe(8, 3, { groups: [group('m1', 'Ok'), group('shade', 'Asleep')] })],
        withSpells('masopic'),
      ),
      { MonsterWakes: [false], Wander: [go('Down')] },
    )
    expect(foes[0]?.mode).toBe('IdleWandering')
  })
  test('すでに Hostile の相手からは、隠れられない', () => {
    const { foes } = act(waiting(HALL, [hunter(8, 2, { lostSightTurns: 3 })], withSpells('sopic', 'masopic')))
    expect(foes[0]).toMatchObject({ x: 7, mode: 'Hostile', lostSightTurns: 0 })
  })
})

describe('REQ-77: 追跡', () => {
  test('抽選せずに、1ターンに1マス近づき、見た場所を覚え直す', () => {
    const { foes, asked } = act(
      waiting(HALL, [hunter(8, 2, { lostSightTurns: 4, lastSeen: { x: 9, y: 1 } })]),
    )
    expect(foes).toEqual([hunter(7, 2, { lastSeen: { x: 1, y: 2 } })])
    expect(asked).toEqual([])
  })
  test('まっすぐな道があれば、斜めにそれない', () => {
    let game = waiting(HALL, [hunter(8, 2)])
    const path: number[][] = []
    for (let i = 0; i < 6; i++) {
      const result = again(game)
      game = result.game
      path.push(result.foes.flatMap(({ x, y }) => [x, y]))
    }
    expect(path).toEqual([7, 6, 5, 4, 3, 2].map((x) => [x, 2]))
  })
  test('隣にいても、全員が麻痺していれば、戦闘に入れない', () => {
    const near = hunter(2, 2, { lastSeen: { x: 1, y: 2 }, groups: [group('m1', 'Paralyzed')] })
    const { game, foes } = act(waiting(HALL, [near]), STIFF)
    expect(foes).toEqual([near])
    expect(game.mode).toBe('Exploration')
  })
  test('壁を回り込む', () => {
    const rows = ['---------', '|<>.@...|', '|.-----.|', '|.......|', '---------']
    const target = { x: 4, y: 1 }
    let game = waiting(rows, [hunter(4, 3, { lastSeen: target })])
    const seen: string[] = []
    for (let i = 0; i < 8 && gapTo(game, target) > 1; i++) {
      const result = again(game)
      game = result.game
      seen.push(result.foes.map(({ x, y }) => `${x},${y}`).join())
    }
    expect(new Set(seen).size).toBeGreaterThan(3)
    expect(gapTo(game, target)).toBe(1)
  })
  test('眠った者に道をふさがれたら、手前で待つ', () => {
    const rows = ['-----------', '|<>@......|', '-----------']
    const chaser = hunter(7, 1)
    const { foes } = act(waiting(rows, [chaser, monster(FOE + 1, 6, 1)]), { MonsterWakes: [false] })
    expect(foes[0]).toMatchObject({ x: 7, y: 1, mode: 'Hostile' })
  })
  test('部屋の中で斜め前をふさがれたら、回り込んで隣まで来る', () => {
    const rows = ['--------', '|<>....|', '|.@....|', '|......|', '|......|', '|......|', '--------']
    let game = waiting(
      rows,
      [hunter(5, 5), foe(4, 4, { groups: [group('m1', 'Paralyzed')] }, FOE + 1)],
      withSpells('masopic'),
    )
    for (let i = 0; i < 5 && gapTo(game, { x: 2, y: 2 }) > 1; i++) game = again(game, STIFF).game
    expect(gapTo(game, { x: 2, y: 2 })).toBe(1)
  })
  test.each(['Left', 'Right', 'Up', 'Down'] as const)('%s へ向かう追跡も、まっすぐ進む', (direction) => {
    const rows = ['---------', '|<>@....|', '|.......|', '|.......|', '|.......|', '|.......|', '---------']
    const { dx, dy } = STEPS[direction]
    const game = partyAt(waiting(rows, [hunter(4 - dx * 2, 3 - dy * 2)]), 4 + dx * 2, 3 + dy * 2)
    expect(act(game).foes[0]).toMatchObject({ x: 4 - dx, y: 3 - dy })
  })
  test('最短の道が複数あれば、まっすぐな線に近い方を選ぶ', () => {
    // (7, 2) も (7, 3) も、あと6歩で着く
    expect(act(waiting(HALL, [hunter(8, 3)])).foes[0]).toMatchObject({ x: 7, y: 2 })
  })
  test('施錠されたドアの近道ではなく、通れる遠回りを選ぶ', () => {
    const rows = ['---------', '|<>@|...|', '|...+...|', '|...|...|', '|...+...|', '---------']
    const game = waiting(rows, [hunter(6, 2, { lastSeen: { x: 3, y: 2 } })], ({ floor }) => {
      floor.doors.forEach((door) => (door.locked = door.y === 2))
    })
    expect(act(game).foes[0]?.y).toBe(3)
  })
  test('角を斜めにすり抜けない', () => {
    const rows = ['--------', '|<>@---|', '|..-...|', '|......|', '--------']
    const { foes } = act(waiting(rows, [hunter(4, 2, { lastSeen: { x: 3, y: 1 } })]))
    expect(foes[0]).toMatchObject({ x: 4, y: 3 })
  })
})

describe('REQ-268: 移動速度', () => {
  const SLOW = [group('bubbly-slime', 'Ok')]
  const FAST = [group('coyote', 'Ok')]
  /** 戦闘に入ったとき、正体を見抜けない */
  const UNSEEN = { Identifies: [false] }
  const LONG = ['------------------', '|<>..............|', '|@...............|', '------------------']
  const start = (monsters: readonly MonsterParty[], turn: number, rows: readonly string[] = HALL): Game => ({
    ...waiting(rows, monsters),
    turn,
  })
  /** turn を1つずつ進めながら count 回行動させ、毎回の1組目の x を並べる。パーティは動かない */
  function trail(first: Game, count: number): number[] {
    let game = first
    return Array.from({ length: count }, () => {
      const { game: after, foes } = again(game)
      game = { ...after, turn: after.turn + 1 }
      return foes[0]?.x ?? NaN
    })
  }

  test('遅い者は2ターンに1マス、速い者は2ターンに3マス近づく', () => {
    expect(trail(start([hunter(9, 2, { groups: SLOW })], 0, LONG), 6)).toEqual([9, 8, 8, 7, 7, 6])
    expect(trail(start([hunter(10, 2, { groups: FAST })], 0, LONG), 4)).toEqual([9, 7, 6, 4])
  })
  test('動くターンは、組ごとにずれる', () => {
    const slow = (id: number) => hunter(9, 2, { groups: SLOW }, id)
    expect(trail(start([slow(FOE)], 0), 2)).toEqual([9, 8])
    expect(trail(start([slow(FOE + 1)], 0), 2)).toEqual([8, 8])
  })
  test('混成の組は、最も遅い者に合わせる。眠りや麻痺の者も数える', () => {
    const mixed = [group('coyote', 'Ok'), group('m1', 'Ok')]
    expect(trail(start([hunter(9, 2, { groups: mixed })], 0), 2)).toEqual([8, 7])
    const carried = [group('m1', 'Ok'), group('bubbly-slime', 'Paralyzed')]
    const { foes } = act(start([hunter(9, 2, { groups: carried })], 0), STIFF)
    expect(foes[0]?.x).toBe(9)
  })
  test('徘徊も同じ速さ。速い者は、1マスごとに方向を選ぶ', () => {
    const slow = foe(8, 2, { groups: SLOW })
    expect(act(start([slow], 0, SPLIT)).foes).toEqual([slow])
    expect(act(start([slow], 1, SPLIT), { Wander: [go('Left')] }).foes[0]).toMatchObject({ x: 7, y: 2 })
    const fast = foe(8, 2, { groups: FAST })
    const twice = act(start([fast], 1, SPLIT), { Wander: [go('Left'), go('Up')] })
    expect(twice.foes[0]).toMatchObject({ x: 7, y: 1 })
    // 元のマスにも戻れる
    const back = act(start([fast], 1, SPLIT), { Wander: [go('Left'), go('Right')] })
    expect(back.foes).toEqual([fast])
  })
  test('動かないターンにも、パーティに気づく', () => {
    const { foes } = act(start([foe(8, 2, { groups: SLOW })], 0), { MonsterNotices: [true] })
    expect(foes[0]).toMatchObject({ x: 8, mode: 'Hostile' })
  })
  test('遅い者も、隣にいれば、どのターンにも戦闘に入る', () => {
    for (const turn of [0, 1]) {
      expect(act(start([hunter(2, 2, { groups: SLOW })], turn), UNSEEN).game.mode).toBe('Combat')
    }
  })
  test('速い者は、隣まで来た後の1歩で、戦闘に入る。隣まで来るだけのターンもある', () => {
    const at = (x: number, turn: number, answers = {}) =>
      act(start([hunter(x, 2, { groups: FAST })], turn), answers)
    expect(at(3, 0)).toMatchObject({ game: { mode: 'Exploration' }, foes: [{ x: 2 }] })
    expect(at(3, 1, UNSEEN)).toMatchObject({ game: { mode: 'Combat' }, foes: [{ x: 2 }] })
    expect(at(4, 1)).toMatchObject({ game: { mode: 'Exploration' }, foes: [{ x: 2 }] })
  })
  test('REQ-164: 速い者の2歩目も、区画の最後の空きマスには入らない', () => {
    const rows = ['-----------', '|<>@+..+..|', '-----------']
    const chaser = hunter(6, 1, { groups: FAST, lastSeen: { x: 9, y: 1 } })
    const { foes } = act(start([chaser, monster(FOE + 1, 9, 1)], 1, rows), { MonsterWakes: [false] })
    expect(foes[0]?.x).toBe(7)
  })
  test('REQ-78: 最後に見た場所へ向かう途中なら、動かないターンは数えない', () => {
    const lastSeen = { x: 9, y: 3 }
    const slow = hunter(6, 3, { groups: SLOW, lastSeen, lostSightTurns: 1 })
    expect(act(start([slow], 0, SPLIT)).foes).toEqual([slow])
    const lost = hunter(6, 3, { groups: SLOW, lostSightTurns: 1 })
    expect(act(start([lost], 0, SPLIT)).foes[0]).toMatchObject({ lostSightTurns: 2 })
  })
  test('REQ-78: 速い者が、1歩目で最後に見た場所に着いて2歩目に徘徊するターンは、数えない', () => {
    const chaser = hunter(7, 2, { groups: FAST, lastSeen: { x: 8, y: 2 }, lostSightTurns: 4 })
    const { foes } = act(start([chaser], 1, SPLIT), { Wander: [go('Up')] })
    expect(foes).toEqual([hunter(8, 1, { groups: FAST, lostSightTurns: 4 })])
  })
  describe('戦闘中', () => {
    /** 隣の FOE と戦っている間に、ほかの組が行動する */
    const fight = (other: MonsterParty, turn: number) => {
      const { combat } = gameIn('Combat')
      if (!combat) throw new Error('見本に戦闘がない')
      const game = start([hunter(2, 3), other], turn)
      return act(withParticipants({ ...game, mode: 'Combat', combat: { ...combat, round: 3 } }, [FOE]))
    }
    const joiner = (x: number, groups: MonsterParty['groups']) => hunter(x, 2, { groups }, FOE + 1)
    test('速い者は、1ラウンドに1マスか2マス近づく', () => {
      expect(fight(joiner(8, FAST), 0).foes[1]?.x).toBe(6)
      expect(fight(joiner(8, FAST), 1).foes[1]?.x).toBe(7)
    })
    test('遅い者は、動かないラウンドがある', () => {
      expect(fight(joiner(8, SLOW), 0).foes[1]?.x).toBe(7)
      expect(fight(joiner(8, SLOW), 1).foes[1]?.x).toBe(8)
    })
    test('REQ-85: 2マス動くラウンドに1マス目で隣に来ても、今の戦闘を続け、増援として待つ', () => {
      const { game, foes } = fight(joiner(3, FAST), 0)
      expect(foes[1]?.x).toBe(2)
      expect(game).toMatchObject({
        ...{ mode: 'Combat', phase: { kind: 'JoinPhase' } },
        combat: { round: 3, participants: [FOE] },
      })
    })
  })
})

describe('REQ-78: 見失った後', () => {
  test('最後に見た場所へ向かう。近づいている間のターンは数えない', () => {
    const lastSeen = { x: 9, y: 3 }
    const { foes } = act(waiting(SPLIT, [hunter(6, 3, { lastSeen, lostSightTurns: 1 })]))
    expect(foes).toEqual([hunter(7, 3, { lastSeen, lostSightTurns: 1 })])
  })
  test('今の居場所ではなく、最後に見た場所へ向かう', () => {
    const rows = ['-----------', '|<>@......|', '|.-------.|', '|.........|', '-----------']
    // 近いのは左回り。最後に見た場所は右
    const { foes } = act(waiting(rows, [hunter(4, 3, { lastSeen: { x: 9, y: 3 } })]))
    expect(foes[0]).toMatchObject({ x: 5, y: 3 })
  })
  test('着いても見つからなければ、残りのターンはその辺りを徘徊する', () => {
    const there = act(waiting(SPLIT, [hunter(7, 2, { lastSeen: { x: 8, y: 2 }, lostSightTurns: 4 })]))
    expect(there.foes).toEqual([hunter(8, 2, { lostSightTurns: 4 })])
    const wandering = again(there.game, { Wander: [go('Up')] })
    expect(wandering.foes).toEqual([hunter(8, 1, { lostSightTurns: 5 })])
  })
  test('動く前に見えていれば、動いて見えなくなっても、その場所へ向かう', () => {
    const rows = ['-----------', '|<@>.+#----', '|....|#----', '|....|####|', '-----------']
    const seen = act(
      partyAt(waiting(rows, [hunter(5, 1, { lastSeen: { x: 1, y: 3 }, lostSightTurns: 5 })]), 7, 3),
    )
    expect(seen.foes).toEqual([hunter(6, 1, { lastSeen: { x: 7, y: 3 } })])
    expect(again(partyAt(seen.game, 9, 3)).foes[0]).toMatchObject({ x: 6, y: 2 })
  })
  test.each([
    ['隣まで来て、そのマスに入れない', 6, { x: 5, y: 1 }],
    ['道がない', 7, { x: 2, y: 1 }],
  ])('%s なら、忘れて徘徊する', (_name, x, lastSeen) => {
    const rows = ['---------', '|<>@.+..|', '---------']
    const { game } = walkIn(
      rows,
      ({ floor }) => {
        floor.monsters = [hunter(x, 1, { lastSeen })]
        floor.doors.forEach((door) => (door.conditionId = 'c1'))
      },
      { scenario: scenarioWithMonsters({ c1: [] }) },
    )
    const { foes } = again(game, { Wander: [go('Up')] })
    expect(foes).toEqual([hunter(x, 1, { lostSightTurns: 1 })])
  })
  test('途中で見つけ直したら、数えたターンは 0 に戻り、また追う', () => {
    // ドアのマスに出ると、部屋の中のパーティが見える
    const rows = ['---------', '|<>@.+..|', '---------']
    const { foes } = act(waiting(rows, [hunter(6, 1, { lastSeen: { x: 5, y: 1 }, lostSightTurns: 7 })]))
    expect(foes).toEqual([hunter(5, 1, { lastSeen: { x: 3, y: 1 } })])
  })
  test('見えていれば、見失うより先に数え直す', () => {
    const { foes } = act(waiting(HALL, [hunter(8, 2, { lostSightTurns: LIMIT - 1 })]))
    expect(foes[0]).toMatchObject({ mode: 'Hostile', lostSightTurns: 0 })
  })
  test('規則のターン数が過ぎたら、徘徊に戻り、見た場所も忘れる', () => {
    // 着いて忘れた後の、徘徊
    const lost = (lostSightTurns: number) =>
      act(waiting(SPLIT, [hunter(8, 2, { lostSightTurns })]), { Wander: [go('Up')] }).foes
    expect(lost(LIMIT - 2)[0]).toMatchObject({ mode: 'Hostile', lostSightTurns: LIMIT - 1 })
    expect(lost(LIMIT - 1)).toEqual([foe(8, 1)])
  })
  test('ふさがれて近づけない間は数え、いつまでも待たない', () => {
    const rows = ['-------------', '|<@.+......>|', '-------------']
    const lastSeen = { x: 6, y: 1 }
    const block = foe(8, 1, { groups: [group('m1', 'Paralyzed')] }, FOE + 1)
    const wait = (lostSightTurns: number) =>
      act(waiting(rows, [hunter(9, 1, { lastSeen, lostSightTurns }), block]), STIFF).foes[0]
    expect(wait(3)).toMatchObject({ x: 9, lostSightTurns: 4 })
    expect(wait(LIMIT - 1)).toEqual(foe(9, 1))
  })
  test('視認の距離より離れても、見失う', () => {
    const rows = ['----------------', '|<>............|', '|@.............|', '----------------']
    const lastSeen = { x: 1, y: 2 }
    expect(act(waiting(rows, [hunter(13, 2, { lastSeen })])).foes[0]).toMatchObject({
      ...{ x: 12, lostSightTurns: 0 },
      lastSeen,
    })
  })
  test('パーティが動けば、見えている間は今の居場所を追う', () => {
    const first = act(waiting(HALL, [hunter(8, 2)]))
    const { foes } = again(partyAt(first.game, 1, 3))
    expect(foes[0]).toMatchObject({ lastSeen: { x: 1, y: 3 } })
  })
  test('REQ-125: 階を移ると、見た場所も忘れる', () => {
    const { game } = walkIn(
      ['-------', '|<@>..|', '-------'],
      ({ floor, save }) => {
        floor.monsters = [hunter(5, 1, { lastSeen: { x: 2, y: 1 }, lostSightTurns: 2 })]
        save.party.position = { depth: 1, x: 3, y: 1 }
      },
      { scenario: scenarioWithMonsters() },
    )
    const { dice } = queuedDice({})
    const context = { dice, rules, tables, createDungeon: noDungeon }
    const moved = execute(freeze(game), { type: 'UseStairs', direction: 'Down' }, context)
    if (moved.type === 'Rejected') throw new Error(moved.reason)
    expect(floorOf(moved.game).monsters).toEqual([foe(5, 1)])
  })
})

describe('REQ-172: モンスターの目覚め', () => {
  test('IdleAsleep は、パーティごとに1回だけ判定し、成功したら全員が目覚める。そのターンは動かず、視認もしない', () => {
    const sleeping = foe(8, 3, {
      mode: 'IdleAsleep',
      groups: [group('m1', 'Asleep', 'Asleep'), group('m1', 'Asleep')],
    })
    const game = waiting(HALL, [sleeping])
    const woken = act(game, { MonsterWakes: [true] })
    expect(woken.asked).toEqual([['MonsterWakes', PARTY_WAKES]])
    expect(woken.foes).toEqual([foe(8, 3, { groups: [group('m1', 'Ok', 'Ok'), group('m1', 'Ok')] })])
    expect(act(game, { MonsterWakes: [false] }).foes).toEqual([sleeping])
    // 次のターンから動く
    expect(again(woken.game, { Wander: [go('Up')], MonsterNotices: [false] }).foes[0]?.y).toBe(2)
  })
  test('眠り以外の状態は、目覚めても変わらない', () => {
    const sleeping = foe(8, 3, { mode: 'IdleAsleep', groups: [group('m1', 'Asleep', 'Paralyzed')] })
    expect(act(waiting(HALL, [sleeping]), { MonsterWakes: [true], ...STIFF }).foes[0]?.groups).toEqual([
      group('m1', 'Ok', 'Paralyzed'),
    ])
  })
  test('REQ-208: 麻痺は、レベル × 7%（50% まで）の確率で解け、次のターンから動く', () => {
    const using = (count: number) => ({
      ...tables,
      monsters: {
        ...tables.monsters,
        monsters: tables.monsters.monsters.map((row) =>
          row.id === 'm1' ? { ...row, hp: { ...row.hp, count } } : row,
        ),
      },
    })
    const stiff = hunter(8, 2, { groups: [group('m1', 'Paralyzed')] })
    const game = waiting(HALL, [stiff])
    for (const [level, chance] of [
      [3, 0.21],
      [8, 0.5],
    ] as const) {
      const { dice, asked } = queuedDice({ ParalysisEnds: [true] })
      const context = { dice, rules, tables: using(level), createDungeon: noDungeon }
      const [freed] = floorOf(advance(freeze(game), context).game).monsters
      expect(asked[0]?.[1]).toBeCloseTo(chance)
      expect(freed).toMatchObject({ x: 8, groups: [group('m1', 'Ok')] })
    }
  })
  test('REQ-126, 208: 全員が麻痺しているモンスターの前では、キャンプに入れる', () => {
    const reasonFor = (status: Status) => {
      const game = withPhase(waiting(HALL, [hunter(8, 2, { groups: [group('m1', status)] })]), {
        kind: 'Input',
      })
      return execute(freeze(game), { type: 'EnterCamp' }, { ...data, dice: noDice, createDungeon: noDungeon })
    }
    expect(reasonFor('Ok')).toEqual({ type: 'Rejected', reason: 'SeenByHostile' })
    expect(reasonFor('Paralyzed').type).toBe('Accepted')
  })
  test('REQ-207: 戦っていないモンスターの沈黙も、確率で解ける', () => {
    const [mute] = [hunter(8, 2)].map((party) => ({
      ...party,
      groups: party.groups.map((g) => ({ ...g, members: g.members.map((m) => ({ ...m, silenced: true })) })),
    }))
    if (!mute) throw new Error('敵がいない')
    const { foes, asked } = act(waiting(HALL, [mute]), { VoiceReturnsToFoe: [true] })
    expect(foes[0]?.groups).toEqual([group('m1', 'Ok')])
    expect(asked).toEqual([['VoiceReturnsToFoe', 0.3]])
  })
  test('起きているモンスターパーティの中の眠った者は、1体ずつ判定する。ほかの者は行動する', () => {
    const mixed = hunter(8, 2, { groups: [group('m1', 'Ok', 'Asleep', 'Asleep')] })
    const { foes, asked } = act(waiting(HALL, [mixed]), { MonsterWakes: [false, true] })
    expect(asked).toEqual([
      ['MonsterWakes', ONE_WAKES],
      ['MonsterWakes', ONE_WAKES],
    ])
    expect(foes[0]).toMatchObject({ x: 7, groups: [group('m1', 'Ok', 'Asleep', 'Ok')] })
  })
  test('全員が眠っている Hostile は、目覚めても Hostile のままで、次のターンから動く', () => {
    const sleeping = hunter(8, 2, { groups: [group('m1', 'Asleep')], lostSightTurns: 2 })
    const { foes, game } = act(waiting(HALL, [sleeping]), { MonsterWakes: [true] })
    expect(foes).toEqual([{ ...sleeping, groups: [group('m1', 'Ok')] }])
    expect(again(game).foes[0]?.x).toBe(7)
  })
  test('目覚めたばかりの者は、MASOPIC の効きにくい者に数えない', () => {
    const mixed = foe(8, 3, { groups: [group('m1', 'Ok'), group('shade', 'Asleep')] })
    const { foes } = act(waiting(HALL, [mixed], withSpells('masopic')), {
      MonsterWakes: [true],
      Wander: [go('Down')],
    })
    expect(foes[0]).toMatchObject({ mode: 'IdleWandering', groups: [{}, group('shade', 'Ok')] })
  })
  test('逃げられた直後の者も目覚める', () => {
    const dazed = hunter(8, 2, { dazed: true, groups: [group('m1', 'Ok', 'Asleep')] })
    expect(act(waiting(HALL, [dazed]), { MonsterWakes: [true] }).foes).toEqual([
      { ...dazed, dazed: false, groups: [group('m1', 'Ok', 'Ok')] },
    ])
  })
  test('戦闘に参加中の者は、動かずに、目覚める判定だけをする', () => {
    const fighter = hunter(8, 2, { groups: [group('m1', 'Ok', 'Asleep')] })
    const { combat } = gameIn('Combat')
    if (!combat) throw new Error('見本に戦闘がない')
    const game = withParticipants({ ...waiting(HALL, [fighter]), mode: 'Combat', combat }, [FOE])
    expect(act(game, { MonsterWakes: [true] }).foes).toEqual([
      { ...fighter, groups: [group('m1', 'Ok', 'Ok')] },
    ])
  })
  test('仲間、モンスターの順に判定する', () => {
    const game = waiting(HALL, [monster(FOE, 8, 3)], ({ first }) => (first.status = 'Asleep'))
    const { asked } = act(game, { Wake: [false], MonsterWakes: [false] })
    expect(asked.map(([kind]) => kind)).toEqual(['Wake', 'MonsterWakes'])
  })
})

describe('REQ-126: 見られている間は、キャンプに入れない', () => {
  const rows = ['----------------', '|<>............|', '|@.............|', '----------------']
  const camp = (party: MonsterParty) => {
    const game = { ...waiting(rows, [party]), phase: { kind: 'Input' as const } }
    const { dice } = queuedDice({})
    return execute(freeze(game), { type: 'EnterCamp' }, { dice, rules, tables, createDungeon: noDungeon })
  }
  test('見られているのは、視認の距離まで', () => {
    expect(camp(hunter(1 + distance, 2))).toEqual({ type: 'Rejected', reason: 'SeenByHostile' })
    expect(camp(hunter(2 + distance, 2)).type).toBe('Accepted')
  })
})
