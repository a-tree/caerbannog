import { describe, expect, test } from 'vitest'
import { newGame, type Game } from '../../src/domain/game.ts'
import type { Command, Reason } from '../../src/domain/turn.ts'
import type { Character, LifeStatus, SaveData } from '../../src/generated/save-data.ts'
import { addMember, gameIn, MODES, rules, tables } from './games.ts'
import { accepted, expectRejected, find } from './operate.ts'

// 商店とお金（Issue #19）。値段は T-05 と T-11 から手で計算したもの

type Entry = Character['inventory'][number]
const item = (id: number, definitionId: string, change: Partial<Entry['item']> = {}, equipped = false) => ({
  item: { id, definitionId, quantity: 1, curseKnown: false, ...change },
  equipped,
})
/** 1人目（id 1、Good の MAGE）の持ち物とお金を変えた街。在庫も差し替える */
const shop = (
  change: Partial<Character>,
  stock: SaveData['game']['shopStock'] = [{ definitionId: 'marker', quantity: null }],
): Game =>
  gameIn('Town', (g) => {
    g.shopStock = stock
    Object.assign(g.roster[0] ?? {}, change)
  })
const buy = (definitionId: string, quantity = 1, character = 1): Command => ({
  ...{ type: 'BuyItem', character },
  ...{ definitionId, quantity },
})
const sell = (id: number, character = 1): Command => ({ type: 'SellItem', character, item: id })
const uncurse = (id: number, character = 1): Command => ({ type: 'UncurseItem', character, item: id })
const full = (count: number, first = 11): Entry[] =>
  Array.from({ length: count }, (_, i) => item(first + i, 'dagger'))
const contents = (game: Game, id = 1) =>
  find(game, id).inventory.map((e) => [e.item.definitionId, e.item.quantity])

test('REQ-08: 新しいゲームの在庫は T-05 のとおりで、呪われた品と在庫 0 の品はない', () => {
  const { shopStock } = newGame([1, 2, 3, 4], tables)
  const stock = new Map(shopStock.map((row) => [row.definitionId, row.quantity]))
  expect(stock.size).toBe(shopStock.length)
  const expected = tables.items.items.filter((row) => row.stock !== 0)
  expect(shopStock).toEqual(expected.map((row) => ({ definitionId: row.id, quantity: row.stock })))
  expect(stock.get('long-sword')).toBeNull()
  expect(stock.get('short-sword-plus-1')).toBe(2)
  expect(stock.get('halito-scroll')).toBe(25)
  expect(stock.get('marker')).toBeNull()
  for (const id of ['cursed-robe', 'long-sword-plus-1', 'broken-item']) expect(stock.has(id), id).toBe(false)
})

describe('REQ-11: 購入', () => {
  test('お金が減って品が手に入り、在庫が減る。装備はしない', () => {
    const before = shop({ gold: 500, inventory: [] }, [{ definitionId: 'katino-scroll', quantity: 2 }])
    const after = accepted(before, buy('katino-scroll'))
    expect(find(after, 1)).toEqual({
      ...find(before, 1),
      gold: 0,
      inventory: [item(before.nextId, 'katino-scroll')],
    })
    expect(after.shopStock).toEqual([{ definitionId: 'katino-scroll', quantity: 1 }])
    expect(after.nextId).toBe(before.nextId + 1)
  })
  test('無限の品は、買っても減らない', () => {
    const before = shop({ gold: 100, inventory: [] })
    expect(accepted(before, buy('marker')).shopStock).toEqual(before.shopStock)
  })
  test('個数の分だけ在庫が減り、買い切ると売り切れになる', () => {
    const before = shop({ gold: 100, inventory: [] }, [{ definitionId: 'marker', quantity: 5 }])
    const after = accepted(before, buy('marker', 3))
    expect(after.shopStock).toEqual([{ definitionId: 'marker', quantity: 2 }])
    expectRejected(after, buy('marker', 3), 'OutOfStock')
    expectRejected(accepted(after, buy('marker', 2)), buy('marker'), 'NotSold')
  })
  test('クラスの合わない品も買える', () => {
    const before = shop({ gold: 750, inventory: [] }, [{ definitionId: 'plate-mail', quantity: null }])
    expect(contents(accepted(before, buy('plate-mail')))).toEqual([['plate-mail', 1]])
  })

  test('束の品は個数を選べ、同じ品の束の空きから先に使う', () => {
    const before = shop({ gold: 100, inventory: [item(11, 'marker', { quantity: 6 })] })
    const after = accepted(before, buy('marker', 5))
    expect(find(after, 1).gold).toBe(50)
    expect(contents(after)).toEqual([
      ['marker', 8],
      ['marker', 3],
    ])
  })
  test('持ち物が一杯でも、束に足せる分だけなら買える', () => {
    const before = shop({ gold: 100, inventory: [...full(7), item(30, 'marker', { quantity: 6 })] })
    const after = accepted(before, buy('marker', 2))
    expect(contents(after).at(-1)).toEqual(['marker', 8])
    expect(find(after, 1).inventory).toHaveLength(8)
    expectRejected(before, buy('marker', 3), 'NoRoom')
  })

  test.each<[string, Partial<Character>, Command, Reason]>([
    ['REQ-12: お金が 1 足りない', { gold: 499 }, buy('katino-scroll'), 'NoGold'],
    ['REQ-12: 個数分のお金がない', { gold: 19 }, buy('marker', 2), 'NoGold'],
    ['REQ-12: 持ち物が一杯', { gold: 500, inventory: full(8) }, buy('katino-scroll'), 'NoRoom'],
    ['お金も空きもなければ、お金が先', { gold: 0, inventory: full(8) }, buy('katino-scroll'), 'NoGold'],
    ['在庫が足りない', { gold: 9999 }, buy('marker', 2), 'OutOfStock'],
    ['在庫が 0', {}, buy('staff'), 'NotSold'],
    ['店にない品', {}, buy('dagger'), 'NotSold'],
    ['表にない品', {}, buy('nothing'), 'NotSold'],
    ['REQ-120: 呪われた品は、在庫があっても並ばない', { gold: 9999 }, buy('cursed-robe'), 'NotSold'],
    ['0個', {}, buy('marker', 0), 'InvalidQuantity'],
    ['負の個数', {}, buy('marker', -1), 'InvalidQuantity'],
    ['束の上限を超える個数', { gold: 9999 }, buy('marker', 9), 'InvalidQuantity'],
    ['端数の個数', {}, buy('marker', 1.5), 'InvalidQuantity'],
    ['束にならない品を2個', { gold: 9999 }, buy('katino-scroll', 2), 'InvalidQuantity'],
  ])('拒否する: %s', (label, change, command, reason) => {
    const stock = [
      { definitionId: 'katino-scroll', quantity: 1 },
      { definitionId: 'marker', quantity: label === '在庫が足りない' ? 1 : null },
      { definitionId: 'staff', quantity: 0 },
      { definitionId: 'cursed-robe', quantity: 1 },
    ]
    expectRejected(shop({ inventory: [], ...change }, stock), command, reason)
  })
})

