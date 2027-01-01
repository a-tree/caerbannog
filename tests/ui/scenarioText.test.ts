import { expect, test } from 'vitest'
import { scenarioLines } from '../../src/ui/scenarioText.ts'
import { commissionOf, withCommission } from '../domain/commissions.ts'
import { gameIn, tables } from '../domain/games.ts'

const linesOf = (...args: Parameters<typeof gameIn>) => scenarioLines(gameIn(...args), tables)

test('REQ-289: 起きたイベントを、名前で示す', () => {
  const textWith = (occurred: boolean) =>
    linesOf('Town', ({ scenario }) => {
      scenario?.events.forEach((event) => (event.occurred = occurred))
    })
  expect(textWith(true)).toContain('起きたイベント: old-hermitの名前')
  expect(textWith(false)).toContain('起きたイベント: なし')
})
test('依頼者と報酬を示す。ギルドができる前に始めて、まだ決まっていなければ示さない', () => {
  const text = scenarioLines(withCommission('Active'), tables).join()
  expect(text).toContain('依頼者: captive-princess-guardの名前')
  expect(text).toContain('報酬: 100 G')
  expect(linesOf('Camp').join()).not.toMatch(/依頼者|報酬/)
})
test('始める前は、そのことだけを示す', () => {
  expect(scenarioLines({ ...gameIn('Town'), scenario: null, dungeon: null }, tables)).toHaveLength(1)
})
test('目的、進み具合、階数を示し、見つけていない条件とワープ先は明かさない', () => {
  const lines = linesOf('Town', ({ dungeon, scenario }) => {
    if (scenario) scenario.goal.requires = []
    dungeon?.floors.forEach((floor) => (floor.explored = floor.explored.map((row) => '0'.repeat(row.length))))
  })
  expect(lines[0]).toContain('姫を助ける（進行中）')
  expect(lines[2]).toContain('地下5階')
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
  expect(text).toContain('目的を果たすのに必要なもの: 青銅の鍵（済み）、old-hermitの名前（イベント）')
  expect(text).toContain('キーアイテム: 青銅の鍵')
  expect(text).toContain('通行条件1: 青銅の鍵（済み） → 通れる')
  expect(text).toContain('月の祭壇（地下2階）')
})
test('REQ-167: 揃ったが、まだその場所に着いていない条件は、行けば通れると分かる', () => {
  const textWith = (state: 'NotFound' | 'Held') =>
    linesOf('Camp', ({ scenario, dungeon }) => {
      const stairs = dungeon?.floors[0]?.stairs.find(({ direction }) => direction === 'Down')
      if (!scenario || !dungeon || !stairs) throw new Error('見本がおかしい')
      stairs.conditionId = 'c1'
      dungeon.floors.forEach(
        (floor) => (floor.explored = floor.explored.map((row) => '1'.repeat(row.length))),
      )
      scenario.keyItems.forEach((item) => (item.state = state))
    }).join('\n')
  expect(textWith('Held')).toContain('その場所へ行けば通れる')
  expect(textWith('NotFound')).toContain('通行条件1: 青銅の鍵')
  expect(textWith('NotFound')).not.toContain('通れる')
})
test('手に入れた宝を示す。まだなら示さない', () => {
  const textWith = (taken: boolean) =>
    linesOf('Town', ({ scenario }) => {
      if (scenario) scenario.goal.treasure = { definitionId: 'temple-relic', taken }
    }).join('\n')
  expect(textWith(true)).toContain('手に入れた宝: 寺院の秘宝')
  expect(textWith(false)).not.toContain('寺院の秘宝')
})
test('REQ-289: 集めた数を示す', () => {
  const lines = scenarioLines(
    withCommission('Active', ({ scenario }) => {
      if (!scenario) throw new Error('見本にシナリオがない')
      scenario.goal = { ...scenario.goal, definitionId: 'herbs', boss: null, requires: [] }
      scenario.commission = commissionOf('herbs', { collection: { definitionId: 'herb', count: 3 } })
      scenario.collectionItems = [true, true, false].map((taken, i) => ({
        ...{ id: `i${i + 1}`, definitionId: 'herb', taken },
      }))
    }),
    tables,
  )
  expect(lines).toContain('薬草を3本')
  expect(lines).toContain('集めた品: 薬草 2/3')
})
test('REQ-283, 289: 標的の名前を示す。階が1つだけなら、そう示す', () => {
  const formation = [{ monsterId: 'orc', min: 1, max: 2 }]
  const lines = scenarioLines(
    withCommission('Active', ({ scenario }) => {
      if (!scenario) throw new Error('見本にシナリオがない')
      const target = { monsterId: 'orc', letter: 'q', defeated: false }
      scenario.goal = { ...scenario.goal, definitionId: 'pests', boss: null, target, requires: [] }
      scenario.commission = commissionOf('pests', { target: { formation, isLarge: false } })
      scenario.floorCount = 1
    }),
    tables,
  )
  expect(lines[0]).toBe('目的: オークの退治（進行中）')
  expect(lines).toContain('オークを全て')
  expect(lines).toContain('階数: 地下1階だけ')
})
