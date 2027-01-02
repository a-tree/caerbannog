import { globSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { bestiary, BOOK_TABLES, fillTables, secretMonsters } from '../../scripts/bookTables.ts'
import { MONSTER_NOTES } from '../../scripts/monsterNotes.ts'
import monsters from '../../src/data/t09-monsters.json' with { type: 'json' }
import scenarioParts from '../../src/data/t14-scenario-parts.json' with { type: 'json' }
import type { Monsters } from '../../src/generated/t09-monsters.ts'
import type { ScenarioParts } from '../../src/generated/t14-scenario-parts.ts'
import { data as testData } from '../domain/games.ts'

// 見本の怪物を足していない、本物の表で比べる
const data = {
  ...testData,
  tables: {
    ...testData.tables,
    monsters: monsters as Monsters,
    scenarioParts: scenarioParts as ScenarioParts,
  },
}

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

  it('怪物のひとことに、漏れも余りもない', () => {
    const names = bestiary(data).map(({ name }) => name)
    expect(Object.keys(MONSTER_NOTES).sort()).toEqual([...new Set(names)].sort())
  })

  it('ボスと、特別な討伐にだけ現れる怪物は、本に名前を出さない', () => {
    const shown = new Set(bestiary(data).map(({ name }) => name))
    const secrets = secretMonsters(data).map(({ name }) => name)
    expect(secrets.length).toBeGreaterThan(0)
    for (const name of secrets) {
      expect(shown).not.toContain(name)
      for (const { file, text } of books) expect(text.includes(name), `${file}: ${name}`).toBe(false)
    }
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
