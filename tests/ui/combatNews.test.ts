import { expect, test } from 'vitest'
import type { GameEvent } from '../../src/domain/turn.ts'
import { combatNewsOf } from '../../src/ui/combatNews.ts'
import type { Character } from '../../src/generated/save-data.ts'
import { fighting, group, perform, round, withFoe } from '../domain/fights.ts'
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
const FLED: GameEvent = { type: 'Fled' }
const MOVED: GameEvent = { type: 'Relocated', to: 'RandomCell' }
const XP: GameEvent = { type: 'XpGained', amount: 12 }
const XP_TEXT = '1人あたり 12 の経験値を得た'
test.each([
  ['逃げた', [FLED], ['うまく逃げた']],
  ['倒してから逃げた', [FLED, XP], ['うまく逃げた', XP_TEXT]],
  ['呪文で抜けた', [MOVED], ['パーティは別の場所へ飛んだ']],
  ['倒してから呪文で抜けた', [MOVED, XP], ['パーティは別の場所へ飛んだ', XP_TEXT]],
  ['敵が全て逃げた', [{ type: 'AllFoesFled' }], ['敵は全て逃げ去った']],
] as [string, GameEvent[], string[]][])(
  'REQ-251, 252: %sときも、着いた先で起きたことの前に境目を入れる',
  (_, results, texts) => {
    const { lines, notices } = news('Combat', 'Exploration', ...results, DOOR)
    expect(lines).toEqual([...texts, END, expect.any(String)])
    expect(notices).toEqual([{ title: '戦闘終了', lines: texts }])
  },
)
test('REQ-251: 移動画面の射撃で経験値を得た後に戦闘になっても、終了の境目は入れない', () => {
  const { lines, notices } = news('Exploration', 'Combat', XP, MET)
  expect(lines).toEqual([XP_TEXT, START, expect.any(String)])
  expect(notices.map(({ title }) => title)).toEqual(['戦闘開始'])
})
test('REQ-98, 251: MALOR で抜けたときに実際に起きることでも、境目が入る', () => {
  const mage: Partial<Character> = {
    ...{ class: 'Mage', knownSpells: ['malor'] },
    ...{ mp: { Mage: [0, 0, 0, 0, 0, 0, 1], Priest: [0, 0, 0, 0, 0, 0, 0] } },
    maxMp: { Mage: [0, 0, 0, 0, 0, 0, 1], Priest: [0, 0, 0, 0, 0, 0, 0] },
  }
  const using = withFoe({})
  const before = fighting([mage], { groups: [group(8)], using })
  const { game, events } = perform(
    before,
    round({ type: 'Cast', spell: 'malor' }),
    { MemberInitiative: [0], MonsterInitiative: [9], MonsterTarget: [0], TeleportCell: [0] },
    using,
  )
  const { lines, notices } = combatNewsOf(events, before, game, using)
  expect(lines).toEqual([expect.stringContaining('MALOR'), 'パーティは別の場所へ飛んだ', END])
  expect(notices).toEqual([{ title: '戦闘終了', lines: ['パーティは別の場所へ飛んだ'] }])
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
