import { describe, expect, test } from 'vitest'
import type { Game } from '../../src/domain/game.ts'
import { advance, execute, type Accepted } from '../../src/domain/turn.ts'
import { recordSeen } from '../../src/domain/vision.ts'
import { drawMap, thingsAt } from '../../src/ui/map.ts'
import type { Floor } from '../../src/generated/save-data.ts'
import { digPit } from '../domain/dungeons.ts'
import { noDice, noDungeon, rules, tables } from '../domain/games.ts'
import { floorOf, monster, scenarioWithMonsters, walkIn, type Parts } from '../domain/walks.ts'

const context = { dice: noDice, rules, tables, createDungeon: noDungeon }
type Options = Parameters<typeof walkIn>[2]
const drawn = (
  rows: readonly string[],
  edit?: (parts: Parts) => void,
  options?: Options,
  size?: { width: number; height: number },
) => {
  const game = recordSeen(walkIn(rows, edit, options).game, tables)
  return drawMap(game, tables, size)
}
const textOf = (map: ReturnType<typeof drawMap>) => map.map((row) => row.map(({ text }) => text).join(''))
/** 今見えているマスを o、覚えているだけのマスを x にする。何も描かないマスは空白のまま */
const brightnessOf = (map: ReturnType<typeof drawMap>) =>
  map.map((row) => row.map(({ text, visible }) => text.replace(/[^ ]/g, visible ? 'o' : 'x')).join(''))

const seeAll = ({ floor }: Parts) => (floor.explored = floor.explored.map((row) => '1'.repeat(row.length)))

