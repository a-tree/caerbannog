import { describe, expect, test } from 'vitest'
import { hasLineOfSight, recordSeen, visibleCells } from '../../src/domain/vision.ts'
import type { Game } from '../../src/domain/game.ts'
import type { CharacterClass, LifeStatus } from '../../src/generated/save-data.ts'
import { addMember, freeze, rules, tables } from './games.ts'
import { createDice } from '../../src/domain/dice.ts'
import { createDungeon } from '../../src/domain/generation.ts'
import { scenarioWith } from './dungeons.ts'
import { floorOf, walkIn } from './walks.ts'

/** 見えるマスだけを残した地図 */
function seen(game: Game): string[] {
  const visible = visibleCells(freeze(game), tables)
  return floorOf(game).terrain.map((row, y) =>
    Array.from(row, (cell, x) => (visible.has({ x, y }) ? cell : ' ')).join(''),
  )
}
const allDark = (rows: readonly string[]) => rows.map((row) => 'D'.repeat(row.length))

describe('REQ-52, 186: 明るい部屋', () => {
  const ROOMS = [
    '---------     ',
    '|<.....>|     ',
    '|.......+###  ',
    '|@......|  #  ',
    '------+--  #  ',
    '      #    #  ',
    '      ######  ',
  ]
  // 道は暗い
  const lighting = ROOMS.map((row) => Array.from(row, (c) => (c === '#' ? 'D' : 'L')).join(''))

  test('部屋の隅にいても、床と、囲む壁とドアが全部見える。ドアの向こうは見えない', () => {
    const { game } = walkIn(ROOMS, undefined, { lighting })
    expect(seen(game)).toEqual([
      '---------     ',
      '|.......|     ',
      '|.......+     ',
      '|.......|     ',
      '------+--     ',
      '              ',
      '              ',
    ])
  })

  test('ドアのマスに立つと、部屋の全体と、道の隣のマスが見える', () => {
    const { game } = walkIn(ROOMS, ({ save }) => (save.party.position = { depth: 1, x: 8, y: 2 }), {
      lighting,
    })
    expect(seen(game)).toEqual([
      '---------     ',
      '|.......|     ',
      '|.......+#    ',
      '|.......|     ',
      '------+--     ',
      '              ',
      '              ',
    ])
  })

  test('ドアのマスから、ドアと同じ壁に沿った隅まで見える', () => {
    const TALL = ['-----', '|<..|', '|...|', '|...|', '|...@', '|...|', '|...|', '|..>|', '-----']
    const rows = TALL.map((row) => row.replace('@', '+'))
    const { game } = walkIn(['@'.padEnd(5), ...rows], ({ save }) => {
      save.party.position = { depth: 1, x: 4, y: 5 }
    })
    expect(seen(game).slice(1)).toEqual(rows.map((row) => row.replace(/[<>]/, '.')))
  })

  test('REQ-32: 明るい床の隣でも、ダークゾーンの壁は見えない', () => {
    const { game } = walkIn(['------', '|<@.>|', '------'], undefined, {
      lighting: ['LLLLLL', 'LLLLLL', 'LLLLZL'],
    })
    expect(seen(game)).toEqual(['------', '|....|', '---- -'])
  })

  test('道からは、隣のマスだけが見える。明るい部屋の壁も、離れていれば見えない', () => {
    const { game } = walkIn(ROOMS, ({ save }) => (save.party.position = { depth: 1, x: 10, y: 2 }), {
      lighting,
    })
    expect(seen(game)).toEqual([
      '              ',
      '              ',
      '         ###  ',
      '           #  ',
      '              ',
      '              ',
      '              ',
    ])
  })
})

