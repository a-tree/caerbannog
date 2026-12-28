import { expect, test } from 'vitest'
import { execute, type GameEvent } from '../../src/domain/turn.ts'
import { levelUpLines } from '../../src/ui/levelUp.ts'
import { data, gameIn, queuedDice, tables } from '../domain/games.ts'
import { find } from '../domain/operate.ts'

const character = 1
const leveled: GameEvent = { type: 'LeveledUp', character, level: 2 }

test('REQ-255: HP、能力値、覚えた呪文の順に、1行に1つずつ示し、下がったものを区別する', () => {
  const events: GameEvent[] = [
    leveled,
    { type: 'SpellLearned', character, spell: 'porfic' },
    { type: 'SpellLearned', character, spell: 'milwa' },
    { type: 'AttributeChanged', character, attribute: 'iq', change: 1 },
    { type: 'AttributeChanged', character, attribute: 'agility', change: -1 },
    { type: 'AttributeChanged', character, attribute: 'luck', change: 1 },
  ]
  expect(levelUpLines(events, { maxHp: 6 }, { maxHp: 8 }, tables)).toEqual([
    'レベルが 2 に上がりました',
    'HP が 2 上がった',
    '知恵 が 1 上がった',
    { text: '素早さ が 1 下がった', isLoss: true },
    '運 が 1 上がった',
    'PORFIC を覚えた',
    'MILWA を覚えた',
  ])
})
test('REQ-255: 覚えた呪文が7つ以上なら、画面に収まるように、4つずつ1行にまとめる', () => {
  const learn = (count: number) =>
    ['halito', 'mogref', 'katino', 'dumapic', 'dios', 'badios', 'milwa']
      .slice(0, count)
      .map((spell): GameEvent => ({ type: 'SpellLearned', character, spell }))
  const linesOf = (count: number) =>
    levelUpLines([leveled, ...learn(count)], { maxHp: 6 }, { maxHp: 6 }, tables).slice(1)
  expect(linesOf(6)).toHaveLength(6)
  expect(linesOf(7)).toEqual(['HALITO、MOGREF、KATINO、DUMAPIC を覚えた', 'DIOS、BADIOS、MILWA を覚えた'])
})
test('REQ-255: 老衰したら、変わらない HP は示さず、最後に消失を示す', () => {
  const events: GameEvent[] = [
    leveled,
    { type: 'AttributeChanged', character, attribute: 'vitality', change: -1 },
    { type: 'DiedOfOldAge', character },
  ]
  expect(levelUpLines(events, { maxHp: 6 }, { maxHp: 6 }, tables)).toEqual([
    'レベルが 2 に上がりました',
    { text: '生命力 が 1 下がった', isLoss: true },
    { text: '老衰で亡くなり、消失しました', isLoss: true },
  ])
})
test('REQ-255: レベルが上がらなければ、何も示さない', () => {
  expect(levelUpLines([], { maxHp: 6 }, { maxHp: 6 }, tables)).toEqual([])
})
test('REQ-255: 実際に泊まった前後から、増えた HP の上限を示す', () => {
  const before = gameIn('Town', (game) => {
    const person = { class: 'Fighter', knownSpells: [], level: 1, xp: 1000, hp: 20, maxHp: 20 }
    Object.assign(game.roster[0] ?? {}, person)
  })
  const { dice } = queuedDice({
    AttributeChanged: [false, false, false, false, false, false],
    LevelHp: [1, 1],
  })
  const command = { type: 'RestAtInn', character, room: 'stables', weeks: 0 } as const
  const result = execute(before, command, { ...data, dice })
  if (result.type === 'Rejected') throw new Error(result.reason)
  // 振り直しが今の上限以下なので、1だけ増える（T-03）
  expect(levelUpLines(result.events, find(before, character), find(result.game, character), tables)).toEqual([
    'レベルが 2 に上がりました',
    'HP が 1 上がった',
  ])
})
