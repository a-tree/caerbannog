import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  downloadSave,
  MAX_FILE_BYTES,
  parseSaveFile,
  saveFileName,
} from '../../src/infrastructure/save-file.ts'
import type { Commission, SaveData, Scenario } from '../../src/generated/save-data.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { data } from '../domain/games.ts'
import { giveCommission } from '../domain/commissions.ts'
import { sampleSave, trustOf } from '../schema/sample.ts'

const broken = (problem: string) => ({ type: 'Broken', problem })

test('REQ-112: 正しいファイルを読む', async () => {
  const file = new File([JSON.stringify(sampleSave())], 'save.json')
  expect(await parseSaveFile(file)).toEqual({ type: 'Parsed', save: sampleSave() })
})

test('REQ-114: 大きすぎるファイルは、中身を読まずに拒否する', async () => {
  const text = vi.fn(() => Promise.resolve('{}'))
  expect(await parseSaveFile({ size: MAX_FILE_BYTES + 1, text })).toEqual(broken('TooLarge'))
  expect(text).not.toHaveBeenCalled()
})

test.each([
  ['空', '', 'NotJson'],
  ['途中で切れた JSON', JSON.stringify(sampleSave()).slice(0, -10), 'NotJson'],
  ['新しい版', JSON.stringify({ ...sampleSave(), formatVersion: 8 }), 'UnsupportedVersion'],
  // 版が違えば中身の形も違うはずなので、版の違いとして伝える
  ['中身の形も違う新しい版', '{"formatVersion":8}', 'UnsupportedVersion'],
  ['版がない', '{}', 'WrongFormat'],
  ['古すぎる版', '{"formatVersion":0}', 'UnsupportedVersion'],
  ['版が数でない', '{"formatVersion":"1"}', 'WrongFormat'],
  ['null', 'null', 'WrongFormat'],
  ['配列', '[]', 'WrongFormat'],
  ['項目の不足', '{"formatVersion":6}', 'WrongFormat'],
  ['版5の、項目の不足', '{"formatVersion":5}', 'WrongFormat'],
  [
    '版5の、形の違う形状',
    '{"formatVersion":5,"game":{"dungeon":{"floors":[1]},"scenario":{"goal":1}}}',
    'WrongFormat',
  ],
  ['版4の、項目の不足', '{"formatVersion":4}', 'WrongFormat'],
  ['版4の、形の違うシナリオ', '{"formatVersion":4,"game":{"scenario":1}}', 'WrongFormat'],
  ['版3の、項目の不足', '{"formatVersion":3}', 'WrongFormat'],
  ['版3の、形の違う名簿', '{"formatVersion":3,"game":{"roster":[null,1]}}', 'WrongFormat'],
  ['版2の、項目の不足', '{"formatVersion":2}', 'WrongFormat'],
  ['版1の、項目の不足', '{"formatVersion":1}', 'WrongFormat'],
  ['版1の、形の違う中身', '{"formatVersion":1,"game":{"scenario":{"letterMap":[null,1]}}}', 'WrongFormat'],
])('REQ-114: %s を拒否する', async (_name, text, problem) => {
  expect(await parseSaveFile(new File([text], 'save.json'))).toEqual(broken(problem))
})

const fileOf = (save: unknown) => new File([JSON.stringify(save)], 'save.json')

