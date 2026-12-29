import { describe, expect, test } from 'vitest'
import { COMMANDS, describeCommand, describeSymbol, HELP_NOTES, SYMBOLS } from '../../src/ui/help.ts'
import { fieldAction } from '../../src/ui/keys.ts'

describe('REQ-50: ヘルプ', () => {
  // docs/requirements/glossary.md の「移動画面の記号」
  test.each([
    ['@', 'パーティ'],
    ['.', '床'],
    ['-', '壁'],
    ['|', '壁'],
    ['+', 'ドア'],
    ['#', '道'],
    ['^', '罠'],
    ['>', '下り階段'],
    ['<', '上り階段'],
    ['~', 'エレベーター'],
    ['$', '宝箱'],
    [')', '武器'],
    [']', '鎧'],
    ['%', 'その他のアイテム'],
    ['"', 'キーアイテム'],
    ['?', '一度だけ起きるイベント'],
    ['!', '何度も起きるイベント'],
    ['_', '目印'],
    [' ', '暗闇'],
  ])('記号 %s は %s', (symbol, meaning) => {
    expect(SYMBOLS.filter((row) => row.symbols.includes(symbol))).toHaveLength(1)
    expect(describeSymbol(symbol)).toContain(meaning)
  })
  // docs/requirements/requirements.md の「移動とコマンド」「探索と罠」「遠隔攻撃」
  test.each([
    ['hH', '左へ'],
    ['jJ', '下へ'],
    ['kK', '上へ'],
    ['lL', '右へ'],
    ['yY', '左上へ'],
    ['uU', '右上へ'],
    ['bB', '左下へ'],
    ['nN', '右下へ'],
    ['m', '拾わずに'],
    [',', '拾う'],
    ['>', '下りる'],
    ['<', '上る'],
    ['.', '休憩'],
    ['c', 'キャンプ'],
    ['s', '探す'],
    ['^', '解除'],
    ['t', '撃つ'],
    ['z', '呪文'],
    ['a', '品'],
    ['w', '持ち替える'],
    ['?', 'コマンドを説明'],
    ['/', '意味を答える'],
  ])('コマンド %s は %s', (keys, meaning) => {
    for (const key of Array.from(keys)) {
      expect(COMMANDS.filter((row) => row.keys.includes(key))).toHaveLength(1)
      expect(describeCommand(key)).toContain(meaning)
    }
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
    expect(HELP_NOTES.join('')).toContain('気づくと追ってくる')
    expect(HELP_NOTES.join('')).toContain('途中で逃げると')
  })
})

test.each(Array.from('azAZR'))(
  'REQ-51: モンスターの文字 %s は「モンスターのパーティである」とだけ答える',
  (letter) => {
    expect(describeSymbol(letter)).toBe(`${letter}: モンスターのパーティである`)
  },
)
