import { expect, test } from 'vitest'
import { hasArrived, unlockerItems, warpItems } from '../../src/ui/onSpot.ts'
import { addMember, gameIn, tables } from '../domain/games.ts'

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
