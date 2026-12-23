import { describe, expect, test } from 'vitest'
import { armorClass, itemName } from '../../src/domain/equipment.ts'
import type { Game } from '../../src/domain/game.ts'
import type { Command, Reason } from '../../src/domain/turn.ts'
import type { Character } from '../../src/generated/save-data.ts'
import { addMember, gameIn, rules, tables } from './games.ts'
import { accepted, expectRejected, find } from './operate.ts'

// 装備と受け渡し（Issue #19）。AC は T-03 と T-05 から手で計算したもの

const item = (
  id: number,
  definitionId: string,
  equipped = false,
  change: Partial<Character['inventory'][number]['item']> = {},
) => ({ item: { id, definitionId, quantity: 1, curseKnown: false, ...change }, equipped })
/** 1人目（id 1、Good）を変えたゲーム */
const having = (change: Partial<Character>, mode: 'Town' | 'Camp' = 'Town'): Game =>
  gameIn(mode, (g) => Object.assign(g.roster[0] ?? {}, change))
const equip = (id: number, character = 1): Command => ({ type: 'EquipItem', character, item: id })
const unequip = (id: number, character = 1): Command => ({ type: 'UnequipItem', character, item: id })
const equipped = (game: Game, id = 1) =>
  find(game, id)
    .inventory.filter((e) => e.equipped)
    .map((e) => e.item.id)

describe('REQ-49, REQ-181: 装備と取り外し', () => {
  test.each(['Town', 'Camp'] as const)('%s で付け外しできる', (mode) => {
    const before = having({ inventory: [item(11, 'robes'), item(12, 'staff')] }, mode)
    const both = accepted(accepted(before, equip(11)), equip(12))
    expect(equipped(both)).toEqual([11, 12])
    expect(equipped(accepted(both, unequip(11)))).toEqual([12])
    expect(accepted(accepted(both, unequip(11)), unequip(12))).toEqual(before)
  })
  test('INV-05: 同じ部位の品と入れ替わり、並び順は変わらない', () => {
    const before = having({
      inventory: [item(11, 'staff', true), item(12, 'robes', true), item(13, 'dagger')],
    })
    const after = accepted(before, equip(13))
    expect(equipped(after)).toEqual([12, 13])
    expect(find(after, 1).inventory.map((e) => e.item.id)).toEqual([11, 12, 13])
  })

  test.each<[string, Partial<Character>, Command, Reason]>([
    ['クラスが合わない', { inventory: [item(11, 'plate-mail')] }, equip(11), 'WrongClass'],
    ['装備する品でない', { inventory: [item(11, 'marker')] }, equip(11), 'NotEquippable'],
    ['もう装備している', { inventory: [item(11, 'staff', true)] }, equip(11), 'AlreadyEquipped'],
    ['装備していない品を外す', { inventory: [item(11, 'staff')] }, unequip(11), 'NotEquipped'],
    ['持っていない品を装備', {}, equip(99), 'NoItem'],
    ['持っていない品を外す', {}, unequip(99), 'NoItem'],
  ])('拒否する: %s', (_label, change, command, reason) => {
    expectRejected(having(change), command, reason)
  })
  test.each([
    ['Asleep', 4],
    ['Paralyzed', 4],
    ['Petrified', 4],
    ['Dead', 0],
    ['Ashes', 0],
    ['Lost', 0],
  ] as const)('行動可能でない者（%s）は装備できない', (status, hp) => {
    expectRejected(having({ status, hp, inventory: [item(11, 'staff')] }, 'Camp'), equip(11), 'NotOk')
  })
  test('死亡した者の装備は外せる', () => {
    const before = having({ status: 'Dead', hp: 0, inventory: [item(11, 'staff', true)] })
    expect(equipped(accepted(before, unequip(11)))).toEqual([])
  })
  test('パーティにいない者は付け外しできない', () => {
    const game = gameIn('Town', (g) => {
      addMember(g, {})
      g.party.members = [1]
    })
    expectRejected(game, equip(1002, 2), 'NotInParty')
    expectRejected(game, unequip(1002, 2), 'NotInParty')
  })
})

