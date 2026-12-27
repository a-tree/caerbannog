import { expect, test } from 'vitest'
import { confirmRemoval, warpTargetItems } from '../../src/ui/warpMenu.ts'
import { gameIn, tables } from '../domain/games.ts'

const game = gameIn('Camp', ({ dungeon, scenario }) => {
  if (!dungeon || !scenario) throw new Error('見本がおかしい')
  dungeon.markers = [{ depth: 3, x: 2, y: 1 }]
  scenario.warpDestinations = [
    { id: 'w1', definitionId: 'moon-altar', registered: true },
    { id: 'w2', definitionId: 'moon-altar', registered: false },
  ]
})

test('REQ-97: 行き先は、目印、登録済みのワープ先の順に並べ、選べないものには理由を付ける', () => {
  const items = warpTargetItems(game, tables, ({ kind }) => (kind === 'Warp' ? 'UnsafeDestination' : null))
  expect(items).toMatchObject([
    { key: '1', label: '目印（地下3階の 2, 1）', target: { kind: 'Marker', position: { depth: 3 } } },
    { key: '2', target: { kind: 'Warp', id: 'w1' }, disabled: expect.stringContaining('街') as string },
  ])
  expect(items[0]?.disabled).toBeUndefined()
})

test('今いるマスの目印には、そう示す', () => {
  const position = { depth: 3, x: 2, y: 1 }
  const [marker] = warpTargetItems({ ...game, party: { ...game.party, position } }, tables)
  expect(marker?.label).toBe('目印（地下3階の 2, 1）（今いるマス）')
})

test('REQ-162: 消す前に、目印は戻らず、ワープ先は登録し直せることを示す', () => {
  const [marker, warp] = warpTargetItems(game, tables).map(({ target }) =>
    confirmRemoval(target, game, tables),
  )
  expect(marker).toContain('手元に戻りません')
  expect(warp).toContain('登録し直す')
})
