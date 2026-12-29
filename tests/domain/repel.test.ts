import { describe, expect, test } from 'vitest'
import { STEPS, type Direction } from '../../src/domain/cells.ts'
import type { Game } from '../../src/domain/game.ts'
import { leaveCombat, startCombat } from '../../src/domain/engagement.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { advance, execute, type Command } from '../../src/domain/turn.ts'
import type { Character, MonsterParty } from '../../src/generated/save-data.ts'
import { fighting, FOE, group, HERO, party, perform, round, seen, typesOf, DEFEND } from './fights.ts'
import { addMember, data, freeze, noDungeon, queuedDice, rules, tables, withPhase } from './games.ts'
import { floorOf, scenarioWithMonsters, walkIn } from './walks.ts'

// 退魔（REQ-149, 241）: 弱いアンデッドだけの組を、移動画面で近づけない

const ROWS = ['------------', '|<>........|', '|@.........|', '|..........|', '------------']
/** `Wander` の答え。その方向を選ぶ */
const go = (direction: Direction) => Object.keys(STEPS).indexOf(direction)
/** 右の部屋からは、壁とドアに遮られて、パーティが見えない。ドアは (5, 3) */
const SPLIT = ['-----------', '|<>@.|....|', '|....|....|', '|....+....|', '-----------']
const PRIEST: Partial<Character> = { ...HERO, class: 'Priest', level: 4 }
/** レベル 3 のアンデッド */
const undead = (change: Partial<MonsterParty> = {}, x = 6, y = 2): MonsterParty => ({
  ...party(x, y, FOE, [group(8, ['Ok'], 'shade')]),
  ...change,
})

function waiting(foes: readonly MonsterParty[], ...members: Partial<Character>[]): Game {
  const { game } = walkIn(
    ROWS,
    ({ save, first, floor, scenario }) => {
      const boss = foes.find((foe) => foe.boss)?.groups[0]
      if (boss) scenario.goal.boss = { monsterId: boss.monsterId, defeated: false }
      const [leader = PRIEST, second] = members
      Object.assign(first, leader)
      if (second) addMember(save, second)
      floor.monsters = [...foes]
    },
    { scenario: scenarioWithMonsters() },
  )
  return withPhase(game, { kind: 'MonsterPhase' })
}
function act(game: Game, answers: Parameters<typeof queuedDice>[0] = {}) {
  const { dice, unused } = queuedDice(answers)
  const result = advance(freeze(withPhase(game, { kind: 'MonsterPhase' })), {
    ...{ dice, rules, tables },
    createDungeon: noDungeon,
  })
  expect(findViolations(result.game, data)).toEqual([])
  expect(unused()).toBe(0)
  const [foe] = floorOf(result.game).monsters
  return { ...result, foe }
}
/** 追っているアンデッドが、1ターンで近づくか */
const approaches = (foe: MonsterParty, ...members: Partial<Character>[]): boolean =>
  act(waiting([foe], ...members)).foe?.x === foe.x - 1

