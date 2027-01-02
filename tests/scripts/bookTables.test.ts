import { globSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BOOK_TABLES, fillTables } from '../../scripts/bookTables.ts'
import { data } from '../domain/games.ts'

const books = globSync('docs/books/**/*.md').map((file) => ({ file, text: readFileSync(file, 'utf8') }))

describe('本の表', () => {
  it.each(books)('$file は今のデータ表と合う（合わなければ task books で作り直す）', ({ text }) => {
    expect(fillTables(text, data)).toBe(text)
  })

  it('作る表は、どれも本で使っている', () => {
    const used = books.flatMap(({ text }) =>
      [...text.matchAll(/<!-- table: (\S+) -->/g)].map(([, name]) => name),
    )
    expect([...used].sort()).toEqual(Object.keys(BOOK_TABLES).sort())
  })

  it('印の外の文章は変えない', () => {
    const filled = fillTables('前\n<!-- table: races -->\n古い表\n<!-- /table -->\n後', data)
    expect(filled).toMatch(/^前\n<!-- table: races -->\n\n\| 種族 /)
    expect(filled).toMatch(/\n\n<!-- \/table -->\n後$/)
    expect(filled).not.toContain('古い表')
  })

  it.each(['<!-- table: races -->', '<!-- /table -->', '<!-- table: nothing -->\n<!-- /table -->'])(
    '印がおかしければ失敗する: %s',
    (text) => {
      expect(() => fillTables(text, data)).toThrow()
    },
  )
})
