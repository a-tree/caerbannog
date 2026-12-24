import { expect, test } from 'vitest'
import { scenarioLines } from '../../src/ui/scenarioText.ts'
import { gameIn, tables } from '../domain/games.ts'

const linesOf = (...args: Parameters<typeof gameIn>) => scenarioLines(gameIn(...args), tables)

test('始める前は、そのことだけを示す', () => {
  expect(scenarioLines({ ...gameIn('Town'), scenario: null, dungeon: null }, tables)).toHaveLength(1)
})
test('目的、進み具合、階数を示し、見つけていない条件とワープ先は明かさない', () => {
  const lines = linesOf('Town', ({ dungeon, scenario }) => {
    if (scenario) scenario.goal.requires = []
    dungeon?.floors.forEach((floor) => (floor.explored = floor.explored.map((row) => '0'.repeat(row.length))))
  })
  expect(lines[0]).toContain('囚われた姫を助ける（進行中）')
  expect(lines[1]).toContain('地下5階')
  expect(lines.join()).not.toMatch(/通行条件|月の祭壇|青銅の鍵/)
})
test('手に入れた品、達成した条件、登録したワープ先、目的に必要なものを示す', () => {
  const text = linesOf('Town', ({ scenario }) => {
    if (!scenario) throw new Error('見本にシナリオがない')
    scenario.goal.requires = ['k1', 'e1']
    scenario.keyItems.forEach((item) => (item.state = 'Used'))
    scenario.conditions.forEach((condition) => (condition.achieved = true))
    scenario.warpDestinations.forEach((warp) => (warp.registered = true))
  }).join('\n')
  expect(text).toContain('目的を果たすのに必要なもの: 青銅の鍵（済み）、洞窟の隠者')
  expect(text).toContain('キーアイテム: 青銅の鍵')
  expect(text).toContain('通行条件1: 青銅の鍵（済み） → 通れる')
  expect(text).toContain('月の祭壇（地下2階）')
})
