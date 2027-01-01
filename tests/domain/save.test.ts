import { describe, expect, test } from 'vitest'
import { newGame } from '../../src/domain/game.ts'
import { DEFAULT_SETTINGS, fromSaveData, toSaveData } from '../../src/domain/save.ts'
import type { SaveData } from '../../src/generated/save-data.ts'
import validate from '../../src/generated/validate-save-data.js'
import { sampleSave } from '../schema/sample.ts'
import { withCommission } from './commissions.ts'
import { freeze, gameIn, tables, withPhase } from './games.ts'

describe('REQ-111, REQ-112, INV-21: 保存して読み込むと同じ状態に戻る', () => {
  test.each([
    ['Town', () => gameIn('Town')],
    ['Camp', () => gameIn('Camp')],
    ['依頼のある Town', () => withCommission('Completed', (g) => (g.guildTrust.reports.minor = 4))],
    ['始めたばかり', () => newGame([1, 2, 3, 4], tables)],
  ])('%s', (_name, create) => {
    const game = create()
    const json = JSON.stringify(toSaveData(freeze(game), DEFAULT_SETTINGS))
    const save = JSON.parse(json) as SaveData
    expect(validate(save), JSON.stringify(validate.errors)).toBe(true)
    expect(fromSaveData(save)).toEqual(game)
  })

  test('宝箱に化けたモンスターと、正体を現した組も、そのまま戻る', () => {
    const game = gameIn('Camp', ({ dungeon }) => {
      const floor = dungeon?.floors[0]
      const [party] = floor?.monsters ?? []
      if (!floor || !party) throw new Error('見本に、モンスターがいない')
      party.mimic = true
      floor.chests.push({ x: 1, y: 1, mimic: 'mimic', trap: null, opened: false, gold: 0, items: [] })
    })
    const save = JSON.parse(JSON.stringify(toSaveData(freeze(game), DEFAULT_SETTINGS))) as SaveData
    expect(validate(save), JSON.stringify(validate.errors)).toBe(true)
    expect(fromSaveData(save)).toEqual(game)
  })

  test('保存するのは、形式の版と設定とゲームの項目だけ', () => {
    expect(toSaveData(gameIn('Camp'), DEFAULT_SETTINGS)).toEqual(sampleSave())
  })
})

describe('REQ-113, INV-21: Town と Camp の入力待ちのほかでは保存できない', () => {
  test.each(['Exploration', 'Combat'] as const)('%s', (mode) => {
    expect(toSaveData(gameIn(mode), DEFAULT_SETTINGS)).toEqual({ type: 'Rejected', reason: 'WrongMode' })
  })
  test('処理の途中', () => {
    expect(toSaveData(withPhase(gameIn('Camp'), { kind: 'MonsterPhase' }), DEFAULT_SETTINGS)).toEqual({
      type: 'Rejected',
      reason: 'Busy',
    })
  })
})