describe('REQ-149: 近づけない相手', () => {
  test.each([
    ['Priest', 3, 4],
    ['Bishop', 6, 7],
    ['Lord', 11, 12],
  ] as const)('%s は、レベル 3 の相手に、レベル %i では効かず、%i から効く', (id, below, enough) => {
    expect(approaches(undead(), { ...PRIEST, class: id, level: below })).toBe(true)
    expect(approaches(undead(), { ...PRIEST, class: id, level: enough })).toBe(false)
  })
  test('ほかのクラスには、できない', () => {
    expect(approaches(undead(), { ...PRIEST, class: 'Mage', level: 50 })).toBe(true)
  })
  test.each(['Asleep', 'Paralyzed', 'Petrified'] as const)('%s の者には、できない', (status) => {
    const priest = { ...PRIEST, level: 50, status }
    const game = waiting([undead()], priest, { ...HERO, class: 'Fighter' })
    expect(act(game, status === 'Asleep' ? { Wake: [false] } : {}).foe?.x).toBe(5)
  })
  test('誰か1人が強ければ効く', () => {
    expect(approaches(undead(), { ...PRIEST, level: 1 }, { ...PRIEST, class: 'Bishop', level: 7 })).toBe(
      false,
    )
  })
  test('組の中で一番高いレベルと比べる', () => {
    const groups = [group(8, ['Ok'], 'grave-mist'), group(8, ['Ok'], 'nightstalker')]
    expect(approaches(undead({ groups }), { ...PRIEST, level: 5 })).toBe(true)
    expect(approaches(undead({ groups }), { ...PRIEST, level: 6 })).toBe(false)
  })
  test('アンデッドでない者が混ざる組と、ボスのいる組には効かない', () => {
    const strong = { ...PRIEST, level: 50 }
    expect(approaches(undead({ groups: [group(8, ['Ok'], 'shade'), group(8)] }), strong)).toBe(true)
    expect(approaches(undead({ boss: true, letter: 'R' }), strong)).toBe(true)
  })
})

describe('REQ-149: 近づけない動き', () => {
  test('見えていれば、その場で待ち、追うのをやめない', () => {
    const { foe } = act(waiting([undead()]))
    expect(foe).toEqual(undead({ lastSeen: { x: 1, y: 2 } }))
  })
  test('REQ-268: 遅い組が動かないターンも、近づけないなら数える', () => {
    const { game } = walkIn(
      SPLIT,
      ({ first, floor }) => {
        Object.assign(first, PRIEST)
        const groups = [group(8, ['Ok'], 'zombie')]
        floor.monsters = [undead({ groups, lastSeen: { x: 4, y: 3 } }, 8, 1)]
      },
      { scenario: scenarioWithMonsters() },
    )
    for (const turn of [0, 1]) expect(act({ ...game, turn }).foe?.lostSightTurns).toBe(1)
  })
  test('見失っても、最後に見た場所へ近づかず、あきらめるまで数える', () => {
    const { game } = walkIn(
      SPLIT,
      ({ first, floor }) => {
        Object.assign(first, PRIEST)
        floor.monsters = [undead({ lastSeen: { x: 4, y: 3 } }, 8, 1)]
      },
      { scenario: scenarioWithMonsters() },
    )
    const { foe } = act(game)
    expect(foe).toMatchObject({ mode: 'Hostile', lostSightTurns: 1 })
    // ドアの手前の (6, 3) まで、2歩のまま
    expect(Math.max((foe?.x ?? 0) - 6, 3 - (foe?.y ?? 0))).toBe(2)
  })
  test('友好的な相手も、近づかない', () => {
    const friend = undead({ mode: 'IdleWandering', friendly: true })
    expect(act(waiting([friend]), { Wander: [go('Left')] }).foe?.x).toBe(6)
  })
  test('REQ-126: 見られていても、キャンプに入れる。怒らせた相手なら入れない', () => {
    const camp = (foe: MonsterParty) =>
      execute(
        freeze(withPhase(waiting([foe]), { kind: 'Input' })),
        { type: 'EnterCamp' },
        {
          ...{ dice: queuedDice({}).dice, rules, tables },
          createDungeon: noDungeon,
        },
      )
    expect(camp(undead())).toMatchObject({ type: 'Accepted', game: { mode: 'Camp' } })
    expect(camp(undead({ provoked: true }))).toEqual({ type: 'Rejected', reason: 'SeenByHostile' })
  })
  test('隣にいても、戦闘を始めない', () => {
    const { game, foe } = act(waiting([undead({}, 2)]))
    expect(game).toMatchObject({ mode: 'Exploration', combat: null })
    expect(foe).toMatchObject({ x: 2, y: 2 })
  })
  test('徘徊でも近づかない。離れる動きと、同じ距離の動きはできる', () => {
    const wander = (direction: Direction) =>
      act(waiting([undead({ mode: 'IdleWandering' })]), { Wander: [go(direction)], MonsterNotices: [false] })
        .foe
    expect(wander('Left')).toMatchObject({ x: 6, y: 2 })
    expect(wander('Right')).toMatchObject({ x: 7, y: 2 })
    expect(wander('Up')).toMatchObject({ x: 6, y: 1 })
  })
  test('近さは、歩く道で決まる。壁の向こうでは、直線で近づく動きもできる', () => {
    const { game } = walkIn(
      SPLIT,
      ({ first, floor }) => {
        Object.assign(first, PRIEST)
        floor.monsters = [undead({ mode: 'IdleWandering' }, 7, 1)]
      },
      { scenario: scenarioWithMonsters() },
    )
    // 左は道の長さが同じ、下は短くなる
    expect(act(game, { Wander: [go('Left')] }).foe).toMatchObject({ x: 6, y: 1 })
    expect(act(game, { Wander: [go('DownLeft')] }).foe).toMatchObject({ x: 7, y: 1 })
  })
  test('パーティから近づけば、戦闘になる', () => {
    const game = withPhase(waiting([undead({}, 2)]), { kind: 'Input' })
    const move: Command = { type: 'Move', direction: 'Right', pickUp: true }
    expect(perform(game, move, seen(), tables).game.mode).toBe('Combat')
  })
})

