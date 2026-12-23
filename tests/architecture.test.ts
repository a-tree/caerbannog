import { ESLint } from 'eslint'
import { expect, test } from 'vitest'

// 層の境界（docs/design/architecture.md）が、eslint.config.js で実際に守られることを確かめる

const LAYER = 'caerbannog/layer-imports'
const eslint = new ESLint({
  // 仮のファイルを調べるので、型情報を使う規則は外す
  overrideConfig: { languageOptions: { parserOptions: { projectService: false } } },
  ruleFilter: ({ ruleId }) => ruleId === LAYER || ruleId.startsWith('no-restricted-'),
})
async function violations(filePath: string, code: string): Promise<(string | null)[]> {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? []).map((m) => m.ruleId ?? m.message)
}

test.each([
  ['src/domain/x.ts', "import '../application/y.ts'"],
  ['src/domain/a/x.ts', "import '../../ui/y.ts'"],
  ['src/domain/x.ts', "export { u } from '../ui'"],
  ['src/domain/x.ts', "export * from '../ui'"],
  ['src/domain/x.ts', "void import('../ui/index.ts')"],
  ['src/domain/x.ts', "export type T = import('../ui/y.ts').T"],
  ['src/domain/x.ts', 'export const f = (p: string) => import(p)'],
  ['src/domain/x.ts', "import '../data/rules.json'"],
  ['src/domain/x.ts', "import '../shared.ts'"],
  ['src/domain/x.ts', "import '../../tests/y.ts'"],
  ['src/domain/x.tsx', "import 'react'"],
  ['src/domain/x.ts', "import 'node:fs'"],
  ['src/shared.ts', 'export const a = 1'],
  ['src/data/x.ts', "import '../ui/y.ts'"],
  ['src/application/x.ts', "import '../infrastructure/y.ts'"],
  ['src/infrastructure/x.ts', "import '../ui/y.ts'"],
  ['src/ui/x.tsx', "import '../infrastructure'"],
])('%s で %s を禁止する', async (file, code) => {
  expect(await violations(file, code)).toEqual([LAYER])
})

test.each([
  ['src/domain/x.ts', "import '../generated/save-data.ts'"],
  ['src/domain/a/x.ts', "import '../b/y.ts'"],
  ['src/application/x.ts', "import '../domain/y.ts'"],
  ['src/infrastructure/x.ts', "import '../application/y.ts'"],
  ['src/ui/x.tsx', "import 'react'; import '../application/y.ts'; import '../domain/y.ts'"],
  ['src/main.tsx', "import 'react-dom/client'; import './infrastructure/y.ts'; import './data/rules.json'"],
])('%s で %s を許す', async (file, code) => {
  expect(await violations(file, code)).toEqual([])
})

test.each([
  ['Math.random()', 'no-restricted-properties'],
  ['new Date()', 'no-restricted-globals'],
  ['globalThis.Date.now()', 'no-restricted-globals'],
])('src/domain で %s を禁止する', async (code, rule) => {
  expect(await violations('src/domain/x.tsx', `export const a = ${code}`)).toEqual([rule])
})