describe('REQ-119: 呪い', () => {
  const cursedEvent = [{ type: 'CursedItemEquipped' as const, character: 1, item: 11 }]
  const equipCursed = (change: Partial<Character>) =>
    accepted(having(change), equip(11), undefined, {}, cursedEvent)

  test('呪われた品を装備すると判明し、外せず、同じ部位の品に替えられない', () => {
    const after = equipCursed({ inventory: [item(11, 'cursed-robe'), item(12, 'robes', true)] })
    expect(find(after, 1).inventory).toEqual([
      item(11, 'cursed-robe', true, { curseKnown: true }),
      item(12, 'robes'),
    ])
    expectRejected(after, unequip(11), 'Stuck')
    expectRejected(after, equip(12), 'Stuck')
  })
  test('呪われた鎧を着ていても、ほかの部位は付け外しできる', () => {
    const inventory = [item(11, 'cursed-robe', true, { curseKnown: true }), item(12, 'staff')]
    const after = accepted(having({ inventory }), equip(12))
    expect(equipped(after)).toEqual([11, 12])
    expect(equipped(accepted(after, unequip(12)))).toEqual([11])
  })
  test('REQ-120: 判明した後も、装備できるクラスは通常品と同じ', () => {
    const inventory = [item(11, 'cursed-helmet', false, { curseKnown: true })]
    expectRejected(having({ inventory }), equip(11), 'WrongClass')
  })
  test('判明していても、装備していなければ装備でき、外せなくなる', () => {
    const after = equipCursed({ inventory: [item(11, 'cursed-robe', false, { curseKnown: true })] })
    expectRejected(after, unequip(11), 'Stuck')
  })
  test.each([
    ['Good', 'evil-helm-plus-2', true],
    ['Evil', 'evil-helm-plus-2', false],
    ['Good', 'neutral-plate-plus-2', true],
    ['Neutral', 'neutral-plate-plus-2', false],
  ] as const)('%s の者が %s を装備すると、呪われるのは %s', (alignment, id, cursed) => {
    const change = { class: 'Fighter' as const, alignment, inventory: [item(11, id)] }
    const after = cursed ? equipCursed(change) : accepted(having(change), equip(11))
    expect(find(after, 1).inventory[0]?.item.curseKnown).toBe(cursed)
    // 属性が合わずに呪われた品も、元から呪われた品と同じに扱う
    const sell: Command = { type: 'SellItem', character: 1, item: 11 }
    if (!cursed) return
    expectRejected(after, unequip(11), 'Stuck')
    expectRejected(after, sell, 'Stuck')
    const rich = { ...after, roster: after.roster.map((c) => ({ ...c, gold: 9999 })) }
    const uncurse: Command = { type: 'UncurseItem', character: 1, item: 11 }
    expect(find(accepted(rich, uncurse), 1).inventory).toEqual([])
  })
  test('REQ-120: 判明した品の名前にだけ「(呪)」が付く', () => {
    const name = (curseKnown: boolean, id = 'cursed-robe') =>
      itemName(item(11, id, false, { curseKnown }).item, tables)
    expect(name(false)).toBe(name(false, 'robes'))
    expect(name(true)).toBe('ローブ(呪)')
  })
})