describe('REQ-85, 149: 増援', () => {
  const beside = (level: number, x = 4) => {
    const game = fighting([{ ...PRIEST, level }], { groups: [group(50)], using: tables })
    const { dungeon } = game
    if (!dungeon) throw new Error('形状がない')
    const floors = dungeon.floors.map((floor, i) =>
      i === 0 ? { ...floor, monsters: [...floor.monsters, { ...undead({}, x, 1), id: FOE + 1 }] } : floor,
    )
    const answers = { ...seen(), MonsterInitiative: [5], MonsterTarget: [0], MonsterHits: [false] }
    return perform({ ...game, dungeon: { ...dungeon, floors } }, round(DEFEND), answers, tables).game
  }
  const next = (game: Game) =>
    advance(freeze(game), { dice: queuedDice({}).dice, rules, tables, createDungeon: noDungeon }).game
  test('近づけない相手は、隣にいても加わらない', () => {
    expect(next(beside(4))).toMatchObject({ phase: { kind: 'Input' }, combat: { participants: [FOE] } })
  })
  test('離れていれば、戦闘中も近づかない', () => {
    const xOf = (level: number) => floorOf(next(beside(level, 6))).monsters[1]?.x
    expect(xOf(4)).toBe(6)
    expect(xOf(3)).toBe(5)
  })
  test('効かない相手は加わり、怒る', () => {
    expect(next(beside(3)).phase.kind).toBe('JoinPhase')
    const joined = next(next(beside(3)))
    expect(joined.combat?.participants).toEqual([FOE, FOE + 1])
    expect(floorOf(joined).monsters[1]).toMatchObject({ provoked: true })
  })
})