describe('REQ-52, 127: 暗い部屋', () => {
  const ROOM = ['-----------', '|<.......>|', '|.........|', '|.........|', '|....@....|', '-----------']
  /** 5 列目の床から左へ、続けて見えるマスの数 */
  const reach = (game: Game) => {
    const visible = visibleCells(game, tables)
    let x = 5
    while (visible.has({ x: x - 1, y: 4 })) x--
    return 5 - x
  }
  const withClasses = (...members: [CharacterClass, LifeStatus][]) =>
    walkIn(
      ROOM,
      ({ save, first }) => {
        const [one, two] = members
        if (one) [first.class, first.status] = one
        if (two) addMember(save, { class: two[0], status: two[1] })
      },
      { lighting: allDark(ROOM) },
    ).game

  test('隣のマスまで見える。斜めも含む', () => {
    expect(seen(withClasses(['Fighter', 'Ok']))).toEqual([
      '           ',
      '           ',
      '           ',
      '    ...    ',
      '    ...    ',
      '    ---    ',
    ])
  })

  test.each<[string, [CharacterClass, LifeStatus][], CharacterClass]>([
    ['THIEF', [['Thief', 'Ok']], 'Thief'],
    ['NINJA', [['Ninja', 'Ok']], 'Ninja'],
    [
      '両方なら広い方',
      [
        ['Ninja', 'Ok'],
        ['Thief', 'Ok'],
      ],
      'Thief',
    ],
    [
      '行動可能でない THIEF は数えない',
      [
        ['Ninja', 'Ok'],
        ['Thief', 'Asleep'],
      ],
      'Ninja',
    ],
    [
      'ほかのクラスだけ',
      [
        ['Mage', 'Ok'],
        ['Priest', 'Ok'],
      ],
      'Mage',
    ],
    ['行動可能な者がいなくても、隣は見える', [['Thief', 'Asleep']], 'Mage'],
  ])('見える距離: %s', (_name, members, widest) => {
    const { sight } = tables.exploration.classes.find((c) => c.id === widest) ?? {}
    expect(reach(withClasses(...members))).toBe(sight)
  })

  test('REQ-127: 見える距離の中なら、どの向きの壁とドアも同じように見える', () => {
    const WIDE = [
      '-----------',
      '|<@......>|',
      ...Array.from({ length: 7 }, () => '|.........|'),
      '-----------',
    ]
    const from = (x: number, y: number) =>
      visibleCells(
        walkIn(
          WIDE,
          ({ save, first }) => {
            first.class = 'Thief'
            save.party.position = { depth: 1, x, y }
          },
          { lighting: allDark(WIDE) },
        ).game,
        tables,
      )
    // 部屋の4つの隅から、両側の壁の3マス先まで
    for (const [x, y, dx, dy] of [
      [1, 1, 1, 1],
      [9, 1, -1, 1],
      [1, 8, 1, -1],
      [9, 8, -1, -1],
    ] as const) {
      const visible = from(x, y)
      for (const far of [1, 2, 3, 4]) {
        const label = `${x},${y} から ${far}`
        expect(visible.has({ x: x + dx * far, y: y - dy }), label).toBe(far <= 3)
        expect(visible.has({ x: x - dx, y: y + dy * far }), label).toBe(far <= 3)
      }
    }
  })

  test('パーティの外の THIEF は数えない', () => {
    const { game } = walkIn(
      ROOM,
      ({ save }) => {
        addMember(save, { class: 'Thief' })
        save.party.members = [1]
      },
      { lighting: allDark(ROOM) },
    )
    expect(reach(game)).toBe(1)
  })

  test.each(['milwa', 'lomilwa'])('REQ-32: %s が有効なら、明るい部屋と同じに見える', (spell) => {
    const { game } = walkIn(
      ROOM,
      ({ save }) => {
        save.party.activeEffects = [{ spell, duration: 'WholeExpedition', remainingTurns: null }]
      },
      { lighting: allDark(ROOM) },
    )
    expect(seen(game)).toEqual(floorOf(game).terrain)
  })
})

describe('REQ-32, 52, 127: ダークゾーン', () => {
  const HALL = ['---------', '|<.@....|', '|......>|', '---------']
  const lighting = ['LLLLLLLLL', 'LLLLLZZZL', 'LLLLLZZZL', 'LLLLLLLLL']

  test('外から見ても、ダークゾーンのマスだけは、隣でも、MILWA と THIEF がいても見えない', () => {
    const { game } = walkIn(
      HALL,
      ({ save, first }) => {
        first.class = 'Thief'
        save.party.position = { depth: 1, x: 4, y: 1 }
        save.party.activeEffects = [{ spell: 'lomilwa', duration: 'WholeExpedition', remainingTurns: null }]
      },
      { lighting },
    )
    const visible = visibleCells(game, tables)
    for (const y of [1, 2]) for (const x of [5, 6, 7]) expect(visible.has({ x, y })).toBe(false)
    expect(visible.has({ x: 1, y: 2 })).toBe(true)
  })

  test('中にいると、何も見えない', () => {
    const { game } = walkIn(HALL, ({ save }) => (save.party.position = { depth: 1, x: 5, y: 1 }), {
      lighting,
    })
    expect(seen(game).join('').trim()).toBe('')
  })
})

