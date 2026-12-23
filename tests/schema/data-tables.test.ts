import { readdir, readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { expect, test } from 'vitest'

// 全てのデータ表が、同じ名前のスキーマに合うことを確かめる（docs/design/data-tables.md）

const files = (await readdir('src/data')).filter((name) => name.endsWith('.json'))

test('データ表がある', () => {
  expect(files).not.toEqual([])
})

test.each(files)('%s がスキーマに合う', async (file) => {
  const module = (await import(`../../src/generated/validate-${basename(file, '.json')}.js`)) as {
    default: { (data: unknown): boolean; errors?: unknown }
  }
  const valid = module.default(JSON.parse(await readFile(`src/data/${file}`, 'utf8')))
  expect(valid, JSON.stringify(module.default.errors)).toBe(true)
})
