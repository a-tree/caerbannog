import { expect, test } from 'vitest'
import { freeCells } from '../../src/domain/vacancy.ts'
import { digPit, draw, floorAt } from './dungeons.ts'

test('REQ-176: 物のあるマスと、目的の場所、ワープ先、エレベーター、落ちる先を除いた、部屋の床を返す', () => {
  const { dungeon, at } = draw(
    ['-------', '|<P..>+#', '-------'].map((row) => row.padEnd(8)),
    ['-------', '|<GLEX|', '|.....|', '-------'],
  )
  digPit(dungeon, at('P'), at('L'))
  dungeon.elevators.push({ stops: [{ position: at('E'), conditionId: null }] })
  dungeon.warpPoints.push({ warpDestinationId: 'w1', position: at('X') })
  expect(freeCells(dungeon, floorAt(dungeon, at('P')))).toEqual([
    { x: 3, y: 1 },
    { x: 4, y: 1 },
  ])
  expect(freeCells(dungeon, floorAt(dungeon, at('L')))).toEqual([1, 2, 3, 4, 5].map((x) => ({ x, y: 2 })))
})
