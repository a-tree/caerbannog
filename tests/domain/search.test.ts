import { describe, expect, test } from 'vitest'
import type { Command } from '../../src/domain/turn.ts'
import type { Character, CharacterClass, Floor, LifeStatus } from '../../src/generated/save-data.ts'
import { addMember, gameIn, MODES, queuedDice, rules, tables, withPhase } from './games.ts'
import { accepted, expectRejected } from './operate.ts'
import { floorOf, walkIn, type Parts } from './walks.ts'

// REQ-53, 54: 周囲の罠と隠しドアを探す

const SEARCH: Command = { type: 'Search' }
const NOTHING = [{ type: 'NothingFound' as const }]
const { calificPercent, maxPercent } = rules.exploration
const skillOf = (id: CharacterClass) => {
  const row = tables.exploration.classes.find((c) => c.id === id)
  if (!row) throw new Error(`表に ${id} がない`)
  return row.search
}
const percentOf = (id: CharacterClass, level: number) => skillOf(id).percent + skillOf(id).perLevel * level
/** 範囲が range になる、最も低いレベル */
const levelFor = (id: CharacterClass, range: number) => (range - 1) * (skillOf(id).levelsPerRange ?? NaN)

const hiddenTrap = (x: number, y: number): Floor['traps'][number] => ({
  ...{ x, y, trapType: 'arrow', state: 'Hidden' },
  dropsTo: null,
})
const hideDoors = ({ floor }: Parts) => {
  floor.doors.forEach((door) => (door.hidden = true))
}
const setFirst = ({ first }: Parts, change: Partial<Character>) => Object.assign(first, change)

/** 右の壁に、パーティから distance マス離れた隠しドアがある部屋 */
const doorAway = (distance: number, change: Partial<Character>, edit?: (parts: Parts) => void) => {
  const floor = '.'.repeat(distance - 1)
  const wall = '-'.repeat(distance + 5)
  return walkIn([wall, `|<>@${floor}+#`, wall], (parts) => {
    hideDoors(parts)
    setFirst(parts, change)
    edit?.(parts)
  }).game
}
const chances = (game: ReturnType<typeof doorAway>) => {
  const { dice, asked } = queuedDice({ SearchFinds: [false, false] })
  accepted(game, SEARCH, dice, {}, NOTHING)
  return asked.map(([, probability]) => probability)
}

describe('REQ-53: 探す', () => {
  const ROOM = ['------ ', '|<.>.| ', '|.@..| ', '|....| ', '--+--- ']

  test('隣の隠しドアと罠を、1つずつ確率で見つける。turn が 1 進む', () => {
    const { game } = walkIn(['-----', '|<>.|', '|.@.|', '--+--'], (parts) => {
      hideDoors(parts)
      parts.save.consecutiveRests = 2
      parts.floor.traps = [hiddenTrap(3, 2), hiddenTrap(1, 2)]
    })
    const { dice, asked, unused } = queuedDice({ SearchFinds: [true, false, true] })
    const after = accepted(game, SEARCH, dice, {}, [
      { type: 'HiddenDoorFound' },
      { type: 'TrapFound', trapType: 'arrow' },
    ])
    expect(asked).toHaveLength(3)
    expect(unused()).toBe(0)
    expect(floorOf(after).doors).toMatchObject([{ hidden: false }])
    expect(floorOf(after).traps.map(({ state }) => state)).toEqual(['Hidden', 'Discovered'])
    expect(after).toMatchObject({ turn: game.turn + 1, phase: { kind: 'MonsterPhase' }, consecutiveRests: 0 })
    expect(after.party.position).toEqual(game.party.position)
  })
  test('足元と斜めの隣も探す', () => {
    const { game } = walkIn(ROOM, ({ floor }) => (floor.traps = [hiddenTrap(2, 2), hiddenTrap(3, 3)]))
    const { dice } = queuedDice({ SearchFinds: [true, true] })
    accepted(game, SEARCH, dice, {}, [
      { type: 'TrapFound', trapType: 'arrow' },
      { type: 'TrapFound', trapType: 'arrow' },
    ])
  })
  test('何もなくても turn は進み、見つからなかったことだけを知らせる', () => {
    const { game } = walkIn(ROOM)
    expect(accepted(game, SEARCH, undefined, {}, NOTHING).turn).toBe(game.turn + 1)
  })
  test('発見済みと解除済みの物は、抽選せず、元に戻らない', () => {
    const { game } = walkIn(['-----', '|<>.|', '|.@.|', '--+--'], ({ floor }) => {
      floor.traps = [
        { ...hiddenTrap(3, 2), state: 'Discovered' },
        { ...hiddenTrap(1, 2), state: 'Disarmed' },
      ]
    })
    const after = accepted(game, SEARCH, undefined, {}, NOTHING)
    expect(floorOf(after).doors).toEqual(floorOf(game).doors)
    expect(floorOf(after).traps).toEqual(floorOf(game).traps)
  })
  test('REQ-185: 暗くて見えない所で見つけた物も、地図に残る', () => {
    const { game } = walkIn(ROOM, ({ floor }) => (floor.traps = [hiddenTrap(3, 3)]), {
      lighting: ROOM.map((row) => 'Z'.repeat(row.length)),
    })
    const { dice } = queuedDice({ SearchFinds: [true] })
    const after = accepted(game, SEARCH, dice, {}, [{ type: 'TrapFound', trapType: 'arrow' }])
    expect(floorOf(after).explored[3]).toBe('0001000')
  })
})

