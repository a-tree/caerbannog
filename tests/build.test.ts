import { build } from 'vite'
import { expect, test } from 'vitest'

test('REQ-01: ブラウザだけで動く。ページの部品は全て同じ場所にあり、Node の機能を使わない', async () => {
  const result = (await build({ logLevel: 'silent', build: { write: false } })) as Extract<
    Awaited<ReturnType<typeof build>>,
    { output: unknown }
  >
  const html = result.output.find((file) => file.fileName === 'index.html')
  if (html?.type !== 'asset') throw new Error('index.html がない')
  const links = [...String(html.source).matchAll(/(?:src|href)="([^"]*)"/g)].map((match) => match[1])
  expect(links).not.toEqual([])
  for (const link of links) expect(link).toMatch(/^\.\//)
  // Node の機能を使うと、Vite はブラウザ用の空の部品に置き換える
  const modules = result.output.flatMap((file) => (file.type === 'chunk' ? Object.keys(file.modules) : []))
  expect(modules.filter((id) => id.includes('__vite-browser-external'))).toEqual([])
}, 30_000)
