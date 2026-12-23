import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // 静的サイトをどのパスに置いても動くように、相対パスで出力する
  base: './',
  plugins: [react()],
  test: {
    projects: [
      {
        extends: true,
        test: { name: 'unit', include: ['tests/**/*.test.{ts,tsx}'], exclude: ['tests/mbt/**'] },
      },
      // Quint のトレースとの突き合わせ。task test:mbt で動かす
      { extends: true, test: { name: 'mbt', include: ['tests/mbt/**/*.test.ts'] } },
    ],
  },
})
