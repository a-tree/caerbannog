import { expect, test } from 'vitest'
import {
  chestTitle,
  chestWorkerItems,
  disarmerItems,
  hasArrived,
  destoItems,
  isAtLockedDoor,
  isAtTrap,
  shooterItems,
  unlockerItems,
  warpItems,
} from '../../src/ui/onSpot.ts'
import { missileLabel } from '../../src/ui/labels.ts'
import { missileOf } from '../../src/domain/shooting.ts'
import { addMember, gameIn, rules, tables } from '../domain/games.ts'
import { walkIn } from '../domain/walks.ts'

const standing = (depth: number, x: number, y: number) =>
  gameIn('Exploration', ({ party }) => (party.position = { depth, x, y }))

test('REQ-176: 別のマスか別の階に着いたときだけ、その場のメニューを出す', () => {
  const before = standing(1, 2, 1)
  expect(hasArrived(before, standing(1, 3, 1))).toBe(true)
  expect(hasArrived(before, standing(1, 2, 2))).toBe(true)
  expect(hasArrived(before, standing(2, 2, 1))).toBe(true)
  expect(hasArrived(before, standing(1, 2, 1))).toBe(false)
  expect(hasArrived(before, gameIn('Town'))).toBe(false)
})

test('REQ-161: 見送るを先頭に、目印と登録済みのワープ先を、消す対象とともに並べる', () => {
  const game = gameIn('Exploration', ({ dungeon, scenario }) => {
    if (!dungeon || !scenario) throw new Error('見本がおかしい')
    dungeon.markers = [
      { depth: 1, x: 1, y: 1 },
      { depth: 3, x: 2, y: 1 },
    ]
    scenario.warpDestinations = [
      { id: 'w1', definitionId: 'moon-altar', registered: true },
      { id: 'w2', definitionId: 'moon-altar', registered: false },
    ]
  })
  const items = warpItems(game, tables)
  expect(items.map(({ key }) => key)).toEqual(['q', '1', '2', '3'])
  expect(items.map(({ command }) => command)).toEqual([
    { type: 'DeclineWarp' },
    { type: 'RegisterWarp', replace: { kind: 'Marker', position: { depth: 1, x: 1, y: 1 } } },
    { type: 'RegisterWarp', replace: { kind: 'Marker', position: { depth: 3, x: 2, y: 1 } } },
    { type: 'RegisterWarp', replace: { kind: 'Warp', id: 'w1' } },
  ])
  expect(items[2]?.label).toContain('地下3階の 2, 1')
  expect(items[3]?.label).toContain('地下2階')
})

test('REQ-177: 開ける者を並び順に並べ、開けられない者には理由を付ける', () => {
  const game = gameIn('Exploration', (save) => {
    addMember(save, { class: 'Thief' })
  })
  const items = unlockerItems(game, 'Left', (command) =>
    command.type === 'UnlockDoor' && command.character === 2 ? null : 'CannotUnlock',
  )
  expect(items).toMatchObject([
    { key: '1', label: '魔法使いティム', disabled: expect.stringContaining('技能') as string },
    { key: '2', label: '2人目', command: { type: 'UnlockDoor', character: 2, direction: 'Left' } },
  ])
  expect(items[1]?.disabled).toBeUndefined()
})

test('REQ-59, 177: DESTO を唱える者を並び順に並べ、唱えられない者には理由を付ける', () => {
  const game = gameIn('Exploration', (save) => {
    addMember(save, { class: 'Mage' })
  })
  const items = destoItems(game, 'Left', (command) =>
    command.type === 'CastInField' && command.character === 2 ? null : 'SpellUnknown',
  )
  const command = { type: 'CastInField', character: 2, spell: 'desto', direction: 'Left' }
  expect(items).toMatchObject([
    { key: '1', disabled: expect.stringContaining('覚えていません') as string },
    { key: '2', label: '2人目', command },
  ])
  expect(items[1]?.disabled).toBeUndefined()
})

test('REQ-177: 通ろうとした施錠ドアの前にいる間だけ、メニューを出す', () => {
  /** x が 4 と 7 に、右へ続くドアがある */
  const at = (x: number, locked: readonly number[]) =>
    walkIn(['-----------', '|<>.+..+..|', '|@..|..|..|', '-----------'], ({ save, floor }) => {
      save.party.position = { depth: 1, x, y: 1 }
      floor.doors.forEach((door) => (door.locked = locked.includes(door.x)))
    }).game
  const attempt = { position: { depth: 1, x: 3, y: 1 }, direction: 'Right' } as const
  expect(isAtLockedDoor(at(3, [4, 7]), attempt)).toBe(true)
  expect(isAtLockedDoor(at(3, [7]), attempt)).toBe(false)
  // 開けて進んだ先で、同じ向きに別の施錠ドアがあっても、通ろうとするまで出さない
  expect(isAtLockedDoor(at(6, [7]), attempt)).toBe(false)
  expect(isAtLockedDoor(at(3, [4, 7]), null)).toBe(false)
})

test('REQ-57: 解除する者を並び順に並べ、行動可能でない者には理由を付ける', () => {
  const game = gameIn('Exploration', (save) => {
    addMember(save, { class: 'Thief' })
  })
  const items = disarmerItems(game, 'Here', (command) =>
    command.type === 'DisarmTrap' && command.character === 2 ? null : 'NotOk',
  )
  expect(items).toMatchObject([
    { key: '1', label: '魔法使いティム', disabled: expect.stringContaining('行動できない') as string },
    { key: '2', label: '2人目', command: { type: 'DisarmTrap', character: 2, target: 'Here' } },
  ])
  expect(items[1]?.disabled).toBeUndefined()
})

