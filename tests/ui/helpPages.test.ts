import { describe, expect, test } from 'vitest'
import { COMMANDS, SYMBOLS } from '../../src/ui/help.ts'
import {
  COMMAND_PAGE,
  helpChapters,
  helpPath,
  pageAt,
  pagesAround,
  type Page,
} from '../../src/ui/helpPages.ts'
import { tables } from '../domain/games.ts'

const chapters = helpChapters(tables)
const pages = chapters.flatMap((chapter) => chapter.pages)
/** ページに出る全ての文字 */
const textOf = (page: Page) => JSON.stringify(page.blocks)
const pageTitled = (chapterId: string, title: string) => {
  const found = chapters.find(({ id }) => id === chapterId)?.pages.find((page) => page.title === title)
  if (!found) throw new Error(`${chapterId} に ${title} がない`)
  return found
}

describe('REQ-50: 目次のあるヘルプ', () => {
  test('章は、遊び方と詳しい解説の順に並ぶ', () => {
    expect(chapters.slice(0, 3).map(({ id }) => id)).toEqual(['welcome', 'screens', 'start'])
    const groups = chapters.map(({ group }) => group)
    expect(new Set(groups)).toEqual(new Set(['遊び方', '詳しい解説']))
    expect(groups).toEqual([...groups].sort((a, b) => (a === b ? 0 : a === '遊び方' ? -1 : 1)))
  })
  test('章とページの ID は重ならず、どのページにも中身がある', () => {
    expect(new Set(chapters.map(({ id }) => id)).size).toBe(chapters.length)
    for (const chapter of chapters) {
      expect(new Set(chapter.pages.map(({ id }) => id)).size).toBe(chapter.pages.length)
      expect(chapter.pages.length).toBeGreaterThan(0)
    }
    expect(pages.filter(({ blocks }) => blocks.length === 0)).toEqual([])
  })
  // 目次から、数字のキー1つで選べるようにする
  test('章も、章の中のページも9つまで', () => {
    expect(chapters.length).toBeLessThanOrEqual(9)
    for (const chapter of chapters) expect(chapter.pages.length).toBeLessThanOrEqual(9)
  })
  test('`?*` で開くページは、全てのコマンドと、別の階からしか行けない場所があることを示す', () => {
    const page = pageAt(chapters, COMMAND_PAGE)
    for (const { keys, text } of COMMANDS) {
      expect(textOf(page)).toContain(JSON.stringify([Array.from(keys).join(' '), text]))
    }
    expect(textOf(page)).toContain('別の階からしか行けない場所')
  })
  test('地図の記号を全て示す', () => {
    const shown = pages.map(textOf).join('')
    for (const { symbols, text } of SYMBOLS) {
      const symbol = symbols === ' ' ? '空白' : Array.from(symbols).join(' ')
      expect(shown).toContain(JSON.stringify([symbol, text]))
    }
  })
  test('ページが1つだけの章は、章の目次を挟まない', () => {
    expect(helpPath(chapters, { at: 'Contents', chapter: 'field' })).toEqual(['Contents'])
    expect(helpPath(chapters, { at: 'Page', chapter: 'welcome', page: 'welcome' })).toEqual([
      'Contents',
      'Page',
    ])
    expect(helpPath(chapters, { at: 'Chapter', chapter: 'field' })).toEqual(['Contents', 'Chapter'])
    expect(helpPath(chapters, { at: 'Page', ...COMMAND_PAGE })).toEqual(['Contents', 'Chapter', 'Page'])
  })
  test('前後のページを、章をまたいでたどれる', () => {
    const seen: string[] = []
    let next = { chapter: chapters[0]?.id ?? '', page: chapters[0]?.pages[0]?.id ?? '' }
    for (;;) {
      seen.push(pageAt(chapters, next).title)
      const around = pagesAround(chapters, next)
      if (!around.next) break
      expect(pagesAround(chapters, around.next.at).previous?.at).toEqual(next)
      next = around.next.at
    }
    expect(seen).toEqual(pages.map(({ title }) => title))
  })
})

describe('#181: 人間が決めたこと', () => {
  test('基本職は必要な能力値を示し、上級職は示さない', () => {
    const basic = textOf(pageTitled('character', '基本職'))
    for (const need of ['力 11', '知恵 11', '信仰心 11', '素早さ 11']) expect(basic).toContain(`: ${need}。`)
    const advanced = textOf(pageTitled('character', '上級職と転職'))
    for (const name of ['司教', '侍', '君主', '忍者']) expect(advanced).toContain(name)
    expect(advanced).not.toMatch(/(力|知恵|信仰心|生命力|素早さ|運) ?\d/)
  })
  test('覚えられる呪文を全て、説明と一緒に載せる', () => {
    const shown = pages.map(textOf).join('')
    for (const { id, name, learnable } of tables.spellLearning.spells) {
      const summary = tables.spells.spells.find((spell) => spell.id === id)?.summary
      if (learnable) expect(shown).toContain(JSON.stringify([name, summary]))
    }
  })
  test('隣の組を巻き込む呪文を、全て挙げる', () => {
    for (const name of ['MAKANITO', 'LAKANITO', 'LOKARA', 'TILTOWAIT', 'MAWXIWTZ']) {
      expect(textOf(pageTitled('magic', '呪文の使い方'))).toContain(name)
    }
  })
  test('覚えられない ABRIEL は、明かさない', () => {
    expect(pages.map(textOf).join('')).not.toContain('ABRIEL')
  })
  test('おすすめのパーティを3つ示す', () => {
    expect(textOf(pageTitled('start', 'パーティを組む')).match(/戦士 [23]人/g)).toHaveLength(3)
  })
})