describe('REQ-34: 今いる階を、用語集の記号で表示する', () => {
  test('地形、階段、パーティ', () => {
    const rows = ['-------  ', '|<...>|  ', '|..@..+##', '-------  ']
    expect(textOf(drawn(rows, seeAll))).toEqual(rows)
  })

  const HALL = ['-------', '|<@.X>|', '-------']
  const item = (definitionId: string) => ({ id: 900, definitionId, quantity: 1, curseKnown: false })
  const here = { x: 4, y: 1 }
  const things: [string, string, (parts: Parts) => void][] = [
    ['武器', ')', ({ floor }) => floor.items.push({ ...here, item: item('staff') })],
    ['弾', ')', ({ floor }) => floor.items.push({ ...here, item: item('arrow') })],
    ['鎧', ']', ({ floor }) => floor.items.push({ ...here, item: item('robes') })],
    ['その他のアイテム', '%', ({ floor }) => floor.items.push({ ...here, item: item('marker') })],
    ['キーアイテム', '"', ({ floor }) => floor.keyItems.push({ ...here, keyItemId: 'k1' })],
    ['収集品', '"', ({ floor }) => floor.collectionItems.push({ ...here, collectionItemId: 'i1' })],
    [
      '収集の依頼に、目的の場所は出さない',
      '.',
      ({ dungeon, scenario }) => {
        dungeon.goalAt = { depth: 1, ...here }
        scenario.goal.definitionId = 'herbs'
        scenario.collectionItems = [{ id: 'i1', definitionId: 'herb', taken: false }]
      },
    ],
    [
      '標的のいる目的の場所は床と同じ',
      '.',
      ({ dungeon, scenario }) => {
        dungeon.goalAt = { depth: 1, ...here }
        scenario.goal.target = { monsterId: 'm1', letter: 'q', defeated: false }
      },
    ],
    ['宝箱', '$', ({ floor }) => floor.chests.push(chest(false))],
    ['イベントA', '?', ({ floor }) => floor.oneTimeEvents.push({ ...here, eventId: 'e1' })],
    [
      'イベントB',
      '!',
      ({ floor }) =>
        floor.repeatableEvents.push({
          ...here,
          ...{ definitionId: 'spring', effect: 'Other', warpDestinationId: null },
        }),
    ],
    ['見つけた罠', '^', ({ floor }) => floor.traps.push(trap('Discovered'))],
    ['目印', '_', ({ dungeon }) => dungeon.markers.push({ depth: 1, ...here })],
    [
      'エレベーター',
      '~',
      ({ dungeon }) =>
        dungeon.elevators.push({
          stops: [
            { position: { depth: 1, ...here }, conditionId: null },
            { position: { depth: 5, x: 2, y: 1 }, conditionId: null },
          ],
        }),
    ],
    ['目的の場所', '?', ({ dungeon }) => (dungeon.goalAt = { depth: 1, ...here })],
    ['ほかの階の目的の場所は出さない', '.', ({ dungeon }) => (dungeon.goalAt = { depth: 2, ...here })],
    [
      '果たした後の目的の場所は床と同じ',
      '.',
      ({ dungeon, scenario }) => {
        dungeon.goalAt = { depth: 1, ...here }
        scenario.status = 'GoalMet'
      },
    ],
    [
      'ボスのいる目的の場所は床と同じ',
      '.',
      ({ dungeon, scenario }) => {
        dungeon.goalAt = { depth: 1, ...here }
        scenario.goal.boss = { monsterId: 'rabbit', defeated: false }
      },
    ],
    ['見つけていない罠は床と同じ', '.', ({ floor }) => floor.traps.push(trap('Hidden'))],
    ['解除した罠は床と同じ', '.', ({ floor }) => floor.traps.push(trap('Disarmed'))],
    ['開けた宝箱は床と同じ', '.', ({ floor }) => floor.chests.push(chest(true))],
    [
      '別の階の目印とエレベーターは出さない',
      '.',
      ({ dungeon }) => {
        dungeon.markers.push({ depth: 2, ...here })
        dungeon.elevators.push({
          stops: [2, 3].map((depth) => ({ position: { depth, ...here }, conditionId: null })),
        })
      },
    ],
  ]
  function chest(opened: boolean): Floor['chests'][number] {
    return { ...here, trap: null, opened, gold: 1, items: [] }
  }
  function trap(state: 'Hidden' | 'Discovered' | 'Disarmed'): Floor['traps'][number] {
    return { ...here, trapType: 'arrow', state, dropsTo: null }
  }
  test.each(things)('%s: %s', (_name, symbol, edit) => {
    expect(textOf(drawn(HALL, edit))[1]).toBe(`|<@.${symbol}>|`)
  })
  test('見たことのないマスにある物は出さない', () => {
    const dark = { lighting: HALL.map((row) => 'D'.repeat(row.length)) }
    const map = drawn(HALL, ({ floor }) => floor.items.push({ ...here, item: item('staff') }), dark)
    expect(textOf(map)).toEqual([' ---   ', ' <@.   ', ' ---   '])
  })
  describe('REQ-95: 地図で知っただけのマスには、地形、階段、エレベーターだけを出す', () => {
    const mapped = ({ floor }: Parts) => (floor.explored = ['2222222', '2222222', '2222222'])
    /** 暗くて、隣のマスまでしか見えない */
    const dark = { lighting: HALL.map((row) => 'D'.repeat(row.length)) }
    test('地形と階段', () => {
      const map = drawn(['-------', '|@.+.>|', '|<-----', '---    '], (parts) => {
        parts.floor.explored = ['2222222', '2222222', '2222222', '2220000']
      })
      expect(textOf(map)).toEqual(['-------', '|@.+.>|', '|<-----', '---    '])
    })
    test.each(things.filter(([, symbol]) => symbol !== '~' && symbol !== '.'))(
      '%s は出さない',
      (_name, _symbol, edit) => {
        const map = drawn(
          HALL,
          (parts) => {
            mapped(parts)
            edit(parts)
          },
          dark,
        )
        expect(textOf(map)[1]).toBe('|<@..>|')
      },
    )
    test('エレベーターは、上に品があっても出す', () => {
      const map = drawn(
        HALL,
        (parts) => {
          mapped(parts)
          for (const [name, , edit] of things) if (name === 'エレベーター' || name === '武器') edit(parts)
        },
        dark,
      )
      expect(textOf(map)[1]).toBe('|<@.~>|')
    })
    test('モンスターは出さず、見えていないマスとして描く', () => {
      const map = drawn(
        HALL,
        (parts) => {
          mapped(parts)
          parts.floor.monsters = [monster(1600, 4, 1)]
        },
        { ...dark, scenario: scenarioWithMonsters() },
      )
      expect(textOf(map)[1]).toBe('|<@..>|')
      expect(brightnessOf(map)[1]).toBe('xoooxxx')
    })
  })
  test('重なっていれば、罠や階段を、落ちている品より優先する', () => {
    const map = drawn(HALL, ({ floor }) => {
      floor.items.push({ ...here, item: item('staff') }, { x: 5, y: 1, item: item('staff') })
      floor.traps.push(trap('Discovered'))
    })
    expect(textOf(map)[1]).toBe('|<@.^>|')
  })
  test('足元の物は @ に隠れるので、別に取り出せる', () => {
    const { game } = walkIn(HALL, ({ floor }) => {
      floor.items.push({ x: 2, y: 1, item: item('staff') })
      floor.traps.push({ ...trap('Hidden'), x: 2 }, { ...trap('Discovered'), x: 2 })
    })
    expect(thingsAt(game, tables, { x: 2, y: 1 })).toEqual(['^', ')'])
    expect(thingsAt(game, tables, { x: 3, y: 1 })).toEqual([])
  })
})

