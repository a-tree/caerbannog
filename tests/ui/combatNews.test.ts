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

const TRAP = '罠に引っかかった！'
/** 連打で、読む前に閉じない。罠と死亡だけに付く */
const GUARD = { ignoresDoublePress: true }
const [floorTrap, otherTrap] = tables.traps.floorTraps
const [chestTrap] = tables.traps.chestTraps
if (!floorTrap || !otherTrap || !chestTrap) throw new Error('罠の表が足りない')
const SPRUNG: GameEvent = { type: 'TrapSprung', trapType: floorTrap.id }
const HURT: GameEvent = {
  type: 'Hurt',
  damages: [
    { character: 1, amount: 3 },
    { character: 2, amount: 5 },
  ],
}
const DIED: GameEvent = { type: 'Died', character: 1 }
const DEATH = expect.stringContaining('死亡した') as string
const FOUND: GameEvent = { type: 'GoldFound', amount: 10 }

test('REQ-264: 罠にかかったら、罠の文と、全員の結果を1つのダイアログに並べる', () => {
  const { lines, notices } = news(
    'Exploration',
    'Exploration',
    ...[DOOR, SPRUNG, HURT, DIED, { type: 'Poisoned', character: 2 } as const, DOOR],
  )
  expect(lines).toHaveLength(7)
  // 前後の、罠と関わりのないことは含まない
  expect(notices).toEqual([{ ...GUARD, title: TRAP, lines: lines.slice(1, 6) }])
  expect(notices[0]?.lines[0]).toBe(floorTrap.text)
})
test.each([
  ['矢が外れた', { type: 'ArrowMissed', character: 1 }],
  ['眠った', { type: 'FellAsleep', characters: [1, 2] }],
  ['麻痺した', { type: 'Paralyzed', characters: [1] }],
  ['石化した', { type: 'Petrified', characters: [1] }],
] as [string, GameEvent][])('REQ-264: 罠で%sことも並べる', (_, event) => {
  const { lines, notices } = news('Exploration', 'Exploration', SPRUNG, event)
  expect(notices).toEqual([{ ...GUARD, title: TRAP, lines }])
  expect(lines).toHaveLength(2)
})
test('REQ-264: 宝箱の罠も示す。中身は含まない', () => {
  const sprung: GameEvent = { type: 'TrapSprung', trapType: chestTrap.id }
  const { notices } = news('Exploration', 'Exploration', sprung, FOUND)
  expect(notices).toEqual([{ ...GUARD, title: TRAP, lines: [chestTrap.text] }])
})
test('REQ-264: 続けて罠にかかったら、罠ごとに分ける', () => {
  const { notices } = news(
    'Exploration',
    'Exploration',
    ...[SPRUNG, { type: 'TrapSprung', trapType: otherTrap.id } as const, HURT],
  )
  expect(notices.map(({ lines }) => lines.length)).toEqual([1, 3])
})
test('REQ-264: 歩いていて毒で死亡したら、続いた分を1つにまとめて示す', () => {
  const { notices } = news('Exploration', 'Exploration', DOOR, DIED, { type: 'Died', character: 2 }, DOOR)
  expect(notices).toEqual([{ ...GUARD, lines: [DEATH, DEATH] }])
})
test('REQ-252, 264: 罠にかかった後に戦闘になったら、罠、開始の順に示す', () => {
  const { notices } = news('Exploration', 'Combat', SPRUNG, HURT, MET)
  expect(notices.map(({ title }) => title)).toEqual([TRAP, '戦闘開始'])
})
test('REQ-252, 264: 戦闘を抜けた先で罠にかかるか死亡したら、終了の後に示す', () => {
  const { notices } = news('Combat', 'Exploration', MOVED, SPRUNG, HURT, FOUND, DIED)
  expect(notices.map(({ title }) => title)).toEqual(['戦闘終了', TRAP, undefined])
})
test('REQ-264: キャンプの MALOR で着いた先の罠も示す。唱えたことは含まない', () => {
  const cast: GameEvent = { type: 'SpellCast', character: 1, spell: 'malor' }
  const { notices } = combatNewsOf([cast, MOVED, SPRUNG], { mode: 'Camp' }, gameIn('Exploration'), tables)
  expect(notices).toEqual([{ ...GUARD, title: TRAP, lines: [floorTrap.text] }])
})
test('REQ-253, 264: 戦闘での死亡は、行動として示すので、足さない', () => {
  expect(news('Combat', 'Exploration', DIED, { type: 'CombatWon' }).notices).toHaveLength(1)
})

