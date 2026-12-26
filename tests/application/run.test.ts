import { describe, expect, test } from 'vitest'
import { createSession } from '../../src/application/session.ts'
import type { Direction } from '../../src/domain/cells.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { digPit, emptyFloor, putEvent, putKeyItem, scenarioWith } from '../domain/dungeons.ts'
import { addMember, rules, tables } from '../domain/games.ts'
import { monster, scenarioWithMonsters, walkIn, type Parts } from '../domain/walks.ts'

// REQ-36: 大文字の移動。1歩ずつ進め、止まるかどうかは domain に聞く

const HALL = ['------------', '|<@.......>|', '|..........|', '------------']

/** 動かない敵を置けるように、麻痺が解けない規則で歩く */
function run(direction: Direction, edit?: (parts: Parts) => void, rows = HALL, scenario = scenarioWith({})) {
  const { game } = walkIn(rows, edit, { scenario })
  const session = createSession(
    {
      newRngState: () => [1, 2, 3, 4],
      download: () => undefined,
      parse: () => Promise.reject(new Error('使わない')),
    },
    { rules: { ...rules, wakePercent: { ...rules.wakePercent, paralyzedPerLevel: 0 } }, tables },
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
      ({ floor }) => floor.traps.push({ ...here, trapType: 'arrow', state: 'Discovered', dropsTo: null }),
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
  test('REQ-177: 歩いた先で施錠ドアに当たったら、手前で止まり、止まった理由を返す', () => {
    const lockUp = ({ floor }: Parts) => {
      floor.doors.forEach((door) => (door.locked = true))
    }
    const ran = run('Right', lockUp, ['----------', '|<@..+..>|', '----------'])
    expect(ran.result).toEqual({ type: 'Accepted', stoppedBy: 'DoorLocked' })
    expect(xOf(ran)).toBe(4)
    expect(ran.after?.turn).toBe(ran.before.turn + 2)
  })
  test('REQ-94: 効果が切れたら止まる', () => {
    const ran = run('Right', ({ save }) => {
      save.party.activeEffects = [{ spell: 'milwa', duration: 'LongTurns', remainingTurns: 4 }]
    })
    expect(xOf(ran)).toBe(6)
    expect(ran.events).toEqual([{ type: 'EffectEnded', spell: 'milwa' }])
  })
  test('ドアのマスで止まる', () => {
    expect(xOf(run('Right', undefined, ['----------', '|<@.+...>|', '----------']))).toBe(4)
  })

  test.each<[string, (parts: Parts) => void]>([
    [
      '見つけていない罠があっても、教えないように止まらない',
      ({ floor, save }) => {
        // 作動させないように、浮いておく（REQ-56）
        save.party.activeEffects = [{ spell: 'litofeit', duration: 'WholeExpedition', remainingTurns: null }]
        floor.traps.push({ ...here, trapType: 'arrow', state: 'Hidden', dropsTo: null })
      },
    ],
    [
      '開けた宝箱と、解除した罠',
      ({ floor }) => {
        floor.chests.push({ ...here, trap: null, opened: true, gold: 0, items: [] })
        floor.traps.push({ ...here, x: X + 1, trapType: 'arrow', state: 'Disarmed', dropsTo: null })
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
    const scenario = scenarioWithMonsters()
    const place =
      (x: number, y: number) =>
      ({ floor }: Parts) => {
        // 目覚めても、動かず、気づかない相手にする
        const members = [{ hp: 3, status: 'Paralyzed' as const, silenced: false }]
        floor.monsters.push({
          ...monster(1600, x, y),
          friendly: true,
          groups: [{ monsterId: 'm1', identified: false, members }],
        })
      }
    const hidden = run('Right', place(5, 4), rows, scenario)
    expect(xOf(hidden)).toBeGreaterThan(2)
    expect(xOf(hidden)).toBeLessThanOrEqual(5)
    // 見えているモンスターの手前まで進む
    expect(xOf(run('Right', place(8, 1), rows, scenario))).toBe(7)
  })

  test('見えているモンスターに気づかれたら止まる', () => {
    const rows = ['------------', '|<@.......>|', '|..........|', '------------']
    const watcher = ({ floor }: Parts) => {
      const members = [{ hp: 3, status: 'Ok' as const, silenced: false }]
      floor.monsters.push({
        ...{ ...monster(1600, 10, 2), mode: 'IdleWandering' },
        groups: [{ monsterId: 'm1', identified: false, members }],
      })
    }
    const ran = run('Right', watcher, rows, scenarioWithMonsters())
    expect(ran.events.at(-1)).toEqual({ type: 'Noticed' })
    expect(xOf(ran)).toBeLessThan(9)
  })

  test('REQ-172: 眠っている仲間が目覚めても止まらない', () => {
    // 長く歩けば、決まった乱数でも途中で必ず目覚める
    const rows = ['-'.repeat(60), `|<@${'.'.repeat(55)}>|`, '-'.repeat(60)]
    const ran = run(
      'Right',
      ({ save }) => {
        addMember(save, { status: 'Asleep' })
      },
      rows,
    )
    expect(ran.events).toEqual([{ type: 'WokeUp', character: 2 }])
    expect(xOf(ran)).toBe(58)
  })
})

describe('REQ-26, 44: 街への帰還', () => {
  const HOME = ['-------', '|<..W>|', '|@....|', '-------']
  test('大文字の移動は、街に戻ったところで終わる。形状は、本物の生成で作り直される', () => {
    const ran = run('Right', ({ save }) => (save.party.position = { depth: 1, x: 2, y: 1 }), HOME)
    expect(ran.after).toMatchObject({ mode: 'Town', phase: { kind: 'Input' } })
    expect(ran.after?.turn).toBe(ran.before.turn + 2)
    expect(ran.after?.dungeon?.floors).toHaveLength(5)
    expect(ran.after?.dungeon?.floors[0]).toMatchObject({ width: rules.floor.width })
    expect(ran.after?.rngState).not.toEqual(ran.before.rngState)
    expect(ran.after && findViolations(ran.after, { rules, tables })).toEqual([])
  })
})

describe('REQ-36: 罠やイベントが起きたら、先に進めても止まる', () => {
  test('落とし穴', () => {
    const ran = run('Right', ({ dungeon }) => {
      const [, second] = dungeon.floors
      if (!second) throw new Error('2階がない')
      // 落ちた先の右に、まだ歩ける床がある
      dungeon.floors[1] = {
        ...emptyFloor(2, ['--------', '|......|', '--------']),
        stairs: second.stairs,
      }
      digPit(dungeon, { depth: 1, x: 5, y: 1 }, { depth: 2, x: 3, y: 1 })
    })
    expect(ran.after?.party.position).toEqual({ depth: 2, x: 3, y: 1 })
    expect(ran.after?.phase).toEqual({ kind: 'Input' })
  })
  test('仲間の死亡。毒で HP が減るだけでは止まらない', () => {
    const steps = 3
    const ran = run('Right', ({ save, first }) => {
      Object.assign(first, { hp: steps * rules.combat.poisonDamage, maxHp: 99, poisoned: true })
      addMember(save, {})
    })
    expect(xOf(ran)).toBe(2 + steps)
    expect(ran.events).toEqual([{ type: 'Died', character: 1 }])
  })
  test('イベントA', () => {
    const scenario = scenarioWith({}, { goal: ['e1'] })
    const place = ({ dungeon }: Parts) => {
      putEvent(dungeon, { depth: 1, x: 5, y: 1 }, 'e1')
    }
    expect(xOf(run('Right', place, HALL, scenario))).toBe(5)
  })
})

test('REQ-36: 見えているモンスターの手前で止まり、攻撃しない。1歩目からなら戦闘になる', () => {
  const at = (x: number) => (parts: Parts) => {
    // 動けない敵なので、近づいてこない
    const members = [{ hp: 3, status: 'Paralyzed' as const, silenced: false }]
    const groups = [{ monsterId: 'm1', identified: false, members }]
    parts.floor.monsters = [{ ...monster(1600, x, 1), mode: 'Hostile', groups }]
  }
  const ran = run('Right', at(7), HALL, scenarioWithMonsters())
  expect(ran.after?.mode).toBe('Exploration')
  expect(ran.after?.party.position?.x).toBe(6)
  expect(run('Right', at(3), HALL, scenarioWithMonsters()).after?.mode).toBe('Combat')
})