describe('REQ-186: 見つけていない隠しドアは、壁として表示する', () => {
  const hide = (parts: Parts) => {
    seeAll(parts)
    parts.floor.doors.forEach((door) => (door.hidden = true))
  }
  test('縦の壁と横の壁', () => {
    const rows = ['---+-  ', '|<@>+##', '-+---  ']
    expect(textOf(drawn(rows, hide))).toEqual(['-----  ', '|<@>|##', '-----  '])
    expect(textOf(drawn(rows, seeAll))).toEqual(rows)
  })
})

describe('REQ-185: 見たマスとモンスター', () => {
  const ROOMS = ['-----------', '|<@.|a...>|', '-----------'].map((row) => row.replace('a', '.'))
  const withFoe = (x: number) => (parts: Parts) => {
    seeAll(parts)
    parts.floor.monsters.push(monster(7, x, 1))
  }
  const scenario = scenarioWithMonsters()
  test('見えているモンスターだけを、文字で表示する', () => {
    expect(textOf(drawn(ROOMS, withFoe(3), { scenario }))[1]).toBe('|<@a|....>|')
    expect(textOf(drawn(ROOMS, withFoe(5), { scenario }))[1]).toBe('|<@.|....>|')
  })
  test('今見えているマスと、覚えているだけのマスを区別する', () => {
    expect(brightnessOf(drawn(ROOMS, seeAll))[1]).toBe('oooooxxxxxx')
  })
})

test('REQ-52, REQ-185: DarkZone の中では何も見えないが、覚えている地図と @ は残る', () => {
  const rows = ['--------', '|<..@.>|', '--------']
  const lighting = ['LLLZZZLL', 'LLLZZZLL', 'LLLZZZLL']
  const map = drawn(
    rows,
    ({ floor }) => {
      floor.explored = ['11100000', '11100000', '11100000']
      floor.monsters.push(monster(7, 5, 1))
    },
    { lighting, scenario: scenarioWithMonsters() },
  )
  expect(textOf(map)).toEqual(['---     ', '|<. @   ', '---     '])
  expect(brightnessOf(map)[1]).toBe('xxx o   ')
})

test('REQ-185: DarkZone でも、立ったマスと落ちた穴は、離れた後も残る', () => {
  const rows = ['--------', '|<.@.X>|', '--------']
  const lighting = rows.map((row) => 'Z'.repeat(row.length))
  const { game, at } = walkIn(
    rows,
    ({ dungeon, at }) => {
      digPit(dungeon, at('X'), { depth: 2, x: 1, y: 1 })
    },
    { lighting },
  )
  const walk = (from: Game) => {
    const { game: moved } = execute(
      from,
      { type: 'Move', direction: 'Right', pickUp: true },
      context,
    ) as Accepted
    return advance(moved, context).game
  }
  const near = walk(recordSeen(game, tables))
  expect(textOf(drawMap(near, tables))).toEqual(['        ', '   .@   ', '        '])
  const fallen = walk(near)
  expect(fallen.party.position?.depth).toBe(2)
  const back = { ...fallen, party: { ...fallen.party, position: at('@') } }
  expect(textOf(drawMap(back, tables))).toEqual(['        ', '   @.^  ', '        '])
})

describe('中心のマスと、表示する幅と高さ（docs/design/ui.md）', () => {
  const rows = ['---------', '|<......|', '|......>|', '|.....@.|', '---------']
  const part = (width: number, height: number) => textOf(drawn(rows, undefined, undefined, { width, height }))
  test('パーティを中心にした範囲だけを描き、階の端では寄せる', () => {
    expect(part(5, 3)).toEqual(['...>|', '..@.|', '-----'])
    expect(part(3, 1)).toEqual(['.@.'])
  })
  test('階より広ければ、階の全体を描く', () => {
    expect(part(80, 24)).toEqual(rows)
    const { game } = walkIn(rows)
    expect(drawMap(game, tables)).toHaveLength(floorOf(game).height)
  })
})