describe('REQ-11: 売却', () => {
  test('買値の半分（端数切り捨て）を受け取り、在庫が1つ増える', () => {
    // 短刀は 5
    const before = shop({ gold: 1, inventory: [item(11, 'dagger')] }, [])
    const after = accepted(before, sell(11))
    expect(find(after, 1)).toMatchObject({ gold: 3, inventory: [] })
    expect(after.shopStock).toEqual([{ definitionId: 'dagger', quantity: 1 }])
    expect(
      accepted(shop({ inventory: [item(11, 'dagger')] }, [{ definitionId: 'dagger', quantity: 1 }]), sell(11))
        .shopStock,
    ).toEqual([{ definitionId: 'dagger', quantity: 2 }])
  })
  test('無限の品の在庫は無限のまま。束は丸ごと売る', () => {
    const before = shop({ gold: 0, inventory: [item(11, 'marker', { quantity: 5 })] })
    const after = accepted(before, sell(11))
    expect(find(after, 1)).toMatchObject({ gold: 25, inventory: [] })
    expect(after.shopStock).toEqual(before.shopStock)
  })
  test('束は、個数の分だけ在庫が増え、端数は合計から切り捨てる', () => {
    const items = tables.items.items.map((row) => (row.id === 'marker' ? { ...row, price: 5 } : row))
    const stock = [{ definitionId: 'marker', quantity: 1 }]
    const before = shop({ gold: 0, inventory: [item(11, 'marker', { quantity: 3 })] }, stock)
    const after = accepted(before, sell(11), undefined, { tables: { ...tables, items: { items } } })
    expect(find(after, 1).gold).toBe(7)
    expect(after.shopStock).toEqual([{ definitionId: 'marker', quantity: 4 }])
  })
  test('呪われていなければ、装備したまま売れる', () => {
    const before = shop({ gold: 0, inventory: [item(11, 'staff', {}, true)] })
    expect(find(accepted(before, sell(11)), 1)).toMatchObject({ gold: 5, inventory: [] })
  })
  test.each([false, true])(
    'REQ-120: 装備していない呪われた品は、通常品と同じ値で売れる（判明 %s）',
    (known) => {
      const before = shop({ gold: 0, inventory: [item(11, 'leather-minus-1', { curseKnown: known })] })
      expect(find(accepted(before, sell(11)), 1).gold).toBe(750)
    },
  )
  test('装備して呪いが掛かった品は売れない', () => {
    const inventory = [item(11, 'cursed-robe', { curseKnown: true }, true)]
    expectRejected(shop({ inventory }), sell(11), 'Stuck')
  })
  test('持っていない品は売れない', () => {
    expectRejected(shop({}), sell(99), 'NoItem')
  })
})

