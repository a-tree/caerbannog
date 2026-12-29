import { describe, expect, test } from 'vitest'
import { createSession } from '../../src/application/session.ts'
import type { GameMode } from '../../src/domain/game.ts'
import type { Character } from '../../src/generated/save-data.ts'
import { actionItems, gatherProblem, pickItems, type ItemAction } from '../../src/ui/memberMenu.ts'
import { addMember, gameIn, rules, tables } from '../domain/games.ts'

// 「仲間を見る」の「アイテム」（docs/design/ui.md）

const entry = (id: number, definitionId: string, equipped = false) => ({
  ...{ item: { id, definitionId, quantity: 1, curseKnown: false }, equipped },
})
const KIT = [
  entry(1, 'long-sword', true),
  entry(2, 'staff'),
  entry(3, 'dios-potion'),
  entry(4, 'marker'),
  entry(5, 'robes'),
]

function scene(mode: GameMode, change: Partial<Character>, alone = false) {
  const game = gameIn(mode, (save) => {
    Object.assign(save.roster[0] ?? {}, { inventory: KIT, ...change })
    // 見本では、今いるマスに、もう目印がある
    if (save.dungeon) save.dungeon.markers = []
    if (!alone) addMember(save, { inventory: [] })
  })
  const [member] = game.roster
  if (!member) throw new Error('見本に人がいない')
  const unused = () => {
    throw new Error('使わない')
  }
  const ports = { newRngState: unused, download: unused, parse: unused }
  const { check } = createSession(ports, { rules, tables }, game)
  const context = { game, tables, check }
  return {
    /** その行動をできる品の番号 */
    possible: (action: ItemAction) =>
      pickItems(context, member, action)
        .filter(({ disabled }) => disabled === undefined)
        .map(({ id }) => Number(id)),
    pick: (action: ItemAction) => pickItems(context, member, action),
    reasons: () => Object.fromEntries(actionItems(context, member).map(({ id, disabled }) => [id, disabled])),
  }
}

describe('REQ-49, 181: 行動を選ぶと、できる品だけを選べる', () => {
  test('できない品も並べて、理由を示す', () => {
    const { possible, pick } = scene('Camp', { class: 'Fighter' })
    expect(possible('equip')).toEqual([2, 5])
    expect(possible('unequip')).toEqual([1])
    // 装備中の品は、渡すことも捨てることもできない（REQ-184）
    expect(possible('give')).toEqual([2, 3, 4, 5])
    expect(possible('discard')).toEqual([2, 3, 4, 5])
    expect(pick('discard').map(({ id }) => id)).toEqual(['1', '2', '3', '4', '5'])
    expect(pick('discard')[0]?.disabled).toContain('装備中')
  })
  test('使える品は、場面で変わる。使い方の説明を付ける', () => {
    expect(scene('Camp', {}).possible('use')).toEqual([3, 4])
    expect(scene('Town', {}).possible('use')).toEqual([])
    const labels = scene('Camp', {})
      .pick('use')
      .map(({ label }) => label)
    expect(labels[2]).toContain('回復する')
    expect(labels[3]).toContain('今いるマスに置く')
  })
  test('装備する品には、武器の射程を付ける', () => {
    const labels = scene('Camp', {})
      .pick('equip')
      .map(({ label }) => label)
    expect(labels[1]).toContain('射程')
    expect(labels[2]).not.toContain('（')
  })
})

describe('できる品のない行動は、選べない理由を示す', () => {
  test('全てできれば、どれも選べる', () => {
    expect(Object.values(scene('Camp', {}).reasons())).toEqual(Array(5).fill(undefined))
  })
  test('街で使える品がない、渡せる仲間がいない', () => {
    expect(scene('Town', {}, true).reasons()).toEqual({
      ...{ equip: undefined, unequip: undefined, discard: undefined },
      ...{ use: 'ここで使える品がありません', give: '渡せる仲間がいません' },
    })
  })
  test('品のせいでなければ、本当の理由を示す', () => {
    const stoned = scene('Camp', {
      ...{ status: 'Petrified', inventory: [entry(2, 'staff'), entry(3, 'dios-potion')] },
    }).reasons()
    expect([stoned.equip, stoned.use]).toEqual(Array(2).fill('行動できない者にはできません'))
    const cursed = { item: { id: 9, definitionId: 'long-sword-minus-1', quantity: 1, curseKnown: true } }
    const inventory = [{ ...cursed, equipped: true }, entry(3, 'dios-potion')]
    expect(scene('Camp', { inventory }).reasons().unequip).toContain('呪われて')
  })
  test('持ち物がない', () => {
    expect(new Set(Object.values(scene('Camp', { inventory: [] }).reasons()))).toEqual(
      new Set(['持ち物はありません']),
    )
  })
})

test('REQ-182: ほかの仲間がお金を持っていなければ、集められない', () => {
  const withGold = (gold: number) =>
    gameIn('Camp', (save) => {
      addMember(save, { gold })
      // パーティの外の者のお金は数えない
      save.roster.push({ ...save.roster[0], id: 3, name: '留守番', gold: 50 } as Character)
    })
  expect(gatherProblem(withGold(1), 1)).toBeUndefined()
  expect(gatherProblem(withGold(0), 1)).toContain('持っていません')
})
