import { describe, expect, test } from 'vitest'
import { knownConditions } from '../../src/domain/conditions.ts'
import type { Game } from '../../src/domain/game.ts'
import type { Command } from '../../src/domain/turn.ts'
import type { Character } from '../../src/generated/save-data.ts'
import { lock, putKeyItem } from './dungeons.ts'
import { accepted, expectRejected, find, resumed } from './operate.ts'
import { floorOf, monster, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// DUMAPIC と宝石の護符（REQ-95。Issue #95）

/** 右の部屋は、隠しドアの先にあって暗い */
const MAP = ['--------- ', '|<@.+..>| ', '|...|..X##', '--------- ']
const LIGHTING = ['LLLLLLLLLL', 'LLLLLDDZLL', 'LLLLLDDZZL', 'LLLLLLLLLL']
const ITEM = 1700
const AMULET: Partial<Character> = {
  inventory: [
    { item: { id: ITEM, definitionId: 'jeweled-amulet', quantity: 1, curseKnown: false }, equipped: true },
  ],
}
const full = () => Array.from({ length: 7 }, () => 2)
const CASTER: Partial<Character> = {
  ...{ class: 'Mage', knownSpells: ['dumapic'] },
  ...{ mp: { Mage: full(), Priest: full() }, maxMp: { Mage: full(), Priest: full() } },
}
const camp = (change: Partial<Character> = {}, edit: (parts: Parts) => void = () => undefined) =>
  walkIn(
    MAP,
    (parts) => {
      Object.assign(parts.first, CASTER, change)
      parts.floor.doors.forEach((door) => (door.hidden = true))
      putKeyItem(parts.dungeon, { depth: 1, x: 1, y: 2 }, 'k1')
      edit(parts)
    },
    { mode: 'Camp', lighting: LIGHTING, scenario: scenarioWithMonsters({ c1: ['k1'] }) },
  ).game
const CAST: Command = { type: 'CastInCamp', character: 1, spell: 'dumapic' }
const USE: Command = { type: 'UseItem', character: 1, item: ITEM }
const told = { type: 'SpellCast', character: 1, spell: 'dumapic' } as const
const MAPPED = { type: 'FloorMapped' } as const
const map = (game: Game) => resumed(accepted(game, CAST, undefined, {}, [told, MAPPED]))

describe('REQ-95: 今いる階の地図が分かる', () => {
  test('岩のほかの全てのマスを、暗闇もダークゾーンも、地図で知ったマスにし、隠しドアを発見済みにする', () => {
    const before = camp()
    const after = map(before)
    expect(floorOf(after)).toEqual({
      ...floorOf(before),
      explored: ['2222222220', '2222222220', '2222222222', '2222222220'],
      doors: floorOf(before).doors.map((door) => ({ ...door, hidden: false })),
    })
  })
  test('MP が1減る。ほかの階も、有効な効果も変わらない', () => {
    const before = camp()
    const after = map(before)
    expect(find(after, 1).mp.Mage).toEqual([1, 2, 2, 2, 2, 2, 2])
    expect(after).toMatchObject({ mode: 'Camp', turn: before.turn + 1, party: before.party })
    expect(after.dungeon?.floors.slice(1)).toEqual(before.dungeon?.floors.slice(1))
  })
  test('見たことのあるマスは、見たマスのまま', () => {
    const after = map(
      camp({}, ({ floor }) => (floor.explored = ['1110000000', '1110000000', '0000000000', '0000000000'])),
    )
    expect(floorOf(after).explored.slice(0, 2)).toEqual(['1112222220', '1112222220'])
  })
  test('壁として見ていた隠しドアは、地図で知っただけになり、見るまで条件が分からない', () => {
    const before = camp({}, ({ dungeon, floor }) => {
      lock(dungeon, { depth: 1, x: 4, y: 1 }, 'c1')
      floor.explored = floor.explored.map((row) => '1'.repeat(row.length))
    })
    const mapped = map(before)
    expect(floorOf(mapped).explored[1]).toBe('1111211111')
    expect([...knownConditions(mapped)]).toEqual([])
    expect([...knownConditions(accepted(mapped, { type: 'LeaveCamp' }))]).toEqual(['c1'])
  })
  test('隠れた罠は見つからず、宝箱、アイテム、モンスターも変わらない', () => {
    const before = camp({}, ({ floor }) => {
      floor.traps = [{ x: 5, y: 1, trapType: 'arrow', state: 'Hidden', dropsTo: null }]
      floor.chests = [{ x: 6, y: 1, trap: null, opened: false, gold: 1, items: [] }]
      floor.items = [{ x: 6, y: 2, item: { id: 900, definitionId: 'staff', quantity: 1, curseKnown: false } }]
      floor.monsters = [monster(1600, 5, 2)]
    })
    const { traps, chests, items, monsters } = floorOf(before)
    expect(floorOf(map(before))).toMatchObject({ traps, chests, items, monsters })
  })
  test('全て知っている階でも唱えられ、MP は減る', () => {
    const once = map(camp())
    const twice = map(once)
    expect(floorOf(twice)).toEqual(floorOf(once))
    expect(find(twice, 1).mp.Mage[0]).toBe(0)
  })
  test('キャンプを出ると、見えるマスだけが、見たマスになる', () => {
    const mapped = map(camp())
    const after = accepted(mapped, { type: 'LeaveCamp' })
    expect(floorOf(after).explored).toEqual(['1111122220', '1111122220', '1111122222', '1111122220'])
  })
})

describe('REQ-102: 宝石の護符', () => {
  test('装備して使うと、同じ効果が起きる。壊れず、MP も減らない', () => {
    const used = { type: 'ItemUsed', character: 1, definitionId: 'jeweled-amulet' } as const
    const before = camp({ ...AMULET, class: 'Fighter', silenced: true })
    const after = accepted(before, USE, undefined, {}, [used, MAPPED])
    expect(floorOf(after)).toEqual(floorOf(map(camp())))
    expect(after.roster).toEqual(before.roster)
  })
  test('装備していなければ拒否する', () => {
    const inventory = (AMULET.inventory ?? []).map((entry) => ({ ...entry, equipped: false }))
    expectRejected(camp({ inventory }), USE, 'NotEquipped')
  })
  test('街では使えない', () => {
    const { game } = walkIn(MAP, ({ first }) => Object.assign(first, AMULET), { mode: 'Town' })
    expectRejected(game, USE, 'ItemNotUsableHere')
  })
})

test('REQ-101: 唱えられなければ拒否する', () => {
  expectRejected(camp({ mp: { Mage: [0, 2, 2, 2, 2, 2, 2], Priest: full() } }), CAST, 'NoPoints')
  expectRejected(camp({ silenced: true }), CAST, 'Silenced')
})
