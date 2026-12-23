import { describe, expect, test } from 'vitest'
import { createSession } from '../../src/application/session.ts'
import type { Direction } from '../../src/domain/movement.ts'
import { putKeyItem, scenarioWith } from '../domain/dungeons.ts'
import { rules, tables } from '../domain/games.ts'
import { walkIn, type Parts } from '../domain/walks.ts'

// REQ-36: 大文字の移動。1歩ずつ進め、止まるかどうかは domain に聞く

const HALL = ['------------', '|<@.......>|', '|..........|', '------------']

function run(direction: Direction, edit?: (parts: Parts) => void, rows = HALL, scenario = scenarioWith({})) {
  const { game } = walkIn(rows, edit, { scenario })
  const session = createSession(
    {
      newRngState: () => [1, 2, 3, 4],
      download: () => undefined,
      parse: () => Promise.reject(new Error('使わない')),
    },
    { rules, tables },
    game,
  )
  let updates = 0
  session.subscribe(() => updates++)
  const result = session.run(direction)
  const after = session.getState()
  return { result, before: game, after: after.game, events: after.events, updates }
}
const xOf = ({ after }: ReturnType<typeof run>) => after?.party.position?.x

describe('REQ-36: 大文字の移動', () => {
  test('ぶつかるまで進み、歩いた数だけ turn が進む。画面の更新は1回', () => {
    const ran = run('Right', ({ save }) => (save.party.position = { depth: 1, x: 2, y: 2 }))
    expect(ran.result).toEqual({ type: 'Accepted' })
    expect(ran.after?.party.position).toEqual({ depth: 1, x: 10, y: 2 })
    expect(ran.after?.turn).toBe(ran.before.turn + 8)
    expect(ran.after?.phase).toEqual({ kind: 'Input' })
    expect(ran.updates).toBe(1)
  })
  test('REQ-40: 1歩目から動けなければ拒否し、何も変えない', () => {
    const ran = run('Up')
    expect(ran.result).toEqual({ type: 'Rejected', reason: 'Blocked' })
    expect(ran.after).toEqual(ran.before)
    expect(ran.updates).toBe(0)
  })

  const X = 5
  const here = { x: X, y: 1 }
  test.each<[string, (parts: Parts) => void]>([
    [
      '下り階段',
      ({ floor }) => {
        floor.stairs.forEach((s) => s.direction === 'Down' && (s.x = X))
      },
    ],
    ['宝箱', ({ floor }) => floor.chests.push({ ...here, trap: null, opened: false, gold: 1, items: [] })],
    [
      '見つけた罠',
      ({ floor }) => floor.traps.push({ ...here, trapType: 'x', state: 'Discovered', dropsTo: null }),
    ],
    [
      'イベントB',
      ({ floor }) =>
        floor.repeatableEvents.push({
          ...here,
          ...{ definitionId: 'spring', effect: 'Other', warpDestinationId: null },
        }),
    ],
    ['目印', ({ dungeon }) => dungeon.markers.push({ depth: 1, ...here })],
    [
      'エレベーター',
      ({ dungeon }) =>
        dungeon.elevators.push({
          stops: [
            { position: { depth: 1, ...here }, conditionId: null },
            { position: { depth: 5, x: 2, y: 1 }, conditionId: null },
          ],
        }),
    ],
    [
      '拾った物',
      ({ floor }) =>
        floor.items.push({
          ...here,
          item: { id: 1500, definitionId: 'dagger', quantity: 1, curseKnown: false },
        }),
    ],
  ])('気になる物のマスで止まる: %s', (_name, edit) => {
    expect(xOf(run('Right', edit))).toBe(X)
  })
  test('拾ったキーアイテムのマスで止まる', () => {
    const scenario = scenarioWith({}, { goal: ['k1'] })
    const ran = run(
      'Right',
      ({ dungeon }) => {
        putKeyItem(dungeon, { depth: 1, ...here }, 'k1')
      },
      HALL,
      scenario,
    )
    expect(xOf(ran)).toBe(X)
    expect(ran.events).toEqual([{ type: 'KeyItemFound', keyItem: 'k1' }])
  })
  test('ドアのマスで止まる', () => {
    expect(xOf(run('Right', undefined, ['----------', '|<@.+...>|', '----------']))).toBe(4)
  })

  test.each<[string, (parts: Parts) => void]>([
    [
      '見つけていない罠があっても、教えないように止まらない',
      ({ floor }) => floor.traps.push({ ...here, trapType: 'x', state: 'Hidden', dropsTo: null }),
    ],
    [
      '開けた宝箱と、解除した罠',
      ({ floor }) => {
        floor.chests.push({ ...here, trap: null, opened: true, gold: 0, items: [] })
        floor.traps.push({ ...here, x: X + 1, trapType: 'x', state: 'Disarmed', dropsTo: null })
      },
    ],
  ])('止まらない: %s', (_name, edit) => {
    expect(xOf(run('Right', edit))).toBe(10)
  })

  test('新しくモンスターが見えたら止まる。初めから見えているモンスターでは止まらない', () => {
    const rows = [
      '------------',
      '|<@.......>|',
      '-----.------',
      '    |.|     ',
      '    |.|     ',
      '    ---     ',
    ]
    const scenario = scenarioWith({})
    scenario.letterMap = [
      { depth: 1, letter: 'a', formation: [{ monsterId: 'm1', min: 1, max: 1 }], fromRest: false },
    ]
    const monster =
      (x: number, y: number) =>
      ({ floor }: Parts) =>
        floor.monsters.push({
          ...{ id: 1600, x, y, letter: 'a', mode: 'IdleAsleep', friendly: false, boss: false },
          ...{ lostSightTurns: 0, dazed: false },
          groups: [
            { monsterId: 'm1', identified: false, members: [{ hp: 3, status: 'Asleep', silenced: false }] },
          ],
        })
    const hidden = run('Right', monster(5, 4), rows, scenario)
    expect(xOf(hidden)).toBeGreaterThan(2)
    expect(xOf(hidden)).toBeLessThanOrEqual(5)
    // 見えているモンスターの手前まで進む
    expect(xOf(run('Right', monster(8, 1), rows, scenario))).toBe(7)
  })
})