const without = <T extends object, K extends keyof T>(row: T, ...keys: K[]): Omit<T, K> => {
  const rest = { ...row }
  for (const key of keys) Reflect.deleteProperty(rest, key)
  return rest
}
/** 版6までの形。信頼の段階と、依頼の格がなかった */
function beforeTrust({ game }: SaveData) {
  const { scenario, commissionBoard, guildTrust, ...rest } = game
  const { stage, reports, solvedOmens } = guildTrust
  const { minor, ...others } = reports
  expect([stage, solvedOmens, ...Object.values(others)]).toEqual(['Newcomer', [], 0, 0, 0, 0])
  const unranked = (row: Commission) => without(row, 'rank')
  return {
    ...rest,
    guildTrust: { reports: minor },
    commissionBoard: commissionBoard.map(unranked),
    scenario: scenario && { ...scenario, commission: scenario.commission && unranked(scenario.commission) },
  }
}
const beforeCaps = (row: Omit<Commission, 'rank'>) => without(row, 'capsStrength', 'collection', 'target')
/** 版5までの形。小さな依頼と、収集品と標的がなかった */
function beforeMinors(save: SaveData) {
  const { scenario, dungeon, commissionBoard, ...rest } = beforeTrust(save)
  return {
    ...rest,
    commissionBoard: commissionBoard.map(beforeCaps),
    dungeon: dungeon && { ...dungeon, floors: dungeon.floors.map((f) => without(f, 'collectionItems')) },
    scenario: scenario && {
      ...without(scenario, 'collectionItems'),
      commission: scenario.commission && beforeCaps(scenario.commission),
      goal: without(scenario.goal, 'target'),
    },
  }
}
/** 版4までの形。冒険者ギルドがなかった */
function beforeGuild(save: SaveData) {
  const { commissionBoard, guildTrust, scenario, ...rest } = beforeMinors(save)
  expect([commissionBoard, guildTrust]).toEqual([[], { reports: 0 }])
  if (!scenario) return { ...rest, scenario }
  const { commission, honors, ...old } = scenario
  expect([commission, honors]).toEqual([null, true])
  return { ...rest, scenario: old }
}
describe('ギルドのない版4のファイル（古いセーブデータの扱い）', () => {
  const load = (save: SaveData) =>
    parseSaveFile(fileOf({ ...save, formatVersion: 4, game: beforeGuild(save) }))
  test.each(['Active', 'GoalMet', 'Abandoned'] as const)(
    '%s のシナリオは、そのまま続ける',
    async (status) => {
      const save = sampleSave()
      if (save.game.scenario) save.game.scenario.status = status
      expect(await load(save)).toEqual({ type: 'Parsed', save })
    },
  )
  test('REQ-143: Completed は、報告済みとして読む', async () => {
    const save = sampleSave()
    const { scenario } = save.game
    if (!scenario) throw new Error('見本にシナリオがない')
    scenario.status = 'Completed'
    const old = structuredClone(save)
    scenario.status = 'Reported'
    expect(await load(old)).toEqual({ type: 'Parsed', save })
  })
  test('シナリオがなければ、依頼を受けていない', async () => {
    const save = sampleSave()
    Object.assign(save.game, { mode: 'Town', scenario: null, dungeon: null })
    expect(await load(save)).toEqual({ type: 'Parsed', save })
  })
})
test('版1〜3の Completed も、報告済みとして読む', async () => {
  const save = sampleSave()
  const { scenario } = save.game
  if (!scenario) throw new Error('見本にシナリオがない')
  scenario.status = 'Completed'
  const game = withoutHonors(save)
  const files = [
    firstVersion(save),
    { formatVersion: 2, game },
    { formatVersion: 3, settings: save.settings, game },
  ]
  scenario.status = 'Reported'
  for (const old of files) expect(await parseSaveFile(fileOf(old))).toEqual({ type: 'Parsed', save })
})
describe('信頼の段階のない版6のファイル（古いセーブデータの扱い）', () => {
  const load = (save: SaveData) =>
    parseSaveFile(fileOf({ ...save, formatVersion: 6, game: beforeTrust(save) }))
  test.each(['Active', 'GoalMet', 'Completed', 'Reported', 'Abandoned'] as const)(
    '%s の依頼は、状態も中身も報酬も変えずに続け、格を持たない。報告した数は、小さな依頼として引き継ぐ',
    async (status) => {
      for (const [capsStrength, honors] of [
        [true, true],
        [true, false],
        [false, true],
      ] as const) {
        const save = sampleSave()
        giveCommission(save.game)
        const { scenario } = save.game
        if (!scenario?.commission) throw new Error('見本に依頼がない')
        scenario.status = status
        Object.assign(scenario.commission, { rank: null, capsStrength })
        // 受けたときに決めた、称号を得られるかは変わらない
        scenario.honors = honors
        save.game.guildTrust = trustOf('Newcomer', { minor: 7 })
        const old = structuredClone(save)
        save.game.commissionBoard = []
        expect(await load(old)).toEqual({ type: 'Parsed', save })
      }
    },
  )
})
describe('小さな依頼のない版5のファイル', () => {
  const load = (save: SaveData) =>
    parseSaveFile(fileOf({ ...save, formatVersion: 5, game: beforeMinors(save) }))
  /** 依頼を受けているデータ。status のほかは、どの状態でも同じ */
  const taken = (status: Scenario['status']) => {
    const save = sampleSave()
    giveCommission(save.game)
    save.game.guildTrust = trustOf('Newcomer', { minor: 4 })
    const { scenario } = save.game
    if (scenario?.commission) scenario.commission.rank = null
    if (scenario) scenario.status = status
    return save
  }
  test.each(['Active', 'Completed', 'Reported', 'Abandoned'] as const)(
    '%s の依頼は、中身も報酬も変えずに続け、上限で止めない。一覧は、ギルドを開いたときに作り直す',
    async (status) => {
      const save = taken(status)
      const old = structuredClone(save)
      save.game.commissionBoard = []
      expect(save.game.scenario?.commission).toMatchObject({ capsStrength: false, collection: null })
      const loaded = await load(old)
      expect(loaded).toEqual({ type: 'Parsed', save })
      // 読み込みで拒否されない
      const game = { ...save.game, phase: { kind: 'Input' as const } }
      expect(findViolations(game as never, data).map(({ rule }) => rule)).not.toContain('INV-35')
    },
  )
  test('依頼の中身が決まっていないものと、シナリオのないものも読む', async () => {
    const undecided = sampleSave()
    expect(await load(undecided)).toEqual({ type: 'Parsed', save: undecided })
    const none = sampleSave()
    Object.assign(none.game, { mode: 'Town', scenario: null, dungeon: null })
    expect(await load(none)).toEqual({ type: 'Parsed', save: none })
  })
})

