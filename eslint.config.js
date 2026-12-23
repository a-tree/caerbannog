import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import { defineConfig, globalIgnores } from 'eslint/config'
import path from 'node:path'
import tseslint from 'typescript-eslint'

/** 層ごとの、import してよい層とパッケージ（docs/design/architecture.md）。ここにないものは全て禁止 */
const LAYERS = {
  domain: { layers: ['generated'], packages: [] },
  data: { layers: ['generated'], packages: [] },
  application: { layers: ['domain', 'generated'], packages: [] },
  infrastructure: { layers: ['application', 'domain', 'generated'], packages: [] },
  ui: { layers: ['application', 'domain', 'generated'], packages: ['react', 'react-dom'] },
  'main.tsx': {
    layers: ['ui', 'infrastructure', 'application', 'domain', 'data', 'generated'],
    packages: ['react', 'react-dom'],
  },
}
const SRC = path.join(import.meta.dirname, 'src')
const layerOf = (file) => path.relative(SRC, file).split(path.sep)[0]

const layerImports = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    const from = layerOf(context.filename)
    const allowed = LAYERS[from]
    if (!allowed) {
      return {
        Program: (node) =>
          context.report({
            node,
            message: `src/${from} は層として決まっていません（docs/design/architecture.md）`,
          }),
      }
    }
    const check = (source) => {
      if (!source) return
      if (typeof source.value !== 'string') {
        context.report({ node: source, message: 'import 先は文字列で直接書きます' })
        return
      }
      if (source.value.startsWith('.')) {
        const target = path.resolve(path.dirname(context.filename), source.value)
        const to = layerOf(target)
        if (to !== from && !allowed.layers.includes(to)) {
          context.report({
            node: source,
            message: `src/${from} は ${path.relative(SRC, target)} に依存できません`,
          })
        }
      } else if (!allowed.packages.some((p) => source.value === p || source.value.startsWith(`${p}/`))) {
        context.report({ node: source, message: `src/${from} は ${source.value} に依存できません` })
      }
    }
    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      TSImportType: (node) => check(node.source ?? node.argument?.literal),
    }
  },
}

export default defineConfig(
  globalIgnores(['dist', 'src/generated', 'tmp', 'log']),
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      // コマンドや状態の場合分けの漏れを、コンパイル時に見つける
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      // tsc の noUnusedParameters と同じく、_ で始まる引数は使わなくてよい
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  { files: ['**/*.js'], extends: [tseslint.configs.disableTypeChecked] },
  { files: ['src/ui/**/*.{ts,tsx}'], ...reactHooks.configs.flat.recommended },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}'],
    plugins: { caerbannog: { rules: { 'layer-imports': layerImports } } },
    rules: { 'caerbannog/layer-imports': 'error' },
  },
  {
    files: ['src/domain/**/*.{ts,tsx}'],
    rules: {
      // 同じ状態と同じ操作からは、必ず同じ結果になるようにする
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'Dice を使います' },
      ],
      'no-restricted-globals': ['error', 'Date', 'performance', 'crypto', 'globalThis'],
    },
  },
  {
    // 測定用の試作。型付き配列の添字に ! を使う
    files: ['tests/bench/**/*.ts'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
)