test('REQ-63: 撃つ者を並び順に出し、撃てない者は理由を示す', () => {
  const game = gameIn('Exploration', (save) => {
    const dart = { id: 900, definitionId: 'dart', quantity: 3, curseKnown: false }
    addMember(save, { inventory: [{ item: dart, equipped: true }] })
  })
  const items = shooterItems(
    game,
    (command) => (command.type === 'Shoot' && command.character === 2 ? null : 'NoLauncher'),
    (member) => {
      const missile = missileOf(member, { rules, tables })
      return typeof missile === 'string' ? undefined : missile
    },
    tables,
  )
  expect(items).toMatchObject([
    { id: '1', key: '1', disabled: expect.stringMatching(/弓.*投げられる武器/) as string },
    { id: '2', key: '2', label: '2人目（ダーツ × 3 を投げる。手元を離れる。射程 5 マス）' },
  ])
  expect(items[1]?.disabled).toBeUndefined()
})

test('REQ-269: 弓に毒を塗ってあれば、撃つ矢にも示す', () => {
  const labelWith = (coated: boolean) => {
    const bow = {
      id: 900,
      definitionId: 'long-bow',
      quantity: 1,
      curseKnown: false,
      ...(coated && { coated }),
    }
    const arrow = { id: 901, definitionId: 'arrow', quantity: 3, curseKnown: false }
    const game = gameIn('Exploration', (save) => {
      const inventory = [
        { item: bow, equipped: true },
        { item: arrow, equipped: false },
      ]
      Object.assign(save.roster[0] ?? {}, { inventory })
    })
    const [archer] = game.roster
    const missile = archer && missileOf(archer, { rules, tables })
    return missile && typeof missile !== 'string' ? missileLabel(missile, tables) : undefined
  }
  expect(labelWith(true)).toMatch(/^矢\(毒\) × 3 を撃つ/)
  expect(labelWith(false)).toMatch(/^矢 × 3 を撃つ/)
})

test('REQ-57: 選んだ罠が残っていて、動いていない間だけ、解除のメニューを出す', () => {
  const at = (x: number, state: 'Discovered' | 'Disarmed') =>
    walkIn(['-------', '|<>...|', '|@....|', '-------'], ({ save, floor }) => {
      save.party.position = { depth: 1, x, y: 1 }
      const trap = { trapType: 'bear-trap', state, dropsTo: null }
      floor.traps = [
        { ...trap, x: 4, y: 1 },
        { ...trap, x: 5, y: 1 },
      ]
    }).game
  const attempt = { position: { depth: 1, x: 3, y: 1 }, target: 'Right' } as const
  expect(isAtTrap(at(3, 'Discovered'), attempt)).toBe(true)
  expect(isAtTrap(at(3, 'Disarmed'), attempt)).toBe(false)
  expect(isAtTrap(at(4, 'Discovered'), attempt)).toBe(false)
  expect(isAtTrap(at(3, 'Discovered'), null)).toBe(false)
  expect(isAtTrap(gameIn('Town'), attempt)).toBe(false)
})

test('REQ-176: 宝箱を担当する者を並び順に並べ、行動可能でない者には理由を付ける', () => {
  const game = gameIn('Exploration', (save) => {
    addMember(save, { class: 'Thief' })
  })
  const items = chestWorkerItems(game, 'OpenChest', (command) =>
    command.type === 'OpenChest' && command.character === 2 ? null : 'NotOk',
  )
  expect(items).toMatchObject([
    { key: '1', label: '魔法使いティム', disabled: expect.stringContaining('行動できない') as string },
    { key: '2', label: '2人目', command: { type: 'OpenChest', character: 2 } },
  ])
  expect(items[1]?.disabled).toBeUndefined()
})

test('REQ-192: 見破った罠だけを、宝箱のメニューの見出しに示す', () => {
  const titleOf = (state: 'Hidden' | 'Discovered' | 'Safe') =>
    chestTitle(
      walkIn(['-----', '|<@>|', '-----'], ({ floor }) => {
        const empty = { x: 2, y: 1, opened: false, gold: 0, items: [] }
        floor.chests = [
          state === 'Safe'
            ? { ...empty, trap: null, foundSafe: true }
            : { ...empty, trap: { trapType: 'gas-bomb', state } },
        ]
      }).game,
      tables,
    )
  expect(titleOf('Discovered')).toContain('ガス爆弾')
  expect(titleOf('Safe')).toContain('罠: なし')
  expect(titleOf('Hidden')).toBe('宝箱: どうしますか？')
})

test('REQ-176, 215: 宝箱に CALFO を唱える者を並べる', () => {
  const game = gameIn('Exploration', (save) => {
    addMember(save, { class: 'Priest' })
  })
  const items = chestWorkerItems(game, 'Calfo', (command) =>
    command.type === 'CastInField' && command.character === 2 ? null : 'SpellUnknown',
  )
  expect(items).toMatchObject([
    { key: '1', disabled: expect.stringContaining('覚えていません') as string },
    { key: '2', command: { type: 'CastInField', character: 2, spell: 'calfo' } },
  ])
  expect(items[1]?.disabled).toBeUndefined()
})
