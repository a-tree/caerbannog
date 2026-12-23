import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import { defineConfig, globalIgnores } from 'eslint/config'
import tseslint from 'typescript-eslint'

/** 層の境界（docs/design/architecture.md）。dir から layers を import させない */
const forbid = (dir, layers, extra = []) => ({
  files: [`src/${dir}/**/*.{ts,tsx}`],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          ...layers.map((layer) => ({
            group: [`**/${layer}/**`],
            message: `src/${dir} は src/${layer} に依存できません`,
          })),
          ...extra,
        ],
      },
    ],
  },
})
const noReact = {
  group: ['react', 'react/*', 'react-dom', 'react-dom/*'],
  message: '画面は src/ui だけに書きます',
}

export default defineConfig(
  globalIgnores(['dist', 'src/generated', 'tmp', 'log']),
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // コマンドや状態の場合分けの漏れを、コンパイル時に見つける
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  { files: ['**/*.js'], extends: [tseslint.configs.disableTypeChecked] },
  { files: ['src/ui/**/*.{ts,tsx}'], ...reactHooks.configs.flat.recommended },
  forbid('domain', ['application', 'infrastructure', 'ui'], [noReact]),
  forbid('application', ['infrastructure', 'ui'], [noReact]),
  forbid('infrastructure', ['ui'], [noReact]),
  forbid('ui', ['infrastructure']),
  {
    files: ['src/domain/**/*.ts'],
    rules: {
      // 同じ状態と同じ操作からは、必ず同じ結果になるようにする
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'Dice を使います' },
      ],
      'no-restricted-globals': ['error', 'Date', 'performance', 'crypto'],
    },
  },
  {
    // 測定用の試作。型付き配列の添字に ! を使う
    files: ['tests/bench/**/*.ts'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
)
