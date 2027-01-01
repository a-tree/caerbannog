import { describe, expect, test } from 'vitest'
import type { Commission } from '../../src/generated/save-data.ts'
import validate from '../../src/generated/validate-save-data.js'
import { toSaveData } from '../../src/domain/save.ts'
import { commissionOf, withCommission } from '../domain/commissions.ts'
import { character, sampleSave } from './sample.ts'

/** 正しいデータの一部を書き換えて検証する */
function validateWith(edit: (save: ReturnType<typeof sampleSave>) => unknown): boolean {
  const save = sampleSave()
  edit(save)
  return validate(save)
}
const first = (save: ReturnType<typeof sampleSave>) => {
  const c = save.game.roster[0]
  if (!c) throw new Error('見本に名簿がない')
  return c
}

/** 一部を壊した依頼 */
const offer = (edit: (commission: Partial<Commission>) => unknown = () => undefined): Commission => {
  const commission = commissionOf('old-tomb')
  edit(commission)
  return commission
}

describe('セーブデータのスキーマ', () => {
  test('REQ-112: 正しいデータを受け入れ、JSON にして戻しても変わらない', () => {
    const restored: unknown = JSON.parse(JSON.stringify(sampleSave()))
    expect(validate(restored), JSON.stringify(validate.errors)).toBe(true)
    expect(restored).toEqual(sampleSave())
  })

  test('REQ-111: 依頼の一覧、受けた依頼、報酬、報告の数を持つデータを受け入れる', () => {
    const save: unknown = toSaveData(withCommission('Completed'), { messageSeconds: 1 })
    expect(validate(save), JSON.stringify(validate.errors)).toBe(true)
  })

  test('REQ-165: シナリオのない、始めたばかりのゲームも受け入れる', () => {
    expect(
      validateWith((s) => {
        Object.assign(s.game, { mode: 'Town', roster: [], scenario: null, dungeon: null })
        s.game.party = { members: [], position: null, activeEffects: [] }
      }),
    ).toBe(true)
  })

  test.each([0, 10, null])('REQ-254: 表示時間 %j を受け入れる', (seconds) => {
    expect(validateWith((s) => (s.settings.messageSeconds = seconds))).toBe(true)
  })

  test.each<[string, (s: ReturnType<typeof sampleSave>) => unknown]>([
    ['REQ-114: 未対応の版', (s) => Object.assign(s, { formatVersion: 8 })],
    ['REQ-254: 設定の不足', (s) => Reflect.deleteProperty(s, 'settings')],
    ['REQ-254: 範囲の外の表示時間', (s) => (s.settings.messageSeconds = 11)],
    ['REQ-254: 負の表示時間', (s) => (s.settings.messageSeconds = -1)],
    ['REQ-254: 整数でない表示時間', (s) => (s.settings.messageSeconds = 0.5)],
    ['REQ-114: 項目の不足', (s) => Reflect.deleteProperty(s.game, 'turn')],
    ['REQ-114: 知らない項目', (s) => Object.assign(s.game, { extra: 1 })],
    ['INV-21: 移動中の状態', (s) => Object.assign(s.game, { mode: 'Exploration' })],
    [
      'INV-22: 戦闘だけの効果',
      (s) => Object.assign(s.game.party.activeEffects[0] ?? {}, { duration: 'CombatOnly' }),
    ],
    [
      'INV-01: 21人の名簿',
      (s) => (s.game.roster = Array.from({ length: 21 }, (_, i) => character(i + 1, `c${i}`))),
    ],
    ['INV-35: 4件の一覧', (s) => (s.game.commissionBoard = Array.from({ length: 4 }, () => offer()))],
    ['INV-36: 依頼の項目の不足', (s) => (s.game.commissionBoard = [offer((c) => delete c.clientId)])],
    ['負の報酬', (s) => (s.game.commissionBoard = [offer((c) => (c.reward = { gold: -1, items: [] }))])],
    ['知らない信頼の段階', (s) => Object.assign(s.game.guildTrust, { stage: 'Hero' })],
    [
      '依頼の格に、もう使わない行の印',
      (s) => (s.game.commissionBoard = [offer((c) => Object.assign(c, { rank: 'Retired' }))]),
    ],
    ['負の報告の数', (s) => (s.game.guildTrust.reports.minor = -1)],
    ['INV-02: 重複したパーティ', (s) => (s.game.party.members = [1, 1])],
    ['INV-03: 負の hp', (s) => (first(s).hp = -1)],
    ['INV-06: 負のお金', (s) => (first(s).gold = -1)],
    ['REQ-21: 17文字の名前', (s) => (first(s).name = 'あ'.repeat(17))],
    ['INV-07: 階のないシナリオ', (s) => Object.assign(s.game.scenario ?? {}, { floorCount: 0 })],
    ['INV-07: 11階のシナリオ', (s) => Object.assign(s.game.scenario ?? {}, { floorCount: 11 })],
    [
      'INV-27: 9個の目印',
      (s) => {
        if (s.game.dungeon)
          s.game.dungeon.markers = Array.from({ length: 9 }, (_, x) => ({ depth: 1, x, y: 1 }))
      },
    ],
    ['桁の大きすぎるお金', (s) => (first(s).gold = 1e300)],
    ['ID に使えない文字', (s) => first(s).knownSpells.push('__proto__')],
    [
      '判定が終わらなくなる数の通行条件',
      (s) => {
        const requires = ['k1']
        s.game.scenario?.conditions.push(
          ...Array.from({ length: 4 }, (_, i) => ({ id: `x${i}`, requires, achieved: false })),
        )
      },
    ],
  ])('%s を拒否する', (_, edit) => {
    expect(validateWith(edit)).toBe(false)
  })

  test.each([null, 1, 'x', [], {}])('REQ-114: セーブデータでない値 %j を拒否する', (value) => {
    expect(validate(value)).toBe(false)
  })
})
