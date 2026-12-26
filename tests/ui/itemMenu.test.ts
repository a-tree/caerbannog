import { expect, test } from 'vitest'
import type { Character } from '../../src/generated/save-data.ts'
import { initialItem, initialUser, itemMenuName, usableItems, userItems } from '../../src/ui/itemMenu.ts'
import { BACK } from '../../src/ui/menu.ts'
import { createTrail } from '../../src/ui/trail.ts'
import { addMember, gameIn, tables } from '../domain/games.ts'

// 移動画面で使う品の選択肢（戦闘のものは fight.test.ts）

const carrying = (...held: string[]): Partial<Character> => ({
  status: 'Ok',
  inventory: held.map((definitionId, i) => ({
    ...{ item: { id: 2000 + i, definitionId, quantity: 1, curseKnown: false }, equipped: false },
  })),
})

test('REQ-213: 移動画面では、離れた敵に使う品だけを出す。装備していなければ、理由を示す', () => {
  const [user] = gameIn('Exploration', (save) => {
    Object.assign(
      save.roster[0] ?? {},
      carrying('dios-potion', 'halito-scroll', 'badios-scroll', 'muramasa-blade', 'rod-of-flame'),
    )
  }).roster
  if (!user) throw new Error('見本に人がいない')
  expect(
    usableItems(user, 'Exploration', tables).map(({ id, key, disabled }) => [id, key, disabled]),
  ).toEqual([
    ['2001', '1', undefined],
    ['2004', '2', '装備していません'],
  ])
})
test('REQ-72, 210: 使えない者には理由を示す。沈黙していても選べる', () => {
  const reasons = [
    carrying('halito-scroll'),
    { ...carrying('halito-scroll'), silenced: true },
    { ...carrying('halito-scroll'), status: 'Asleep' as const },
    carrying('dios-potion'),
  ].map(
    (change) =>
      userItems(
        gameIn('Exploration', (save) => {
          addMember(save, change)
        }),
        'Exploration',
        tables,
      )[1]?.disabled,
  )
  expect(reasons).toEqual([
    undefined,
    undefined,
    expect.stringContaining('行動できない'),
    expect.stringContaining('持っていません'),
  ])
})
test('REQ-213: 方向の入力から品の一覧に戻り、別の者へ進んでも、前のカーソルの位置を持ち込まない', () => {
  const trail = createTrail()
  trail.enter(itemMenuName({ at: 'Item', user: 1 }), 2)
  trail.enter(itemMenuName({ at: 'Who' }), 0)
  expect(trail.cursorOf(itemMenuName({ at: 'Item', user: 2 }))).toBeUndefined()
})

test('REQ-213: 最後に選んだ品に合わせる。壊れていれば同じ種類の品、それもなければ「戻る」', () => {
  const startOf = (held: string[], item: number, definitionId: string, user = 1) => {
    const [member] = gameIn('Exploration', (save) => {
      Object.assign(save.roster[0] ?? {}, carrying(...held))
    }).roster
    if (!member) throw new Error('見本に人がいない')
    return initialItem(member, usableItems(member, 'Exploration', tables), { user, item, definitionId })
  }
  const scrolls = ['katino-scroll', 'halito-scroll', 'halito-scroll']
  expect(startOf(scrolls, 2002, 'halito-scroll')).toBe('2002')
  expect(startOf(['katino-scroll', 'broken-item', 'halito-scroll'], 2001, 'halito-scroll')).toBe('2002')
  expect(startOf(['katino-scroll', 'broken-item'], 2001, 'halito-scroll')).toBe(BACK)
  // 別の者が最後に使ったのなら、先頭から
  expect(startOf(scrolls, 2002, 'halito-scroll', 2)).toBe('2000')
})
test('REQ-213: 最後に使った者が、もう使える品を持っていなければ、選べる先頭の者に合わせる', () => {
  const last = { user: 1, item: 2000, definitionId: 'halito-scroll' }
  const people = (disabled?: string) => [
    { id: '1', key: 'a', label: '1人目', disabled },
    { id: '2', key: 'b', label: '2人目' },
  ]
  expect(initialUser(people(), { ...last, user: 2 })).toBe('2')
  expect(initialUser(people('持っていません'), last)).toBe('2')
  expect(initialUser(people(), null)).toBe('1')
})
