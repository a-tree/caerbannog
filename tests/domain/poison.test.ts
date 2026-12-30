import { describe, expect, test } from 'vitest'
import { combatOf } from '../../src/domain/engagement.ts'
import type { CombatAction } from '../../src/domain/combat.ts'
import type { Direction } from '../../src/domain/cells.ts'
import { itemName } from '../../src/domain/equipment.ts'
import type { Game } from '../../src/domain/game.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { sufferPoison } from '../../src/domain/foePoison.ts'
import { itemRange } from '../../src/domain/itemUse.ts'
import { execute, type Command } from '../../src/domain/turn.ts'
import type { Character, MonsterParty } from '../../src/generated/save-data.ts'
import {
  askedFor,
  DEFEND,
  FIGHT,
  fighting,
  FOE,
  foesOf,
  group,
  HERO,
  miss,
  party,
  perform,
  round,
  seen,
  typesOf,
  withFoe,
  type Answers,
  type Group,
} from './fights.ts'
import { addMember, data, freeze, noDice, noDungeon, queuedDice, rules, tables } from './games.ts'
import { accepted, expectRejected, find } from './operate.ts'
import { floorOf, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// REQ-269〜273: 毒の瓶と、敵の毒（Issue #131）

const VIAL = 1790
const WEAPON = 1700
type Entry = Character['inventory'][number]
type Monsters = NonNullable<Game['dungeon']>['floors'][number]['monsters']
const item = (id: number, definitionId: string, equipped = false, quantity = 1): Entry => ({
  item: { id, definitionId, quantity, curseKnown: false },
  equipped,
})
const coated = (entry: Entry): Entry => ({ ...entry, item: { ...entry.item, coated: true } })
const vial = item(VIAL, 'poison-vial')
const armed = (...inventory: Entry[]): Partial<Character> => ({ ...HERO, inventory })
const coatOf = (game: Game, id = 1) => find(game, id).inventory.map(({ item }) => item.coated ?? false)

/** m1 はレベル1、AC 10 */
const using = withFoe({ xp: 90, resists: [], kind: 'Fighter' })
const poisonedBy = (remainingTurns: number, damage = 1) => ({ poison: { damage, remainingTurns } })
const ill = (hp: number, remainingTurns = 10, monsterId = 'm1'): Group => ({
  ...{ monsterId, identified: true },
  members: [{ hp, status: 'Ok', silenced: false, ...poisonedBy(remainingTurns) }],
})
const FRESH = rules.foePoison.turns

describe('REQ-269: 武器に塗る', () => {
  const camping = (first: Partial<Character>, edit: (parts: Parts) => void = () => undefined) =>
    walkIn(
      ['------', '|<>..|', '|.@..|', '------'],
      (parts) => {
        Object.assign(parts.first, first)
        edit(parts)
      },
      { mode: 'Camp' },
    ).game
  const use = (ally = 1): Command => ({ type: 'UseItem', character: 1, item: VIAL, ally })

  test.each(['long-sword', 'dagger', 'dart', 'long-bow', 'light-crossbow'])(
    '%s に塗ると、瓶はなくなり、turn は進まない',
    (weapon) => {
      const game = camping(armed(item(WEAPON, weapon, true), vial))
      const after = accepted(game, use(), noDice, {}, [
        { type: 'ItemUsed', character: 1, definitionId: 'poison-vial' },
        { type: 'WeaponCoated', character: 1, definitionId: weapon },
      ])
      expect(find(after, 1).inventory).toEqual([coated(item(WEAPON, weapon, true))])
      expect(after.turn).toBe(game.turn)
      const [entry] = find(after, 1).inventory
      expect(entry && itemName(entry.item, tables)).toContain('(毒)')
    },
  )
  test('仲間の武器にも塗れる', () => {
    const game = camping(armed(vial), ({ save }) => {
      addMember(save, armed(item(WEAPON, 'long-sword', true)))
    })
    const { game: after } = perform(game, use(2), {}, tables)
    expect([find(after, 1).inventory, coatOf(after, 2)]).toEqual([[], [true]])
  })
  test('重ねて塗れず、瓶も減らない', () => {
    expectRejected(camping(armed(coated(item(WEAPON, 'long-sword', true)), vial)), use(), 'AlreadyCoated')
  })
  test('素手の者と、装備していない武器と、属性の合わない武器には塗れない', () => {
    expectRejected(camping(armed(vial)), use(), 'NoWeaponToCoat')
    expectRejected(camping(armed(item(WEAPON, 'long-sword'), vial)), use(), 'NoWeaponToCoat')
    const shuriken = item(WEAPON, 'shuriken', true)
    shuriken.item.curseKnown = true
    const ninja: Partial<Character> = { class: 'Ninja', alignment: 'Good' }
    expectRejected(camping({ ...armed(shuriken, vial), ...ninja }), use(), 'NoWeaponToCoat')
  })
  test('死亡した仲間の武器には塗れない', () => {
    const game = camping(armed(vial), ({ save }) => {
      addMember(save, { ...armed(item(WEAPON, 'long-sword', true)), status: 'Dead', hp: 0 })
    })
    expectRejected(game, use(2), 'AllyDead')
  })
  test('武器でない品に塗ってあれば、おかしい状態とみなす', () => {
    const broken = camping(armed(coated(vial)))
    expect(findViolations(broken, data)).toMatchObject([{ rule: 'SHAPE' }])
  })
})

describe('REQ-270, 271: 塗った武器で戦う', () => {
  const SWORD = coated(item(WEAPON, 'long-sword', true))
  const HIT: Answers = { ...miss, ...seen(), MemberInitiative: [0], MemberHits: [true], MemberDamage: [1] }
  const strike = (game: Game, answers: Answers, table = using) =>
    perform(game, round(FIGHT), { ...HIT, ...answers }, table)

  test('ダメージを与えると、ラウンドの終わりから 1 ずつ減る。塗った毒は、戦闘の間は残る', () => {
    const game = fighting([armed(SWORD)], { groups: [group(30)], using })
    const { game: after, events, asked } = strike(game, { FoeResistsPoison: [false] })
    const foe = { monsterId: 'm1', identified: true }
    expect(events).toContainEqual({ type: 'FoePoisoned', foe, outcome: 'Poisoned' })
    expect(askedFor(asked, 'FoeResistsPoison')).toEqual([0.05])
    expect(foesOf(after)?.[0]?.members[0]).toMatchObject({ hp: 28, ...poisonedBy(FRESH - 1) })
    expect(coatOf(after)).toEqual([true])
  })
  test('当たらなければ、毒の判定をしない', () => {
    const game = fighting([armed(SWORD)], { groups: [group(30)], using })
    const { asked } = strike(game, { MemberHits: [false], MemberDamage: [] })
    expect(askedFor(asked, 'FoeResistsPoison')).toEqual([])
  })
  test('倒したら、毒の判定をしない', () => {
    // 戦闘が続くように、もう1グループを置く
    const groups = [group(1), group(30, ['Ok'], 'm2')]
    const answers = { MonsterTarget: [0, 0], MonsterInitiative: [9, 9] }
    const { asked } = strike(fighting([armed(SWORD)], { groups, using }), answers)
    expect(askedFor(asked, 'FoeResistsPoison')).toEqual([])
  })
  test('防がれたら、毒にならない', () => {
    const game = fighting([armed(SWORD)], { groups: [group(30)], using })
    const { game: after, events } = strike(game, { FoeResistsPoison: [true] })
    expect(events).toContainEqual(expect.objectContaining({ type: 'FoePoisoned', outcome: 'Resisted' }))
    expect(foesOf(after)?.[0]?.members[0]?.poison).toBeUndefined()
  })
  test('もう毒を受けている相手には判定せず、期限も延びない', () => {
    const game = fighting([armed(SWORD)], { groups: [ill(30, 5)], using })
    const { game: after, events } = strike(game, {})
    expect(typesOf(events)).not.toContain('FoePoisoned')
    expect(foesOf(after)?.[0]?.members[0]).toMatchObject(poisonedBy(4))
  })
  test.each([
    ['アンデッド', withFoe({ kind: 'Undead', resists: [] })],
    ['魔法生物', withFoe({ kind: 'Enchanted', resists: [] })],
    ['毒を防ぐ敵', withFoe({ kind: 'Fighter', resists: ['Poison'] })],
  ])('%s には、判定せずに効かない。正体が分からなければ、防がれたとだけ教える', (_label, table) => {
    for (const [identified, outcome] of [
      [true, 'Immune'],
      [false, 'Resisted'],
    ]) {
      const groups = [{ ...group(30), identified: identified === true }]
      const { events } = strike(fighting([armed(SWORD)], { groups, using: table }), {}, table)
      expect(events).toContainEqual(expect.objectContaining({ type: 'FoePoisoned', outcome }))
    }
  })
  test.each([
    [10, 0.5],
    [30, 0.95],
  ])('レベル %i の敵が防ぐ確率は %d', (count, chance) => {
    const table = withFoe({ kind: 'Fighter', resists: [], hp: { count, sides: 8, bonus: 0 } })
    const game = fighting([armed(SWORD)], { groups: [group(30)], using: table })
    const { asked } = strike(game, { FoeResistsPoison: [true] }, table)
    expect(askedFor(asked, 'FoeResistsPoison')).toEqual([chance])
  })
  test('逃げても落ちる。装備していない武器に塗った毒は残る', () => {
    const spare = coated(item(WEAPON + 1, 'dagger'))
    const game = fighting([armed(SWORD, spare)], { groups: [ill(30)], using })
    const answers = { FleeSucceeds: [true], FleeCell: [0] }
    const { game: after } = perform(game, { type: 'Flee' }, answers, using)
    expect(coatOf(after)).toEqual([false, true])
    // 敵の毒は、戦闘を抜けても残る
    expect(foesOf(after)?.[0]?.members[0]).toMatchObject({ hp: 29, ...poisonedBy(9) })
  })
  test('塗った武器が壊れて別の品になったら、毒は残らない', () => {
    // 盗賊の短刀は、特別な力を使うと必ず壊れる
    const dagger = coated(item(WEAPON, 'thieves-dagger', true))
    const { game } = walkIn(
      ['------', '|<>..|', '|.@..|', '------'],
      ({ first }) => Object.assign(first, armed(dagger), { class: 'Thief' }),
      { mode: 'Camp' },
    )
    const use: Command = { type: 'UseItem', character: 1, item: WEAPON }
    const { game: after } = perform(game, use, { ItemBreaks: [true] }, tables)
    expect(find(after, 1).inventory).toMatchObject([{ item: { definitionId: 'broken-item' } }])
    expect(coatOf(after)).toEqual([false])
  })
  test('戦闘で全滅しても落ちる', () => {
    const game = fighting([{ ...armed(SWORD), hp: 1, poisoned: true }], { groups: [group(30)], using })
    const { game: after } = perform(
      game,
      round(DEFEND),
      { MonsterTarget: [0], MonsterInitiative: [9], MonsterHits: [false] },
      using,
    )
    expect([after.mode, coatOf(after)]).toEqual(['Town', [false]])
  })
})

const changeMonsters = (game: Game, change: (monsters: Monsters) => Monsters, depth = 1): Game => ({
  ...game,
  dungeon: game.dungeon && {
    ...game.dungeon,
    floors: game.dungeon.floors.map((floor) =>
      floor.depth === depth ? { ...floor, monsters: change(floor.monsters) } : floor,
    ),
  },
})
/** 戦いに加われない所に、毒で倒れる寸前の組を足す */
const withBystander = (game: Game): Game =>
  changeMonsters(game, (monsters) => [...monsters, party(6, 3, FOE + 5, [ill(1)])])
/** 戦っている敵を、倒されずにいなくなった状態にする */
const emptied = (game: Game): Game =>
  changeMonsters(game, (monsters) =>
    monsters.map((m) => ({
      ...m,
      groups: m.groups.map((g) => ({ ...g, members: g.members.map((one) => ({ ...one, hp: 0 })) })),
    })),
  )

describe('REQ-272, 273: 戦闘での毒', () => {
  const wait = (game: Game, answers: Answers = {}) =>
    perform(game, round(DEFEND), { ...miss, ...seen(), ...answers }, using)
  const reward: Answers = {
    ...{ ChestTrapKind: [0], ChestGold: [1, 1], ChestGoldMultiplier: [1], ChestHasItem: [false] },
  }

  test('期限が来たら治る', () => {
    const { game } = wait(fighting([{}], { groups: [ill(30, 1)], using }))
    expect(foesOf(game)?.[0]?.members[0]).toEqual({ hp: 29, status: 'Ok', silenced: false })
  })
  test('毒で倒れると、その戦闘に勝ち、同じ経験値と宝箱を得る', () => {
    const game = fighting([{}], { groups: [ill(1)], using })
    const { game: after, events } = wait(game, { ...reward, Identifies: [] })
    expect(typesOf(events).slice(-4)).toEqual(['FoesSuccumbed', 'CombatWon', 'XpGained', 'ChestLeft'])
    expect(find(after, 1).xp).toBe(90)
    expect([after.mode, floorOf(after).monsters]).toEqual(['Exploration', []])
  })
  test('参加していない組が毒で倒れたら、経験値と報酬を、戦闘の終わりに得る', () => {
    const before = fighting([{}], { groups: [group(30)], using })
    const game = withBystander(before)
    const { game: after, events } = wait(game)
    expect(typesOf(events)).toContain('FoesSuccumbed')
    expect(typesOf(events)).not.toContain('XpGained')
    expect(after.combat).toMatchObject({ xp: 90, fallen: [], poisonedElsewhere: [{ x: 6, y: 3 }] })
    expect(events).toContainEqual(expect.objectContaining({ type: 'FoesSuccumbed', elsewhere: true }))
    expect(floorOf(after).monsters.map(({ id }) => id)).toEqual([FOE])
  })
  /** 参加していない組が、毒で倒れた次のラウンド */
  const afterBystander = (members: Partial<Character>[]) => {
    const before = withBystander(fighting(members, { groups: [group(30)], using }))
    const { game } = perform(
      before,
      round(...members.map(() => DEFEND)),
      { ...miss, ...seen(members.length) },
      using,
    )
    return { ...game, phase: { kind: 'Input' as const } }
  }
  const chestAt = (game: Game) => floorOf(game).chests.map(({ x, y }) => ({ x, y }))
  test('参加していない組の宝箱は、逃走でも、呪文で抜けても出る', () => {
    const fled = perform(
      afterBystander([{}]),
      { type: 'Flee' },
      { FleeSucceeds: [true], FleeCell: [0], ...reward },
      using,
    )
    expect(typesOf(fled.events)).toEqual(['Fled', 'XpGained', 'ChestLeft'])
    const mage: Partial<Character> = {
      ...{ class: 'Mage', level: 13, knownSpells: ['malor'] },
      mp: { Mage: [0, 0, 0, 0, 0, 0, 1], Priest: [0, 0, 0, 0, 0, 0, 0] },
      maxMp: { Mage: [1, 1, 1, 1, 1, 1, 1], Priest: [0, 0, 0, 0, 0, 0, 0] },
    }
    const answers = { MemberInitiative: [0], MonsterInitiative: [9], MonsterTarget: [0], TeleportCell: [0] }
    const malor = round({ type: 'Cast', spell: 'malor' })
    const gone = perform(afterBystander([mage]), malor, { ...answers, ...reward }, using)
    expect(typesOf(gone.events)).toEqual(['SpellCast', 'Relocated', 'XpGained', 'ChestLeft'])
    for (const { game } of [fled, gone]) expect(chestAt(game)).toEqual([{ x: 6, y: 3 }])
  })
  test('REQ-89: 宝箱に化けていた組だったことは、戦闘の外で毒で倒れても覚えている', () => {
    const before = changeMonsters(withBystander(fighting([{}], { groups: [group(30)], using })), (monsters) =>
      monsters.map((m) => (m.id === FOE + 5 ? { ...m, mimic: true as const } : m)),
    )
    expect(combatOf(wait(before).game).poisonedElsewhere).toEqual([
      expect.objectContaining({ x: 6, y: 3, mimic: true }),
    ])
  })
  test('戦っていた敵に全員逃げられたら、参加していない組が倒れていても、勝利とはしない', () => {
    const game = afterBystander([{}])
    // 逃げ出した敵と同じ、倒されずに hp 0 の状態にする
    const { game: after, events } = perform(emptied(game), round(DEFEND), reward, using)
    expect(typesOf(events)).toEqual(['AllFoesFled', 'XpGained', 'ChestLeft'])
    expect(chestAt(after)).toEqual([{ x: 6, y: 3 }])
  })
  test('同じグループの2体が同時に倒れたら、2体分になる。打撃で倒した者は、二重に数えない', () => {
    const pair: Group = { ...ill(1), members: [...ill(1).members, ...ill(1).members] }
    const both = wait(fighting([{}], { groups: [pair], using }), {
      ...{ ...reward, MonsterTarget: [0, 0], MonsterInitiative: [9, 9], MonsterHits: [false, false] },
      Identifies: [],
    })
    expect(both.events).toContainEqual(expect.objectContaining({ type: 'FoesSuccumbed', count: 2 }))
    expect(find(both.game, 1).xp).toBe(180)

    const sword = armed(item(WEAPON, 'long-sword', true))
    const answers = {
      ...{ ...reward, MemberInitiative: [0], MemberHits: [true], MemberDamage: [1] },
      ...{ MonsterTarget: [0, 0], MonsterInitiative: [9, 9], MonsterHits: [false] },
    }
    const struck = perform(fighting([sword], { groups: [pair], using }), round(FIGHT), answers, using)
    expect(struck.events).toContainEqual(expect.objectContaining({ type: 'FoesSuccumbed', count: 1 }))
    expect(find(struck.game, 1).xp).toBe(180)
  })
  test('味方が毒で全滅したら、敵の毒は進まない', () => {
    const game = fighting([{ hp: 1, poisoned: true }], { groups: [ill(1)], using })
    const answers = { MonsterTarget: [0], MonsterInitiative: [9], MonsterHits: [false] }
    const { events } = perform(game, round(DEFEND), answers, using)
    expect(typesOf(events)).toContain('PartyWiped')
    expect(typesOf(events)).not.toContain('FoesSuccumbed')
  })
  test('ボスが毒で倒れたら、目的を果たす', () => {
    const boss: Group = { ...ill(1), monsterId: 'm2' }
    const game = fighting([{}], { groups: [boss, group(30)], using, boss: true })
    const { events } = perform(
      game,
      round(DEFEND),
      { ...seen(), MonsterTarget: [0, 0], MonsterInitiative: [9, 9], MonsterHits: [false, false] },
      using,
    )
    expect(typesOf(events)).toEqual(expect.arrayContaining(['FoesSuccumbed', 'GoalFulfilled']))
  })
})

const ROWS = ['---------------', '|<>...........|', '|@............|', '|.............|', '---------------']
/** `@` の右 distance マスに、眠っている m1 の組を置く */
function facing(
  inventory: Entry[],
  { distance = 4, ...change }: Partial<MonsterParty> & { distance?: number } = {},
  edit: (parts: Parts) => void = () => undefined,
): Game {
  return walkIn(
    ROWS,
    (parts) => {
      Object.assign(parts.first, armed(...inventory))
      const { x, y } = parts.at('@')
      parts.floor.monsters = [
        { ...party(x + distance, y, FOE, [group(30, ['Asleep'])]), mode: 'IdleAsleep', ...change },
      ]
      edit(parts)
    },
    { scenario: scenarioWithMonsters() },
  ).game
}
const foeIn = (game: Game) => floorOf(game).monsters[0]

describe('REQ-270: 塗った武器での射撃と投擲', () => {
  const shoot: Command = { type: 'Shoot', character: 1, direction: 'Right' }
  const HIT: Answers = { MemberHits: [true], MemberDamage: [2] }
  const racks: [string, Entry[]][] = [
    ['弓', [coated(item(WEAPON, 'long-bow', true)), item(WEAPON + 1, 'arrow', false, 3)]],
    ['ダーツの束', [coated(item(WEAPON, 'dart', true, 3))]],
    ['手元に戻る短刀', [coated(item(WEAPON, 'dagger-plus-2', true))]],
  ]
  test.each(racks)('%s は、当たると毒にし、塗った毒は1回で落ちる', (_label, inventory) => {
    const { game, events } = perform(facing(inventory), shoot, { ...HIT, FoeResistsPoison: [false] }, using)
    expect(typesOf(events)).toEqual(['ShotHit', 'FoePoisoned', 'Noticed'])
    expect(foeIn(game)?.groups[0]?.members[0]).toMatchObject(poisonedBy(FRESH - 1))
    expect(coatOf(game)).not.toContain(true)
  })
  test.each(racks)('%s は、外れても塗った毒が落ちる', (_label, inventory) => {
    const { game } = perform(facing(inventory), shoot, { MemberHits: [false] }, using)
    expect(coatOf(game)).not.toContain(true)
    expect(floorOf(game).items.filter(({ item: { coated: wet } }) => wet)).toEqual([])
  })
})

describe('REQ-270, 271: 射撃の境界', () => {
  const shoot: Command = { type: 'Shoot', character: 1, direction: 'Right' }
  const HIT: Answers = { MemberHits: [true], MemberDamage: [3] }
  const DART = coated(item(WEAPON, 'dart', true, 3))
  test('倒した相手と、もう毒を受けている相手には、毒を判定せず、知らせない', () => {
    const slain = perform(facing([DART], { groups: [group(1), group(8, ['Ok'], 'm2')] }), shoot, HIT, using)
    expect(typesOf(slain.events)).toEqual(['ShotHit', 'XpGained', 'Noticed'])
    const again = perform(facing([DART], { groups: [ill(30)] }), shoot, HIT, using)
    expect(typesOf(again.events)).toEqual(['ShotHit', 'Noticed'])
  })
  test('外れたダーツは、床の塗った束とはまとめない', () => {
    const lying = (parts: Parts) =>
      (parts.floor.items = [{ x: 5, y: 2, item: coated(item(1720, 'dart', false, 3)).item }])
    const { game } = perform(facing([DART], {}, lying), shoot, { MemberHits: [false] }, using)
    expect(floorOf(game).items.map((i) => [i.item.quantity, i.item.coated])).toEqual([
      [3, true],
      [1, undefined],
    ])
  })
  test('移動画面で全滅しても、塗った毒は残る', () => {
    const dying = ({ first }: Parts) => Object.assign(first, { hp: 1, poisoned: true })
    const { game } = perform(facing([DART], {}, dying), { type: 'Wait' }, {}, using)
    expect([game.mode, coatOf(game)]).toEqual(['Town', [true]])
  })
})

test('REQ-269: 塗った束と、塗っていない束は、受け渡しでも拾っても、まとまらない', () => {
  const give: Command = { type: 'GiveItem', from: 1, to: 2, item: WEAPON }
  const plain = item(WEAPON + 1, 'dart', true, 5)
  const wet = coated(item(WEAPON, 'dart', false, 3))
  const rows = ['------', '|<>..|', '|.@..|', '------']
  const camp = walkIn(
    rows,
    ({ first, save }) => {
      Object.assign(first, armed(wet))
      addMember(save, armed(plain))
    },
    { mode: 'Camp' },
  ).game
  expect(find(perform(camp, give, {}, tables).game, 2).inventory).toEqual([plain, wet])
  const { game } = walkIn(rows, ({ first, floor, at }) => {
    Object.assign(first, armed(plain))
    floor.items = [{ ...at('@'), item: wet.item }]
  })
  const { game: after } = perform(game, { type: 'PickUp' }, {}, tables)
  expect(find(after, 1).inventory).toEqual([plain, wet])
})

test('REQ-271: 毒の効かない敵が毒を受けていれば、おかしい状態とみなす', () => {
  const game = facing([], { groups: [ill(8)] })
  const violationsWith = (foe: Parameters<typeof withFoe>[0]) =>
    findViolations(game, { rules, tables: withFoe(foe) })
  expect(violationsWith({ kind: 'Fighter', resists: [] })).toEqual([])
  expect(violationsWith({ kind: 'Undead' })).toMatchObject([{ rule: 'SHAPE' }])
  expect(violationsWith({ kind: 'Fighter', resists: ['Poison'] })).toMatchObject([{ rule: 'SHAPE' }])
})

describe('REQ-271: 瓶を投げる', () => {
  const toss = (direction: Direction = 'Right'): Command => ({
    ...{ type: 'UseItemInField', character: 1, item: VIAL, direction },
  })
  const used = { type: 'ItemUsed', character: 1, definitionId: 'poison-vial' }
  const foe = { monsterId: 'm1', identified: true }

  test('当たると毒にして起こす。ダメージはなく、瓶は残らない', () => {
    const before = facing([vial])
    const answers = { MemberHits: [true], FoeResistsPoison: [false] }
    const { game, events } = perform(before, toss(), answers, using)
    expect(events).toEqual([used, { type: 'FoePoisoned', foe, outcome: 'Poisoned' }, { type: 'Noticed' }])
    // ターンの終わりの毒の分だけ減る
    expect(foeIn(game)).toMatchObject({ mode: 'Hostile', groups: [{ members: [{ hp: 29, status: 'Ok' }] }] })
    expect(find(game, 1).inventory).toEqual([])
    expect(floorOf(game).items).toEqual([])
    expect(game.turn).toBe(before.turn + 1)
  })
  test('外れても、誰もいなくても、瓶はなくなる。相手は気づかない', () => {
    const missed = perform(facing([vial]), toss(), { MemberHits: [false] }, using)
    const thrown = { type: 'ShotMissed', character: 1, thrown: 'poison-vial' }
    expect(missed.events).toEqual([used, { ...thrown, seen: true }])
    expect(foeIn(missed.game)?.mode).toBe('IdleAsleep')
    const empty = perform(facing([vial]), toss('Left'), {}, using)
    expect(empty.events).toEqual([used, { ...thrown, seen: false }])
    for (const { game } of [missed, empty])
      expect([find(game, 1).inventory, floorOf(game).items]).toEqual([[], []])
  })
  test('射程は、武器の投擲と同じ', () => {
    const { throwing } = rules.range
    const answers = { MemberHits: [true], FoeResistsPoison: [true] }
    const near = perform(facing([vial], { distance: throwing }), toss(), answers, using)
    expect(typesOf(near.events)).toContain('FoePoisoned')
    const far = perform(facing([vial], { distance: throwing + 1 }), toss(), {}, using)
    expect(typesOf(far.events)).toEqual(['ItemUsed', 'ShotMissed'])
  })
  test('命中は、クラス、レベル、力と、相手の AC で決まる', () => {
    const table = withFoe({ ac: 2, kind: 'Fighter', resists: [] })
    const chanceOf = (change: Partial<Character> = {}, strength = 10, weakened = 0) => {
      const soft: Group = {
        ...group(30),
        ...(weakened && { weakened: { change: weakened, remainingTurns: 5 } }),
      }
      const game = facing([vial], { groups: [soft] }, ({ first }) => {
        Object.assign(first, change)
        first.attributes = { ...first.attributes, strength }
      })
      const { asked } = perform(game, toss(), { MemberHits: [false] }, table)
      return Number(askedFor(asked, 'MemberHits')[0])
    }
    // 命中 1 で 5%。FIGHTER は 2、NINJA は 6、MAGE は -2。3レベル（MAGE は5レベル）ごとに 1
    const base = chanceOf()
    const differs = (chance: number, points: number) => {
      expect(chance - base).toBeCloseTo(points * 0.05)
    }
    differs(chanceOf({ class: 'Ninja' }), 4)
    differs(chanceOf({ class: 'Mage' }), -4)
    differs(chanceOf({ level: 7 }), 2)
    differs(chanceOf({}, 18), 3)
    differs(chanceOf({}, 3), -3)
    differs(chanceOf({}, 10, 2), 2)
  })
  describe('狙う1体', () => {
    const poisonsIn = (game: Game) =>
      foeIn(game)?.groups[0]?.members.map(({ poison }) => poison !== undefined)
    const trio = (...ills: number[]): Group => ({
      ...group(30),
      members: [0, 1, 2].flatMap((i) => (ills.includes(i) ? ill(30) : group(30)).members),
    })
    const second = ({ save }: Parts) => {
      addMember(save, armed({ ...vial, item: { ...vial.item, id: VIAL + 1 } }))
    }
    const bySecond: Command = { ...toss(), character: 2, item: VIAL + 1 } as Command
    const answers = { MemberHits: [true], FoeResistsPoison: [false] }
    test('投げる者の並び順で決まる', () => {
      const { game } = perform(facing([], { groups: [trio()] }, second), bySecond, answers, using)
      expect(poisonsIn(game)).toEqual([false, true, false])
    })
    test('もう毒を受けていれば、同じグループの、次の毒でない者にする', () => {
      const next = perform(facing([], { groups: [trio(1)] }, second), bySecond, answers, using)
      expect(poisonsIn(next.game)).toEqual([false, true, true])
      const around = perform(facing([], { groups: [trio(1, 2)] }, second), bySecond, answers, using)
      expect(poisonsIn(around.game)).toEqual([true, true, true])
    })
    test('見えない相手なら、選び直さない', () => {
      const dark = ({ floor }: Parts) =>
        (floor.lighting = floor.lighting.map((row) => 'D'.repeat(row.length)))
      const { events } = perform(
        facing([vial], { groups: [trio(0)] }, dark),
        toss(),
        { MemberHits: [true] },
        using,
      )
      // 気づかれたことも教えない（REQ-81）
      expect(events).toEqual([used, { type: 'FoePoisoned', foe: null, outcome: 'Already' }])
    })
  })
  test('MASOPIC の効果は消える', () => {
    const hidden = ({ save }: Parts) =>
      (save.party.activeEffects = [{ spell: 'masopic', duration: 'WholeExpedition', remainingTurns: null }])
    const { game, events } = perform(facing([vial], {}, hidden), toss(), { MemberHits: [false] }, using)
    expect(game.party.activeEffects).toEqual([])
    expect(typesOf(events)).toContain('EffectEnded')
  })
  test('画面に出す射程は、レベルによらず投擲と同じ', () => {
    for (const level of [1, 13]) {
      const thrower = find(
        facing([vial], {}, ({ first }) => Object.assign(first, { level })),
        1,
      )
      expect(itemRange(thrower, VIAL, { rules, tables })).toBe(rules.range.throwing)
    }
  })
  test('グループの全員がもう毒を受けていれば、変わらないと知らせる', () => {
    const { events } = perform(facing([vial], { groups: [ill(30)] }), toss(), { MemberHits: [true] }, using)
    expect(events).toContainEqual({ type: 'FoePoisoned', foe, outcome: 'Already' })
  })
  test('装備している武器の命中は加わらない', () => {
    const chanceWith = (...others: Entry[]) => {
      const { asked } = perform(facing([vial, ...others]), toss(), { MemberHits: [false] }, using)
      return askedFor(asked, 'MemberHits')
    }
    expect(chanceWith(item(WEAPON, 'long-sword-plus-2', true))).toEqual(chanceWith())
  })
})

describe('REQ-272, 273: 移動画面での毒', () => {
  const wait: Command = { type: 'Wait' }
  test('1ターンに 1 減り、期限が来たら治る', () => {
    const groups = [ill(8, 2)]
    const game = facing([], { groups })
    const first = perform(game, wait, {}, using).game
    expect(foeIn(first)?.groups[0]?.members[0]).toMatchObject({ hp: 7, ...poisonedBy(1) })
    const next = perform({ ...first, phase: { kind: 'Input' } }, wait, {}, using).game
    expect(foeIn(next)?.groups[0]?.members[0]).toEqual({ hp: 6, status: 'Ok', silenced: false })
  })
  test('倒れたら除き、経験値を分ける。残りの者には影響しない', () => {
    const groups = [ill(1), group(8, ['Ok'], 'm2')]
    const { game, events } = perform(facing([], { groups }), wait, {}, using)
    expect(events).toEqual([
      { type: 'FoesSuccumbed', foe: { monsterId: 'm1', identified: true }, count: 1, elsewhere: false },
      { type: 'XpGained', amount: 90 },
    ])
    expect(foeIn(game)?.groups.map(({ monsterId }) => monsterId)).toEqual(['m2'])
  })
  test('全滅したら、いたマスに宝箱を残す', () => {
    const answers = {
      ...{ ChestTrapKind: [0], ChestGold: [1, 1], ChestGoldMultiplier: [1], ChestHasItem: [false] },
    }
    const { game, events } = perform(facing([], { groups: [ill(1)] }), wait, answers, using)
    expect(typesOf(events)).toEqual(['FoesSuccumbed', 'XpGained', 'ChestLeft'])
    expect(floorOf(game)).toMatchObject({ monsters: [], chests: [{ x: 5, y: 2 }] })
  })
  test('見えない相手の名前は、教えない', () => {
    const dark = ({ floor }: Parts) => (floor.lighting = floor.lighting.map((row) => 'D'.repeat(row.length)))
    const groups = [ill(1), group(8, ['Ok'], 'm2')]
    const { events } = perform(facing([], { groups }, dark), wait, {}, using)
    expect(events[0]).toEqual({ type: 'FoesSuccumbed', foe: null, count: 1, elsewhere: false })
  })
  test('見える組の中の、透明な者の名前は、教えない', () => {
    const groups = [ill(1), group(8, ['Ok'], 'm2')]
    const invisible = withFoe({ invisible: true, kind: 'Fighter', resists: [] })
    const { events } = perform(facing([], { groups }), wait, {}, invisible)
    expect(events[0]).toMatchObject({ type: 'FoesSuccumbed', foe: null })
  })
  test('ほかの階の毒は、進まない', () => {
    const below = changeMonsters(facing([]), () => [party(3, 2, FOE + 5, [ill(1)])], 2)
    const { dice } = queuedDice({})
    expect(sufferPoison(below, { ...data, tables: using, dice, createDungeon: noDungeon })).toEqual({
      ...{ type: 'Accepted', game: below, events: [] },
    })
  })
  test('キャンプでは減らない', () => {
    const game = facing([], { groups: [ill(8)], mode: 'IdleWandering' })
    const { dice } = queuedDice({})
    const result = execute(freeze(game), { type: 'EnterCamp' }, { ...data, tables: using, dice })
    expect(result.type === 'Accepted' && foeIn(result.game)).toEqual(foeIn(game))
  })
})

test('戦闘中には、瓶を使えない', () => {
  const use: CombatAction = { type: 'Use', item: VIAL, ally: 1 }
  const game = fighting([armed(item(WEAPON, 'long-sword', true), vial)], { groups: [group(9)], using })
  expectRejected(game, round(use), 'ItemNotUsableHere')
})