const foe = { monsterId: tables.monsters.monsters[0]?.id ?? '', identified: true }
const CAST: GameEvent = { type: 'SpellCast', character: 1, spell: 'halito' }
const BURNT: GameEvent = { type: 'FoesHurt', foe, damages: [{ amount: 3, killed: true }] }
const HIT: GameEvent = { type: 'ShotHit', character: 1, thrown: null, foe, damage: 3, killed: true }
const MISSED: GameEvent = { type: 'ShotMissed', character: 1, thrown: null, seen: false }
const USED: GameEvent = {
  ...{ type: 'ItemUsed', character: 1 },
  definitionId: tables.items.items[0]?.id ?? '',
}
test.each([
  ['呪文', [CAST, BURNT, XP, { type: 'Noticed' }]],
  ['外れた呪文', [CAST, { type: 'SpellMissed' }]],
  ['扉を開ける呪文', [CAST, { type: 'DoorUnlocked', character: 1 }]],
  ['アイテム', [USED, BURNT]],
  ['当たった射撃か投擲', [HIT, XP]],
  ['外れた射撃か投擲', [MISSED]],
] as [string, GameEvent[]][])('REQ-265: 移動画面の%sは、結果と一緒に1つで示す', (_, events) => {
  const { lines, notices } = news('Exploration', 'Exploration', ...events)
  expect(notices).toEqual([{ lines }])
  expect(lines).toHaveLength(events.length)
})
test('REQ-264, 265: ターンの終わりの、目覚めは含めず、毒での死亡は別に示す', () => {
  const { notices } = news('Exploration', 'Exploration', CAST, BURNT, DIED, { type: 'WokeUp', character: 2 })
  expect(notices).toEqual([{ lines: [expect.any(String), expect.any(String)] }, { ...GUARD, lines: [DEATH] }])
})
test('REQ-265, 272: ターンの終わりに敵が毒で倒れたら、行動とは別に示す', () => {
  const succumbed: GameEvent = { type: 'FoesSuccumbed', foe, count: 1, elsewhere: false }
  const { lines, notices } = news('Exploration', 'Exploration', MISSED, succumbed, XP)
  expect(notices).toEqual([{ lines: lines.slice(0, 1) }, { lines: lines.slice(1) }])
  // 歩いているだけなら、ログにだけ残す
  expect(news('Exploration', 'Exploration', succumbed, XP).notices).toEqual([])
})
test('REQ-265: 複数のグループへのダメージは、画面に収まるように、グループごとに分ける', () => {
  const vain: GameEvent = { type: 'FoesHurt', foe, damages: [{ amount: 0, killed: false }] }
  const { lines, notices } = news('Exploration', 'Exploration', CAST, BURNT, vain, BURNT, XP)
  expect(notices.map((notice) => notice.lines.length)).toEqual([3, 2])
  expect(notices.flatMap((notice) => notice.lines)).toEqual(lines)
})
test('REQ-265: 誰かが目覚めても、気づかれたことを省かない', () => {
  const woke: GameEvent = { type: 'WokeUp', character: 2 }
  const { lines, notices } = news('Exploration', 'Exploration', MISSED, woke, { type: 'Noticed' })
  expect(notices).toEqual([{ lines: [lines[0], lines[2]] }])
})
test('REQ-264: 罠に傷つけられていない者が毒で死亡したら、罠とは別に示す', () => {
  const poisoned: GameEvent = { type: 'Died', character: 3 }
  expect(news('Exploration', 'Exploration', SPRUNG, poisoned).notices).toEqual([
    { ...GUARD, title: TRAP, lines: [floorTrap.text] },
    { ...GUARD, lines: [DEATH] },
  ])
  const { notices } = news('Exploration', 'Exploration', SPRUNG, HURT, DIED, poisoned)
  expect(notices.map((notice) => notice.lines.length)).toEqual([4, 1])
})
test('REQ-252, 265: 呪文の後に戦闘になったら、呪文、開始の順に示す', () => {
  const { notices } = news('Exploration', 'Combat', CAST, BURNT, MET)
  expect(notices.map(({ title }) => title)).toEqual([undefined, '戦闘開始'])
})

const REVEALED: GameEvent = { type: 'MimicRevealed' }
test('REQ-275: 宝箱に化けたモンスターを調べて見破ったら、読む前に閉じないダイアログで示す', () => {
  const { lines, notices } = news('Exploration', 'Exploration', REVEALED, DOOR)
  expect(notices).toEqual([{ ...GUARD, lines: lines.slice(0, 1) }])
  expect(lines[0]).toBe('宝箱は、モンスターが化けたものだった！')
})
test('REQ-265, 275: 呪文で見破ったら、呪文と一緒に1枚で示す', () => {
  const cast: GameEvent = { type: 'SpellCast', character: 1, spell: 'calfo' }
  const { lines, notices } = news('Exploration', 'Exploration', cast, REVEALED)
  expect(notices).toEqual([{ lines }])
})
