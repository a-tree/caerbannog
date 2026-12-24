import { describe, expect, test } from 'vitest'
import { COMMANDS, describeCommand, describeSymbol, HELP_NOTES, SYMBOLS } from '../../src/ui/help.ts'
import { fieldAction } from '../../src/ui/keys.ts'

describe('REQ-50: ヘルプ', () => {
  // docs/requirements/glossary.md の「移動画面の記号」
  test.each(Array.from('@.-|+#^><~$)]%"?!_ '))('記号 %s に説明がある', (symbol) => {
    expect(SYMBOLS.filter((row) => row.symbols.includes(symbol))).toHaveLength(1)
    expect(describeSymbol(symbol)).not.toContain('知らない')
  })
  // docs/requirements/requirements.md の「移動とコマンド」「探索と罠」「遠隔攻撃」
  test.each(Array.from('hjklyubnHJKLYUBNm,><.cs^tz?/'))('コマンド %s に説明がある', (key) => {
    expect(COMMANDS.filter((row) => row.keys.includes(key))).toHaveLength(1)
    expect(describeCommand(key)).not.toContain('知らない')
  })
  test('知らない文字なら、そう答える', () => {
    expect(describeSymbol('5')).toContain('知らない')
    expect(describeCommand('5')).toContain('知らない')
  })
  test('説明のあるコマンドは、どれもキーとして使える', () => {
    const keys = COMMANDS.flatMap((row) => Array.from(row.keys))
    expect(keys.filter((key) => fieldAction(null, key).type === 'Unknown')).toEqual([])
  })
  test('「別の階からしか行けない場所がある」ことを示す', () => {
    expect(HELP_NOTES.join('')).toContain('別の階からしか行けない場所')
  })
})

test.each(Array.from('azAZR'))(
  'REQ-51: モンスターの文字 %s は「モンスターのパーティである」とだけ答える',
  (letter) => {
    expect(describeSymbol(letter)).toBe(`${letter}: モンスターのパーティである`)
  },
)