/** 版3までの形。称号がなかった */
function withoutHonors(save: SaveData) {
  const game = beforeGuild(save)
  const roster = game.roster.map((c) => {
    const old: Partial<typeof c> = { ...c }
    delete old.honored
    return old
  })
  return { ...game, roster }
}
test('REQ-256: 称号のない版3のファイルは、誰も持っていないものとして読む', async () => {
  const save = sampleSave()
  const old = { ...save, formatVersion: 3, game: withoutHonors(save) }
  const file = new File([JSON.stringify(old)], 'save.json')
  expect(await parseSaveFile(file)).toEqual({ type: 'Parsed', save })
})

/** 版1の形。続けて休憩した回数があり、強い徘徊者の印が fromRest だった */
function firstVersion(save: SaveData) {
  const { scenario } = beforeGuild(save)
  const letterMap = scenario?.letterMap.map(({ strongWanderer, ...row }) => ({
    ...row,
    fromRest: strongWanderer,
  }))
  return {
    formatVersion: 1,
    game: { ...withoutHonors(save), consecutiveRests: 3, scenario: scenario && { ...scenario, letterMap } },
  }
}
test('REQ-112: 版1のファイルを、今の形に直して読む。休憩で現れるはずだった編成は除く', async () => {
  const save = sampleSave()
  const [row] = save.game.scenario?.letterMap ?? []
  if (!row) throw new Error('見本に編成がない')
  const old = firstVersion(save)
  old.game.scenario?.letterMap?.push({ ...row, letter: 'z', fromRest: true })
  const file = new File([JSON.stringify(old)], 'save.json')
  expect(await parseSaveFile(file)).toEqual({ type: 'Parsed', save })
})
test('REQ-114: 版1で、編成の項目が欠けたファイルを拒否する', async () => {
  const save = firstVersion(sampleSave())
  save.game.scenario?.letterMap?.forEach((row) => Reflect.deleteProperty(row, 'fromRest'))
  const file = new File([JSON.stringify(save)], 'save.json')
  expect(await parseSaveFile(file)).toEqual(broken('WrongFormat'))
})
test('REQ-112: シナリオのない版1のファイルも読む', async () => {
  const save = sampleSave()
  Object.assign(save.game, { scenario: null, dungeon: null })
  const file = new File([JSON.stringify(firstVersion(save))], 'save.json')
  expect(await parseSaveFile(file)).toEqual({ type: 'Parsed', save })
})

test('REQ-254: 設定のない版2のファイルは、表示時間を1秒として読む', async () => {
  const save = sampleSave()
  const file = new File([JSON.stringify({ formatVersion: 2, game: withoutHonors(save) })], 'save.json')
  expect(await parseSaveFile(file)).toEqual({
    type: 'Parsed',
    save: { ...save, settings: { messageSeconds: 1 } },
  })
})

test('REQ-111: ファイル名に日時を入れ、名前の順が古い順になる', () => {
  expect(saveFileName(new Date(2026, 0, 2, 3, 4, 5))).toBe('caerbannog-20260102-030405.json')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

test('REQ-111: JSON のファイルをダウンロードさせ、URL を後で解放する', async () => {
  vi.useFakeTimers()
  const link = { href: '', download: '', click: vi.fn() }
  vi.stubGlobal('document', { createElement: () => link })
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined)
  link.click.mockImplementation(() => {
    expect(link).toMatchObject({
      href: 'blob:x',
      download: expect.stringMatching(/^caerbannog-.*\.json$/) as string,
    })
    expect(revoke).not.toHaveBeenCalled()
  })

  downloadSave(sampleSave())
  expect(link.click).toHaveBeenCalledTimes(1)
  expect(await parseSaveFile(create.mock.calls[0]?.[0] as Blob)).toEqual({
    type: 'Parsed',
    save: sampleSave(),
  })
  vi.runAllTimers()
  expect(revoke).toHaveBeenCalledWith('blob:x')
})
