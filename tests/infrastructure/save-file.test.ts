import { afterEach, expect, test, vi } from 'vitest'
import {
  downloadSave,
  MAX_FILE_BYTES,
  parseSaveFile,
  saveFileName,
} from '../../src/infrastructure/save-file.ts'
import { sampleSave } from '../schema/sample.ts'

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
  ['新しい版', JSON.stringify({ ...sampleSave(), formatVersion: 2 }), 'UnsupportedVersion'],
  // 版が違えば中身の形も違うはずなので、版の違いとして伝える
  ['中身の形も違う新しい版', '{"formatVersion":2}', 'UnsupportedVersion'],
  ['版がない', '{}', 'WrongFormat'],
  ['版が数でない', '{"formatVersion":"1"}', 'WrongFormat'],
  ['null', 'null', 'WrongFormat'],
  ['配列', '[]', 'WrongFormat'],
  ['項目の不足', '{"formatVersion":1}', 'WrongFormat'],
])('REQ-114: %s を拒否する', async (_name, text, problem) => {
  expect(await parseSaveFile(new File([text], 'save.json'))).toEqual(broken(problem))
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