describe('REQ-241: 怒らせた相手', () => {
  const archer: Partial<Character> = {
    ...HERO,
    inventory: [
      { item: { id: 1700, definitionId: 'long-bow', quantity: 1, curseKnown: false }, equipped: true },
      { item: { id: 1701, definitionId: 'arrow', quantity: 5, curseKnown: false }, equipped: false },
    ],
  }
  const shoot: Command = { type: 'Shoot', character: 2, direction: 'Right' }
  const ready = () => withPhase(waiting([undead()], PRIEST, archer), { kind: 'Input' })

  const cast = (spell: string, foe: MonsterParty, answers: Parameters<typeof queuedDice>[0]) => {
    const caster = { ...PRIEST, class: 'Bishop' as const, level: 20, knownSpells: [spell] }
    const mp = { Mage: [9, 9, 9, 9, 9, 9, 9], Priest: [9, 9, 9, 9, 9, 9, 9] }
    const game = withPhase(waiting([foe], { ...caster, mp, maxMp: mp }), { kind: 'Input' })
    return perform(game, { type: 'CastInField', character: 1, spell, direction: 'Right' }, answers, tables)
  }

  test('当たれば、退魔が効かずに近づいてくる', () => {
    const { game } = perform(ready(), shoot, { MemberHits: [true], MemberDamage: [1] }, tables)
    expect(floorOf(game).monsters[0]).toMatchObject({ provoked: true, mode: 'Hostile' })
    expect(act(game).foe).toMatchObject({ x: 5, provoked: true })
  })
  test('外れれば、近づかないまま', () => {
    const { game, events } = perform(ready(), shoot, { MemberHits: [false] }, tables)
    expect(typesOf(events)).toEqual(['ShotMissed'])
    expect(act(game).foe?.x).toBe(6)
  })
  test('呪文は、抵抗されても当たったとみなす', () => {
    const { game } = cast('montino', undead(), { FoeWithstands: [true] })
    expect(floorOf(game).monsters[0]).toMatchObject({ provoked: true, mode: 'Hostile' })
  })
  test('全員が眠るか、友好的になれば、怒りも消える', () => {
    const angry = { provoked: true as const, groups: [group(8, ['Ok'], 'orc')] }
    const slept = cast('katino', undead(angry), { FoeWithstands: [false] }).game
    expect(floorOf(slept).monsters[0]?.mode).toBe('IdleAsleep')
    expect(floorOf(slept).monsters[0]).not.toHaveProperty('provoked')
    const charmed = cast('katu', undead(angry), { FoeCharmed: [true] }).game
    expect(floorOf(charmed).monsters[0]).toMatchObject({ friendly: true })
    expect(floorOf(charmed).monsters[0]).not.toHaveProperty('provoked')
  })
  test('パーティから戦いを仕掛けた組も怒り、逃げても追ってくる', () => {
    const met = withPhase(waiting([undead({}, 2)]), { kind: 'Input' })
    const { game } = perform(met, { type: 'Move', direction: 'Right', pickUp: true }, seen(), tables)
    expect(floorOf(game).monsters[0]).toMatchObject({ provoked: true })
    const left = leaveCombat(game).game
    expect(floorOf(left).monsters[0]).toMatchObject({ provoked: true, mode: 'Hostile' })
    expect(act(left, seen()).game.mode).toBe('Combat')
  })
  test('戦闘を抜けたとき、眠っているか、元が友好的なら、怒りも消える', () => {
    const calmed = (change: Partial<MonsterParty>) => {
      const met = waiting([undead(change, 2)])
      const begun = startCombat(met, FOE, false, {
        ...{ dice: queuedDice(seen()).dice, rules, tables },
        createDungeon: noDungeon,
      }).game
      return floorOf(leaveCombat(begun).game).monsters[0]
    }
    const slept = calmed({ groups: [group(8, ['Asleep'], 'shade')] })
    expect(slept?.mode).toBe('IdleAsleep')
    expect(slept).not.toHaveProperty('provoked')
    const friend = calmed({ mode: 'IdleWandering', friendly: true })
    expect(friend?.friendly).toBe(true)
    expect(friend).not.toHaveProperty('provoked')
  })
  test('追うのをあきらめたら、また退魔が効く', () => {
    const lost = undead({ provoked: true, lostSightTurns: rules.monster.lostSightTurns - 1 })
    const { game } = walkIn(
      SPLIT,
      ({ first, floor }) => {
        Object.assign(first, PRIEST)
        floor.monsters = [{ ...lost, x: 8, y: 1 }]
      },
      { scenario: scenarioWithMonsters() },
    )
    const { foe } = act(game, { Wander: [go('Right')] })
    expect(foe?.mode).toBe('IdleWandering')
    expect(foe).not.toHaveProperty('provoked')
  })
})