describe('REQ-53: 探す範囲', () => {
  const level = levelFor('Thief', 3)

  test('THIEF と NINJA のほかは、レベルが高くても隣のマスまで', () => {
    expect(chances(doorAway(1, { class: 'Fighter', level: 50 }))).toHaveLength(1)
    expect(chances(doorAway(2, { class: 'Fighter', level: 50 }))).toEqual([])
  })
  test.each(['Thief', 'Ninja'] as const)('%s は、レベルが上がると広がる', (id) => {
    const next = levelFor(id, 2)
    expect(chances(doorAway(2, { class: id, level: next - 1 }))).toEqual([])
    expect(chances(doorAway(2, { class: id, level: next }))).toHaveLength(1)
    expect(chances(doorAway(3, { class: id, level: next }))).toEqual([])
  })
  test('行動可能でない THIEF では広がらない', () => {
    const game = doorAway(3, { class: 'Thief', level, status: 'Asleep' }, ({ save }) => {
      addMember(save, { class: 'Fighter' })
    })
    expect(chances(game)).toEqual([])
  })
  test('壁とドアの向こうは探さない', () => {
    const rows = ['---------', '|<>.|...|', '|..@+...|', '|...|...|', '---------']
    const { game } = walkIn(rows, (parts) => {
      setFirst(parts, { class: 'Thief', level })
      parts.floor.traps = [hiddenTrap(5, 1), hiddenTrap(6, 2)]
    })
    expect(chances(game)).toEqual([])
  })
  test('部屋を囲む壁なら、斜めに離れた隠しドアも探す', () => {
    const rows = ['-----+--', '|<>@...|', '--------']
    const { game } = walkIn(rows, (parts) => {
      hideDoors(parts)
      setFirst(parts, { class: 'Thief', level })
    })
    expect(chances(game)).toHaveLength(1)
  })
  test('ドアのマスでは、両側の部屋を探す', () => {
    const { game } = walkIn(['-------', '|<>+..|', '|@.|..|', '-------'], (parts) => {
      setFirst(parts, { class: 'Thief', level })
      parts.save.party.position = { depth: 1, x: 3, y: 1 }
      parts.floor.traps = [hiddenTrap(1, 2), hiddenTrap(5, 2)]
    })
    expect(chances(game)).toHaveLength(2)
  })
})

describe('REQ-54: 見つける確率', () => {
  const near = (change: Partial<Character>, edit?: (parts: Parts) => void) =>
    chances(doorAway(1, change, edit))
  const calific = ({ save }: Parts) => {
    save.party.activeEffects = [{ spell: 'calific', duration: 'WholeExpedition', remainingTurns: null }]
  }

  test.each(['Fighter', 'Thief', 'Ninja'] as const)('%s は、クラスとレベルで決まる', (id) => {
    expect(near({ class: id, level: 3 })).toEqual([percentOf(id, 3) / 100])
  })
  test('最も上手い、行動可能な者に合わせる', () => {
    const withThief = (status: LifeStatus) =>
      near({ class: 'Fighter', level: 3 }, ({ save }) => {
        addMember(save, { class: 'Thief', level: 1, status })
      })
    expect(withThief('Ok')).toEqual([percentOf('Thief', 1) / 100])
    expect(withThief('Paralyzed')).toEqual([percentOf('Fighter', 3) / 100])
  })
  test('CALIFIC が有効なら上がる。上限は超えない', () => {
    expect(near({ class: 'Fighter', level: 1 }, calific)).toEqual([
      (percentOf('Fighter', 1) + calificPercent) / 100,
    ])
    expect(near({ class: 'Thief', level: 99 }, calific)).toEqual([maxPercent / 100])
  })
})

test.each(MODES.filter((mode) => mode !== 'Exploration'))('REQ-06: %s では探せない', (mode) => {
  expectRejected(gameIn(mode), SEARCH, 'WrongMode')
})
test('REQ-07, 168: 処理の途中と、行動可能な者がいないときは探せない', () => {
  expectRejected(withPhase(doorAway(1, {}), { kind: 'MonsterPhase' }), SEARCH, 'Busy')
  expectRejected(doorAway(1, { status: 'Asleep' }), SEARCH, 'NoAbleMember')
})