describe('REQ-11: 解呪', () => {
  test.each([true, false])('半額（端数切り捨て）を払うと、その品は消える（装備 %s）', (equipped) => {
    // ローブは 15
    const inventory = [item(11, 'cursed-robe', { curseKnown: true }, equipped), item(12, 'dagger')]
    const after = accepted(shop({ gold: 7, inventory }, []), uncurse(11))
    expect(find(after, 1)).toMatchObject({ gold: 0, inventory: [item(12, 'dagger')] })
    expect(after.shopStock).toEqual([])
  })
  test('お金が足りなければ拒否する', () => {
    const inventory = [item(11, 'cursed-robe', { curseKnown: true }, true)]
    expectRejected(shop({ gold: 6, inventory }), uncurse(11), 'NoGold')
  })
  test.each(['cursed-robe', 'robes'])('REQ-120: 判明していなければ、%s も同じ理由で拒否する', (id) => {
    expectRejected(shop({ inventory: [item(11, id)] }), uncurse(11), 'CurseNotKnown')
  })
  test('持っていない品は解呪できない', () => {
    expectRejected(shop({}), uncurse(99), 'NoItem')
  })
})

describe('REQ-180: 取引できるのは、パーティにいて行動可能な者だけ', () => {
  const commands = [buy('marker', 1, 2), sell(1002, 2), uncurse(1002, 2)]
  const down: LifeStatus[] = ['Paralyzed', 'Petrified', 'Dead', 'Ashes', 'Lost']
  test.each(down.flatMap((status) => commands.map((command) => [status, command.type, command] as const)))(
    '%s の者は %s を行えない',
    (status, _type, command) => {
      const hp = status === 'Paralyzed' || status === 'Petrified' ? 1 : 0
      const game = gameIn('Town', (g) => {
        addMember(g, { status, hp })
      })
      expectRejected(game, command, 'NotOk')
    },
  )
  test.each(commands)('パーティにいない者は $type を行えない', (command) => {
    const game = gameIn('Town', (g) => {
      addMember(g, {})
      g.party.members = [1]
    })
    expectRejected(game, command, 'NotInParty')
  })
})

/** お金が 100, 7, 30 の3人のパーティと、パーティの外の1人（999） */
const purses = (mode: 'Town' | 'Camp' = 'Town'): Game =>
  gameIn(mode, (g) => {
    const [hero] = g.roster
    if (!hero) throw new Error('見本に名簿がない')
    const more = [7, 30, 999].map((gold, i) => ({
      ...{ ...hero, id: i + 2, name: `${i + 2}人目`, gold, inventory: [] },
    }))
    g.roster.push(...more)
    g.party.members = [1, 2, 3]
    // 死亡した者のお金も使える
    Object.assign(g.roster[2] ?? {}, { status: 'Dead', hp: 0 })
  })
const golds = (game: Game) => game.roster.map((c) => c.gold)
const gather = (character: number): Command => ({ type: 'GatherGold', character })
const share = (character: number): Command => ({ type: 'ShareGold', character })

describe('REQ-182, REQ-183: お金を集める・分ける', () => {
  test('パーティ全員のお金を1人に集める。外の者のお金は動かない', () => {
    expect(golds(accepted(purses(), gather(2)))).toEqual([0, 137, 0, 999])
  })
  test('1人のお金を全員に等しく足し、端数は元の人に残る', () => {
    // 100 = 33 × 3 + 1
    expect(golds(accepted(purses(), share(1)))).toEqual([34, 40, 63, 999])
  })
  test('死亡した者にも集められ、その者のお金も分けられる', () => {
    expect(golds(accepted(purses(), gather(3)))).toEqual([0, 0, 137, 999])
    expect(golds(accepted(purses(), share(3)))).toEqual([110, 17, 10, 999])
  })
  test('人数より少なければ動かない', () => {
    const game = purses()
    const poor = { ...game, roster: game.roster.map((c) => ({ ...c, gold: 2 })) }
    expect(golds(accepted(poor, share(1)))).toEqual([2, 2, 2, 2])
  })
  test.each([gather(4), share(4), gather(99), share(99)])(
    'パーティにいない者には $type できない',
    (command) => {
      expectRejected(purses(), command, 'NotInParty')
    },
  )
})

test('REQ-49, REQ-182: キャンプでも、お金を1人に集められる', () => {
  expect(golds(accepted(purses('Camp'), gather(2)))).toEqual([0, 137, 0, 999])
})

describe('REQ-06: 街のほかでは使えない（集めることだけは、キャンプでもできる）', () => {
  const commands = [buy('marker'), sell(1001), uncurse(1001), gather(1), share(1)]
  const outside = (type: Command['type']) =>
    MODES.filter((mode) => mode !== 'Town' && !(type === 'GatherGold' && mode === 'Camp'))
  test.each(
    commands.flatMap((command) =>
      outside(command.type).map((mode) => [command.type, mode, command] as const),
    ),
  )('%s は %s で使えない', (_type, mode, command) => {
    expectRejected(gameIn(mode), command, 'WrongMode')
  })
})

test('持ち物の上限は rules.json に従う', () => {
  const game = shop({ gold: 10, inventory: full(2) })
  expectRejected(game, buy('marker'), 'NoRoom', { ...rules.limits, inventory: 2 })
})
