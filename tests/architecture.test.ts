import { ESLint } from 'eslint'
import { expect, test } from 'vitest'

// 層の境界（docs/design/architecture.md）が、eslint.config.js で実際に守られることを確かめる

const eslint = new ESLint({
  // 仮のファイルを調べるので、型情報を使う規則は外す
  overrideConfig: { languageOptions: { parserOptions: { projectService: false } } },
  ruleFilter: ({ ruleId }) => ruleId.startsWith('no-restricted-'),
})
async function violations(filePath: string, code: string): Promise<(string | null)[]> {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? []).map((m) => m.ruleId ?? m.message)
}

test.each([
  ['src/domain/x.ts', "import '../application/y.ts'"],
  ['src/domain/x.ts', "import '../../ui/y.ts'"],
  ['src/domain/x.ts', "import 'react'"],
  ['src/application/x.ts', "import '../infrastructure/y.ts'"],
  ['src/infrastructure/x.ts', "import '../ui/y.ts'"],
  ['src/ui/x.tsx', "import '../infrastructure/y.ts'"],
])('%s で %s を禁止する', async (file, code) => {
  expect(await violations(file, code)).toEqual(['no-restricted-imports'])
})

test.each([
  ['src/domain/x.ts', "import '../generated/save-data.ts'"],
  ['src/application/x.ts', "import '../domain/y.ts'"],
  ['src/infrastructure/x.ts', "import '../application/y.ts'"],
  ['src/ui/x.tsx', "import '../application/y.ts'"],
])('%s で %s を許す', async (file, code) => {
  expect(await violations(file, code)).toEqual([])
})

test('src/domain で Math.random と Date を禁止する', async () => {
  expect(await violations('src/domain/x.ts', 'export const a = Math.random()')).toEqual([
    'no-restricted-properties',
  ])
  expect(await violations('src/domain/x.ts', 'export const a = new Date()')).toEqual([
    'no-restricted-globals',
  ])
})
