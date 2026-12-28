import { expect, test } from 'vitest'
import type { GameEvent } from '../../src/domain/turn.ts'
import { combatNewsOf } from '../../src/ui/combatNews.ts'
import { gameIn, tables } from '../domain/games.ts'

const START = '-- 戦闘開始 --'
const END = '-- 戦闘終了 --'
type Mode = 'Exploration' | 'Combat'
const news = (before: Mode, after: Mode, ...events: GameEvent[]) =>
  combatNewsOf(events, { mode: before }, gameIn(after), tables)

const MET: GameEvent = { type: 'CombatStarted', surprised: false }
const DOOR: GameEvent = { type: 'HiddenDoorFound' }

test('REQ-251, 252: 戦闘になったら、ログに境目を入れ、ダイアログでも示す', () => {
  const { lines, notices } = news('Exploration', 'Combat', DOOR, MET)
  expect(lines).toEqual([expect.any(String), START, 'モンスターとの戦闘になった！'])
  expect(notices).toEqual([{ title: '戦闘開始', lines: ['モンスターとの戦闘になった！'] }])
})
test('REQ-251, 252: 勝ったら、結果の後に境目を入れ、結果だけをダイアログで示す', () => {
  const { lines, notices } = news(
    'Combat',
    'Exploration',
    { type: 'Died', character: 1 },
    { type: 'CombatWon' },
    { type: 'XpGained', amount: 12 },
    { type: 'ChestLeft', count: 1 },
    DOOR,
  )
  const results = ['戦闘に勝利した！', '1人あたり 12 の経験値を得た', 'モンスターは、近くに宝箱を残した']
  expect(lines).toEqual([expect.stringContaining('死亡'), ...results, END, expect.any(String)])
  expect(notices).toEqual([{ title: '戦闘終了', lines: results }])
})
test('REQ-251: 呪文で抜けて、結果の知らせがなければ、最後に境目を入れる', () => {
  const { lines, notices } = news('Combat', 'Exploration', { type: 'Died', character: 1 })
  expect(lines).toEqual([expect.stringContaining('死亡'), END])
  expect(notices).toEqual([{ title: '戦闘終了', lines: [] }])
})
test('REQ-251, 252: 逃げた直後に別の戦闘になったら、終了、開始の順に示す', () => {
  const { lines, notices } = news('Combat', 'Combat', { type: 'Fled' }, MET)
  expect(lines).toEqual(['うまく逃げた', END, START, expect.any(String)])
  expect(notices.map(({ title }) => title)).toEqual(['戦闘終了', '戦闘開始'])
})
test('REQ-251, 252: 戦闘が続く間と、戦闘のない移動では、何も足さない', () => {
  expect(news('Combat', 'Combat', { type: 'Died', character: 1 })).toEqual({
    lines: [expect.stringContaining('死亡')],
    notices: [],
  })
  expect(news('Exploration', 'Exploration', DOOR)).toMatchObject({ lines: [expect.any(String)], notices: [] })
})
