import { describe, expect, test } from 'vitest'
import { armorClass } from '../../src/domain/equipment.ts'
import type { Game } from '../../src/domain/game.ts'
import { execute, type Command, type Reason } from '../../src/domain/turn.ts'
import type { Character } from '../../src/generated/save-data.ts'
import { HERO, party, group, perform } from './fights.ts'
import { addMember, freeze, gameIn, MODES, noDice, noDungeon, rules, tables, withPhase } from './games.ts'
import { expectRejected, find } from './operate.ts'
import { floorOf, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// REQ-266, 267: 移動画面での武器の持ち替え（契約の WieldWeapon）

const item = (id: number, definitionId: string, equipped = false, curseKnown = false) => ({
  item: { id, definitionId, quantity: 1, curseKnown },
  equipped,
})
const wield = (id: number | null, character = 1): Command => ({ type: 'WieldWeapon', character, item: id })
const BOW = item(11, 'long-bow', true)
const SWORD = item(12, 'long-sword')
const MAIL = item(13, 'chain-mail', true)
const CURSED = item(11, 'long-sword-minus-1', true, true)
const RACK = [BOW, SWORD, MAIL]

const ROWS = ['---------------', '|<>...........|', '|@............|', '|.............|', '---------------']
const exploring = (change: Partial<Character>, edit?: (parts: Parts) => void): Game =>
  walkIn(
    ROWS,
    (parts) => {
      Object.assign(parts.first, HERO, change)
      edit?.(parts)
    },
    { scenario: scenarioWithMonsters() },
  ).game
const equipped = (game: Game, id = 1) =>
  find(game, id)
    .inventory.filter((e) => e.equipped)
    .map((e) => e.item.id)

describe('REQ-266: 持ち替え', () => {
  test('武器だけが入れ替わる。鎧、持ち物の並び、位置は変わらず、turn が 1 進んでモンスターの番になる', () => {
    const game = exploring({ inventory: RACK })
    const { game: after, events } = perform(game, wield(12), {}, tables)
    expect(find(after, 1).inventory).toEqual([
      item(11, 'long-bow'),
      item(12, 'long-sword', true),
      item(13, 'chain-mail', true),
    ])
    expect(events).toEqual([{ type: 'WeaponWielded', character: 1, definitionId: 'long-sword' }])
    expect(after).toMatchObject({
      ...{ mode: 'Exploration', turn: game.turn + 1 },
      phase: { kind: 'MonsterPhase' },
    })
    expect(after.party.position).toEqual(game.party.position)
  })
  test('素手からも持てる', () => {
    const game = exploring({ inventory: [SWORD, MAIL] })
    expect(equipped(perform(game, wield(12), {}, tables).game)).toEqual([12, 13])
  })
  test('素手になると、武器は外れて持ち物に残り、turn が 1 進む', () => {
    const game = exploring({ inventory: RACK })
    const { game: after, events } = perform(game, wield(null), {}, tables)
    expect(find(after, 1).inventory).toEqual([item(11, 'long-bow'), SWORD, MAIL])
    expect(events).toEqual([{ type: 'WeaponWielded', character: 1, definitionId: null }])
    expect(after.turn).toBe(game.turn + 1)
  })
  test('何も装備していない NINJA になれば、AC が良くなる', () => {
    const game = exploring({ class: 'Ninja', alignment: 'Evil', inventory: [item(11, 'long-sword', true)] })
    const { game: after } = perform(game, wield(null), {}, tables)
    expect(armorClass(find(after, 1), tables)).toBeLessThan(armorClass(find(game, 1), tables))
  })
  test('替わるのは選んだ1人だけ', () => {
    const game = exploring({ inventory: RACK }, ({ save }) => {
      addMember(save, { ...HERO, inventory: [item(21, 'long-bow', true), item(22, 'long-sword')] })
    })
    const { game: after } = perform(game, wield(22, 2), {}, tables)
    expect([equipped(after), equipped(after, 2)]).toEqual([[11, 13], [22]])
  })
  test('敵に見られてキャンプに入れなくても、持ち替えられる。MASOPIC も消えない', () => {
    const game = exploring({ inventory: RACK }, ({ save, floor, at }) => {
      const { x, y } = at('@')
      floor.monsters = [party(x + 4, y, 1600, [group(8)])]
      save.party.activeEffects = [{ spell: 'masopic', remainingTurns: null, duration: 'WholeExpedition' }]
    })
    expectRejected(game, { type: 'EnterCamp' }, 'SeenByHostile')
    const { game: after } = perform(game, wield(12), {}, tables)
    expect(equipped(after)).toEqual([12, 13])
    expect(after.party.activeEffects).toEqual(game.party.activeEffects)
    expect(floorOf(after).monsters).toEqual(floorOf(game).monsters)
  })
  test.each([
    ['元から呪われた', 'long-sword-minus-1'],
    ['属性の合わない', 'evil-sword-plus-3'],
  ])('REQ-119: %s武器なら、呪いが判明し、外せなくなる。turn は進む', (_label, definitionId) => {
    const game = exploring({ alignment: 'Good', inventory: [BOW, item(12, definitionId)] })
    const { game: after, events } = perform(game, wield(12), {}, tables)
    expect(find(after, 1).inventory).toEqual([item(11, 'long-bow'), item(12, definitionId, true, true)])
    expect(events).toEqual([
      { type: 'WeaponWielded', character: 1, definitionId },
      { type: 'CursedItemEquipped', character: 1, item: 12 },
    ])
    expect(after.turn).toBe(game.turn + 1)
    const next = withPhase(after, { kind: 'Input' })
    expectRejected(next, wield(11), 'Stuck')
    expectRejected(next, wield(null), 'Stuck')
  })
  test('REQ-94, 174: ほかの行動と同じく、毒と、続いている効果の期限が進む', () => {
    const game = exploring({ inventory: RACK, poisoned: true }, ({ save }) => {
      save.party.activeEffects = [{ spell: 'milwa', remainingTurns: 9, duration: 'LongTurns' }]
    })
    const { game: after } = perform(game, wield(12), {}, tables)
    expect(find(after, 1).hp).toBeLessThan(find(game, 1).hp)
    expect(after.party.activeEffects).toMatchObject([{ spell: 'milwa', remainingTurns: 8 }])
  })
  test('鎧が呪われていても、武器は持ち替えられる', () => {
    const game = exploring({ inventory: [BOW, SWORD, item(13, 'chain-mail', true, true)] })
    expect(equipped(perform(game, wield(12), {}, tables).game)).toEqual([12, 13])
  })
})

describe('REQ-267: 拒否', () => {
  test.each<[string, Partial<Character>, Command, Reason]>([
    ['持っていない品', { inventory: RACK }, wield(99), 'NoItem'],
    ['鎧', { inventory: [BOW, item(13, 'chain-mail')] }, wield(13), 'NotWeapon'],
    ['装備できない品', { inventory: [BOW, item(13, 'arrow')] }, wield(13), 'NotWeapon'],
    ['クラスが合わない', { class: 'Mage', inventory: [SWORD] }, wield(12), 'WrongClass'],
    ['もう装備している', { inventory: RACK }, wield(11), 'AlreadyEquipped'],
    ['呪いで外せない武器から替える', { inventory: [CURSED, SWORD] }, wield(12), 'Stuck'],
    ['呪いで外せない武器を外す', { inventory: [CURSED, SWORD] }, wield(null), 'Stuck'],
    ['もう素手', { inventory: [SWORD, MAIL] }, wield(null), 'NotEquipped'],
    ['パーティにいない者', { inventory: RACK }, wield(12, 99), 'NotInParty'],
  ])('%s', (_label, change, command, reason) => {
    expectRejected(exploring(change), command, reason)
  })
  test.each([
    ['Asleep', 4],
    ['Paralyzed', 4],
    ['Petrified', 4],
    ['Dead', 0],
  ] as const)('行動可能でない者（%s）は、持つことも外すこともできない', (status, hp) => {
    const game = exploring({ status, hp, inventory: RACK }, ({ save }) => {
      addMember(save, HERO)
    })
    expectRejected(game, wield(12), 'NotOk')
    expectRejected(game, wield(null), 'NotOk')
  })
  test('REQ-168: 行動可能な者が1人もいなければ、できない', () => {
    expectRejected(exploring({ status: 'Asleep', inventory: RACK }), wield(12), 'NoAbleMember')
  })
  test.each(MODES.filter((mode) => mode !== 'Exploration'))('%s ではできない', (mode) => {
    const game = gameIn(mode, ({ roster }) => Object.assign(roster[0] ?? {}, { inventory: RACK }))
    expectRejected(game, wield(12), 'WrongMode')
  })
  test('処理の途中ではできない', () => {
    const game = withPhase(exploring({ inventory: RACK }), { kind: 'MonsterPhase' })
    const context = { dice: noDice, rules, tables, createDungeon: noDungeon }
    expect(execute(freeze(game), wield(12), context)).toEqual({ type: 'Rejected', reason: 'Busy' })
  })
})