describe('REQ-186: 視線', () => {
  const MAP = ['-----------', '|<@.|..+.>|', '|...|..|..|', '|......|..|', '-----------']
  const { game } = walkIn(MAP)
  const floor = floorOf(game)

  test('壁とドアに遮られる。ドアが隠れていても同じ', () => {
    const hidden = { ...floor, doors: floor.doors.map((door) => ({ ...door, hidden: true })) }
    for (const view of [floor, hidden]) {
      expect(hasLineOfSight(view, { x: 1, y: 1 }, { x: 3, y: 1 })).toBe(true)
      expect(hasLineOfSight(view, { x: 2, y: 1 }, { x: 5, y: 1 })).toBe(false)
      expect(hasLineOfSight(view, { x: 6, y: 1 }, { x: 8, y: 1 })).toBe(false)
    }
  })
  test('見る側と見られる側を入れ替えても同じ', () => {
    // 柱を散らした広間。線が、ちょうどマスの境を通る組が多い
    const pillars = floorOf(
      walkIn([
        '-------------',
        '|<..|...|..>|',
        '|.|...|...|.|',
        '|...|...|...|',
        '|.|.@.|...|.|',
        '|..|...|....|',
        '-------------',
      ]).game,
    )
    const cells = pillars.terrain.flatMap((row, y) => Array.from(row, (_, x) => ({ x, y })))
    const uneven = cells.flatMap((a) =>
      cells.filter((b) => hasLineOfSight(pillars, a, b) !== hasLineOfSight(pillars, b, a)).map((b) => [a, b]),
    )
    expect(uneven).toEqual([])
  })
})

describe('REQ-185: 見えた所の記録', () => {
  test('見えているマスを足し、前に見たマスは消さない', () => {
    const MAP = ['------', '|<@>| ', '------']
    const { game } = walkIn(MAP, ({ floor }) => (floor.explored = ['000001', '000000', '000000']))
    const { explored } = floorOf(recordSeen(freeze(game), tables))
    expect(explored).toEqual(['111111', '111110', '111110'])
  })
  test('REQ-95: 地図で知っただけのマスは、見えたら見たマスになり、見えなければそのまま', () => {
    const MAP = ['------', '|<@>|.', '------']
    const { game } = walkIn(MAP, ({ floor }) => (floor.explored = ['222222', '222222', '222222']))
    const { explored } = floorOf(recordSeen(freeze(game), tables))
    expect(explored).toEqual(['111112', '111112', '111112'])
  })
  test('ほかの階は変えない', () => {
    const { game } = walkIn(['-----', '|<@>|', '-----'])
    const after = recordSeen(freeze(game), tables)
    expect(after.dungeon?.floors.slice(1)).toEqual(game.dungeon?.floors.slice(1))
  })
})

test('生成した階でも、明るい部屋に入れば、部屋の床と囲む壁とドアが全部見える', () => {
  const dungeon = createDungeon(scenarioWith({}), {
    rules,
    tables,
    dice: createDice([1, 2, 3, 4]),
    nextId: 1,
  })
  const { game } = walkIn(['-----', '|<@>|', '-----'])
  let rooms = 0
  for (const floor of dungeon.floors) {
    // 階段のある明るい部屋を、床から広げて求める
    for (const { x, y } of floor.stairs) {
      if (floor.lighting[y]?.[x] !== 'L') continue
      rooms++
      const room = new Set<string>()
      const queue = [{ x, y }]
      for (const cell of queue) {
        const key = `${cell.x},${cell.y}`
        if (room.has(key)) continue
        room.add(key)
        if (floor.terrain[cell.y]?.[cell.x] !== '.') continue
        for (const dx of [-1, 0, 1])
          for (const dy of [-1, 0, 1]) queue.push({ x: cell.x + dx, y: cell.y + dy })
      }
      const inside: Game = {
        ...game,
        dungeon,
        party: { ...game.party, position: { depth: floor.depth, x, y } },
      }
      const visible = visibleCells(inside, tables)
      const missing = [...room].filter((key) => {
        const [cx = 0, cy = 0] = key.split(',').map(Number)
        return !visible.has({ x: cx, y: cy })
      })
      expect(missing, `${floor.depth} 階の ${x},${y}`).toEqual([])
    }
  }
  expect(rooms).toBeGreaterThan(3)
})