describe('REQ-49, REQ-181: 受け渡し', () => {
  const give = (id: number, from = 1, to = 2): Command => ({ type: 'GiveItem', from, to, item: id })
  const pair = (
    mine: Character['inventory'],
    theirs: Character['inventory'],
    change: Partial<Character> = {},
    mode: 'Town' | 'Camp' = 'Town',
  ): Game =>
    gameIn(mode, (g) => {
      addMember(g, { inventory: theirs, ...change })
      Object.assign(g.roster[0] ?? {}, { inventory: mine })
    })
  const daggers = (count: number) => Array.from({ length: count }, (_, i) => item(20 + i, 'dagger'))

  test.each(['Town', 'Camp'] as const)('INV-04: %s で、同じ品が相手の持ち物の最後に移る', (mode) => {
    const known = item(11, 'cursed-robe', false, { curseKnown: true })
    const after = accepted(pair([known, item(12, 'staff')], [item(21, 'dagger')], {}, mode), give(11))
    expect(find(after, 1).inventory).toEqual([item(12, 'staff')])
    expect(find(after, 2).inventory).toEqual([item(21, 'dagger'), known])
  })
  test('束は、相手の同じ品の束の空きから先に使う', () => {
    const five = item(11, 'marker', false, { quantity: 5 })
    const after = accepted(pair([five], [item(21, 'marker', false, { quantity: 6 })]), give(11))
    expect(find(after, 2).inventory.map((e) => [e.item.id, e.item.quantity])).toEqual([
      [21, 8],
      [11, 3],
    ])
  })
  test('相手の持ち物が一杯でも、束に全て足せるなら渡せる', () => {
    const theirs = [...daggers(7), item(30, 'marker', false, { quantity: 6 })]
    const two = item(11, 'marker', false, { quantity: 2 })
    const after = accepted(pair([two], theirs), give(11))
    expect(find(after, 1).inventory).toEqual([])
    expect(find(after, 2).inventory).toEqual([...daggers(7), item(30, 'marker', false, { quantity: 8 })])
    expectRejected(pair([item(11, 'marker', false, { quantity: 3 })], theirs), give(11), 'NoRoom')
  })
  test('死亡した者とも受け渡しできる', () => {
    const dead = { status: 'Dead' as const, hp: 0 }
    const game = pair([item(11, 'staff')], [item(21, 'dagger')], dead)
    expect(find(accepted(game, give(11)), 2).inventory).toHaveLength(2)
    expect(find(accepted(game, give(21, 2, 1)), 1).inventory).toHaveLength(2)
  })
  test.each<[string, Game, Command, Reason]>([
    ['相手の持ち物が一杯', pair([item(11, 'staff')], daggers(8)), give(11), 'NoRoom'],
    ['装備中', pair([item(11, 'staff', true)], []), give(11), 'Equipped'],
    ['呪われて外せない', pair([item(11, 'cursed-robe', true, { curseKnown: true })], []), give(11), 'Stuck'],
    ['持っていない', pair([], []), give(11), 'NoItem'],
    ['自分に渡す', pair([item(11, 'staff')], []), give(11, 1, 1), 'SameCharacter'],
    ['いない者に渡す', pair([item(11, 'staff')], []), give(11, 1, 99), 'NotInParty'],
    ['いない者から渡す', pair([item(11, 'staff')], []), give(11, 99, 1), 'NotInParty'],
  ])('拒否する: %s', (_label, game, command, reason) => {
    expectRejected(game, command, reason)
  })
  test('上限は rules.json に従う', () => {
    const limits = { ...rules.limits, inventory: 1 }
    expectRejected(pair([item(11, 'staff')], [item(21, 'dagger')]), give(11), 'NoRoom', limits)
  })
})

describe('REQ-06: 移動中と戦闘中には使えない', () => {
  test.each(['Exploration', 'Combat'] as const)('%s', (mode) => {
    const commands: Command[] = [
      ...[equip(1001), unequip(1001)],
      { type: 'GiveItem', from: 1, to: 2, item: 1001 },
    ]
    for (const command of commands) expectRejected(gameIn(mode), command, 'WrongMode')
  })
})

describe('AC（小さいほど良い）', () => {
  const ac = (change: Partial<Character>) => armorClass(find(having(change), 1), tables)
  test('装備の合計を 10 から引く。装備していない品は数えない', () => {
    const inventory = [item(11, 'plate-mail', true), item(12, 'helm', true), item(13, 'large-shield')]
    expect(ac({ class: 'Fighter', inventory })).toBe(4)
    expect(ac({ class: 'Fighter', inventory: [] })).toBe(10)
  })
  test('呪われた品と、AC を悪くする品', () => {
    expect(ac({ inventory: [item(11, 'cursed-robe', true, { curseKnown: true })] })).toBe(12)
    expect(ac({ class: 'Ninja', inventory: [item(11, 'dagger-of-speed', true)] })).toBe(13)
  })
  test('REQ-150: 同じ装備なら LORD の AC が他のクラスより良い', () => {
    const inventory = [item(11, 'plate-mail', true)]
    expect(ac({ class: 'Lord', inventory })).toBeLessThan(ac({ class: 'Fighter', inventory }))
  })
  test('属性の合わない品の AC は効かず、1 悪くなる', () => {
    const inventory = [item(11, 'evil-helm-plus-2', true, { curseKnown: true })]
    expect(ac({ class: 'Fighter', alignment: 'Good', inventory })).toBe(11)
    expect(ac({ class: 'Fighter', alignment: 'Evil', inventory })).toBe(7)
  })
  test.each([
    [1, 8],
    [2, 8],
    [3, 7],
    [9, 5],
  ])('REQ-150: 何も装備していないレベル %i の NINJA は %i', (level, expected) => {
    expect(ac({ class: 'Ninja', level, inventory: [item(11, 'dagger')] })).toBe(expected)
  })
  test('REQ-150: 武器だけでも装備した NINJA は、装備なしの分を失う', () => {
    expect(ac({ class: 'Ninja', level: 9, inventory: [item(11, 'dagger', true)] })).toBe(10)
  })
})
