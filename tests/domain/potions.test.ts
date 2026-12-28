import { describe, expect, test } from 'vitest'
import type { CombatAction } from '../../src/domain/combat.ts'
import type { CombatState, Game } from '../../src/domain/game.ts'
import { currentAgility, initiativeOf } from '../../src/domain/memberEffects.ts'
import type { Command } from '../../src/domain/turn.ts'
import type { Character } from '../../src/generated/save-data.ts'
import {
  askedFor,
  DEFEND,
  FIGHT,
  fighting,
  FOE,
  foesOf,
  group,
  HERO,
  holding,
  miss,
  perform,
  round,
  seen,
  withFoe,
} from './fights.ts'
import { addMember, gameIn, queuedDice, tables } from './games.ts'
import { accepted, expectRejected, find } from './operate.ts'

// 呪文にない効果の品: 迅速の薬（REQ-261）、武器強化の巻物（REQ-262）、呪いを解く巻物（REQ-263）。Issue #130

const ITEM = 1700
const using = withFoe({ sleepable: true, resists: [], spellImmunity: 0 })
const agile = (agility: number): Partial<Character> => ({
  attributes: { strength: 10, iq: 8, piety: 5, vitality: 10, agility, luck: 10 },
})
const heldBy = (game: Game, id = 1) => find(game, id).inventory.map(({ item }) => item.definitionId)
/** 次のラウンドの入力待ちにする */
const again = (game: Game): Game => ({ ...game, phase: { kind: 'Input' } })

describe('REQ-261: 迅速の薬', () => {
  const drink: CombatAction = { type: 'Use', item: ITEM }
  const quickened = (count: number): Partial<CombatState> => ({
    quickened: Array.from({ length: count }, () => ({ character: 1, initiative: -4, agility: 1 })),
  })
  /** ウサギと同じ順番（0）になる、振った値の数 */
  const firstRolls = (agility: number, count: number) => {
    const game = fighting([agile(agility)], { groups: [group(9)], using, state: quickened(count) })
    const { delay, min } = initiativeOf(game, find(game, 1), tables)
    return Array.from({ length: 10 }, (_, roll) => Math.max(min, roll + delay)).filter((n) => n === 0).length
  }

  test('飲んだ者だけの行動が早まり、壊れる', () => {
    const before = fighting([holding('quicken-potion'), {}], { groups: [group(9)], using })
    const answers = { ...miss, ...seen(2), MemberInitiative: [0], ItemBreaks: [true] }
    const { game, events } = perform(before, round(drink, DEFEND), answers, using)
    expect(events).toContainEqual({ type: 'Quickened', character: 1 })
    expect(game.combat?.quickened).toEqual([{ character: 1, initiative: -4, agility: 1 }])
    expect(heldBy(game)).toEqual(['broken-item'])
  })
  test.each([
    [10, [0, 5, 9, 10]],
    [18, [0, 9, 10, 10]],
  ])('素早さ %i の者が、必ず先に動くボスに追いつく確率（10回中）は、本数ごとに %j', (agility, chances) => {
    expect([0, 1, 2, 3].map((count) => firstRolls(agility, count))).toEqual(chances)
  })
  test.each([
    [10, 2, 12],
    [17, 2, 18],
    [18, 1, 18],
  ])('素早さ %i の者が %i 本飲むと、素早さは %i（上限 18）', (agility, count, expected) => {
    const game = fighting([agile(agility)], { groups: [group(9)], using, state: quickened(count) })
    expect(currentAgility(game, find(game, 1), tables)).toBe(expected)
    expect(find(game, 1).attributes.agility).toBe(agility)
  })
  test('ほかの者の順番は変わらない', () => {
    const game = fighting([{}, {}], { groups: [group(9)], using, state: quickened(3) })
    expect(initiativeOf(game, find(game, 2), tables)).toEqual({ delay: 0, min: 1 })
  })
  test('上がった素早さは、隠れる確率にも効く', () => {
    const chanceOf = (count: number) => {
      const game = fighting([{ class: 'Thief' }], { groups: [group(9)], using, state: quickened(count) })
      const answers = { ...miss, ...seen(), MemberInitiative: [9], Hides: [false] }
      return askedFor(perform(game, round({ type: 'Hide' }), answers, using).asked, 'Hides')[0] ?? NaN
    }
    expect(chanceOf(2) - chanceOf(0)).toBeCloseTo(0.06)
  })
  test('重ねて飲むと、前の分に足される', () => {
    const potion = holding('quicken-potion')
    const before = fighting([potion], { groups: [group(9)], using, state: quickened(1) })
    const answers = { ...miss, ...seen(), MemberInitiative: [0], ItemBreaks: [true] }
    expect(perform(before, round(drink), answers, using).game.combat?.quickened).toHaveLength(2)
  })
  test('敵がもういなければ、飲まない', () => {
    const potion = holding('quicken-potion', ITEM + 1)
    const before = fighting([holding('halito-scroll'), potion], { groups: [group(1)], using })
    const burn: CombatAction = { type: 'Use', item: ITEM, target: { monsterParty: FOE, group: 0 } }
    const { game, events } = perform(
      before,
      round(burn, { type: 'Use', item: ITEM + 1 }),
      {
        ...{ MemberInitiative: [0, 1], MonsterInitiative: [9], MonsterTarget: [0] },
        ...{ ItemBreaks: [true], SpellAmount: [8] },
        ...{ ChestTrapKind: [0], ChestGold: [1, 1], ChestGoldMultiplier: [1], ChestHasItem: [false] },
      },
      using,
    )
    expect(events).toContainEqual({ type: 'CombatWon' })
    expect(heldBy(game, 2)).toEqual(['quicken-potion'])
  })
})

describe('REQ-262: 武器強化の巻物', () => {
  const sharpened = [{ character: 1, hit: 2, damage: 4 }]
  /** 命中の上限と下限に届かない AC */
  const armored = withFoe({ sleepable: true, resists: [], spellImmunity: 0, ac: 0 })
  const use = (ally: number, item = ITEM): CombatAction => ({ type: 'Use', item, ally })
  /** 1人目が打ち、必ず当たって、ダイスは 1 が出る */
  const strikeWith = (
    member: Partial<Character>,
    state: Partial<CombatState>,
    action: CombatAction = FIGHT,
    back = false,
  ) => {
    const front = back ? [{}, {}, {}] : []
    const game = fighting([...front, member], { groups: [group(99)], using: armored, state })
    const idle = front.map(() => DEFEND)
    const answers = {
      ...{ ...miss, ...seen(front.length + 1), MemberInitiative: [0] },
      ...{ MemberHits: [true], MemberDamage: member.inventory ? [1] : [1, 1] },
    }
    const { asked, events, game: after } = perform(game, round(...idle, action), answers, armored)
    const hit = events.find((event) => event.type === 'MemberAttacked')
    return { chance: askedFor(asked, 'MemberHits')[0] ?? NaN, damage: hit?.damage ?? NaN, after }
  }

  test('仲間1人の打撃を強め、壊れる', () => {
    const before = fighting([holding('sharpen-scroll'), {}], { groups: [group(9)], using })
    const answers = { ...miss, ...seen(2), MemberInitiative: [0], ItemBreaks: [true] }
    const { game, events } = perform(before, round(use(2), DEFEND), answers, using)
    expect(events).toContainEqual({ type: 'Sharpened', character: 2, hit: 2, damage: 4 })
    expect(game.combat?.sharpened).toEqual([{ character: 2, hit: 2, damage: 4 }])
    expect(heldBy(game)).toEqual(['broken-item'])
  })
  test.each([
    ['素手', {}],
    ['剣', { inventory: [{ ...holding('long-sword').inventory?.[0], equipped: true }] }],
  ])('%s の打撃に、命中 +2 とダメージ +4 が加わる', (_label, change) => {
    const member = change as Partial<Character>
    const plain = strikeWith(member, {})
    const strong = strikeWith(member, { sharpened })
    expect(strong.chance - plain.chance).toBeCloseTo(0.1)
    expect(strong.damage - plain.damage).toBe(4)
  })
  test('後列から投げても、命中とダメージが増える', () => {
    const dart = { inventory: [{ ...holding('dart').inventory?.[0], equipped: true }] } as Partial<Character>
    const thrower: Partial<Character> = { ...dart, class: 'Thief' }
    const plain = strikeWith(thrower, {}, FIGHT, true)
    const strong = strikeWith(thrower, { sharpened: [{ character: 4, hit: 2, damage: 4 }] }, FIGHT, true)
    const percent = tables.classAbilities.classes.find(({ id }) => id === 'Thief')?.throwDamagePercent ?? NaN
    expect(strong.chance - plain.chance).toBeCloseTo(0.1)
    expect(plain.damage).toBe(Math.round(percent / 100))
    expect(strong.damage).toBe(Math.round((5 * percent) / 100))
  })
  test('ほかの者の打撃は変わらない', () => {
    const others = strikeWith({}, { sharpened: [{ character: 2, hit: 2, damage: 4 }] })
    expect(others.damage).toBe(strikeWith({}, {}).damage)
  })
  test('もう強まっている者には使えない', () => {
    const before = fighting([holding('sharpen-scroll')], { groups: [group(9)], using, state: { sharpened } })
    expectRejected(before, round(use(1)), 'AlreadySharpened')
  })
  test('同じラウンドに2人が同じ仲間へ使ったら、後の者は使わず、巻物も壊れない', () => {
    const before = fighting([holding('sharpen-scroll'), holding('sharpen-scroll', ITEM + 1)], {
      ...{ groups: [group(9)], using },
    })
    const answers = { ...miss, ...seen(2), MemberInitiative: [0, 0], ItemBreaks: [true] }
    const { game, events } = perform(before, round(use(1), use(1, ITEM + 1)), answers, using)
    expect(events).toContainEqual({ type: 'SharpenedBefore', character: 2, ally: 1 })
    expect(game.combat?.sharpened).toHaveLength(1)
    expect(heldBy(game, 2)).toEqual(['sharpen-scroll'])
  })
  test('別の仲間に使っても、前の者の効果は残る', () => {
    const before = fighting([holding('sharpen-scroll'), {}], {
      groups: [group(9)],
      using,
      state: { sharpened },
    })
    const answers = { ...miss, ...seen(2), MemberInitiative: [0], ItemBreaks: [true] }
    const { game } = perform(before, round(use(2), DEFEND), answers, using)
    expect(game.combat?.sharpened.map(({ character }) => character)).toEqual([1, 2])
  })
  test('使ったラウンドのうちに、強まった仲間の打撃に効く', () => {
    const before = fighting([holding('sharpen-scroll'), {}], { groups: [group(99)], using })
    const { events } = perform(
      before,
      round(use(2), FIGHT),
      {
        ...{ ...miss, ...seen(2), MemberInitiative: [0, 5], ItemBreaks: [true] },
        ...{ MemberHits: [true], MemberDamage: [1, 1] },
      },
      using,
    )
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'MemberAttacked', character: 2, damage: 6 }),
    )
  })
  test('弓の打撃にも効く', () => {
    const [bow] = holding('long-bow').inventory ?? []
    const [arrow] = holding('arrow', ITEM + 1).inventory ?? []
    if (!bow || !arrow) throw new Error('品がない')
    const archer = { inventory: [{ ...bow, equipped: true }, arrow] }
    const [plain, strong] = [strikeWith(archer, {}), strikeWith(archer, { sharpened })]
    expect(strong.chance - plain.chance).toBeCloseTo(0.1)
    expect(strong.damage - plain.damage).toBe(4)
  })
  test('バックスタブでは、倍率を掛ける前に足す', () => {
    const stab: CombatAction = { type: 'Backstab', target: { monsterParty: FOE, group: 0 } }
    const damageOf = (state: Partial<CombatState>) => {
      const game = fighting([{ class: 'Thief' }], {
        ...{ groups: [group(99)], using, state: { hiddenCharacters: [1], ...state } },
      })
      const answers = { ...seen(), MemberInitiative: [0], MemberHits: [true], MemberDamage: [1, 1] }
      const { events } = perform(game, round(stab), answers, using)
      return events.find((event) => event.type === 'MemberAttacked')?.damage ?? NaN
    }
    const { damageMultiplier } = tables.combat.backstab.classes.find(({ id }) => id === 'Thief') ?? {}
    expect(damageOf({ sharpened })).toBe(Math.round(6 * (damageMultiplier ?? NaN)))
    expect(damageOf({})).toBe(Math.round(2 * (damageMultiplier ?? NaN)))
  })
  test('敵がもういなければ使わず、巻物も減らない', () => {
    const scroll = holding('sharpen-scroll', ITEM + 1)
    const before = fighting([holding('halito-scroll'), scroll], { groups: [group(1)], using })
    const burn: CombatAction = { type: 'Use', item: ITEM, target: { monsterParty: FOE, group: 0 } }
    const { game } = perform(
      before,
      round(burn, use(1, ITEM + 1)),
      {
        ...{ MemberInitiative: [0, 1], MonsterInitiative: [9], MonsterTarget: [0] },
        ...{ ItemBreaks: [true], SpellAmount: [8] },
        ...{ ChestTrapKind: [0], ChestGold: [1, 1], ChestGoldMultiplier: [1], ChestHasItem: [false] },
      },
      using,
    )
    expect(heldBy(game, 2)).toEqual(['sharpen-scroll'])
  })
  test('死亡した仲間には使えない', () => {
    const before = fighting([holding('sharpen-scroll'), { status: 'Dead', hp: 0 }], {
      ...{ groups: [group(9)], using },
    })
    expectRejected(before, round(use(2)), 'AllyDead')
  })
  test('次のラウンドにも続く', () => {
    const { after } = strikeWith({}, { sharpened })
    expect(again(after).combat?.sharpened).toEqual(sharpened)
    expect(foesOf(after)?.[0]?.members[0]?.hp).toBeLessThan(99)
  })
})

describe('REQ-263: 呪いを解く巻物', () => {
  const BOUND = 1800
  const cursed = (definitionId: string, curseKnown = true, equipped = true) => ({
    ...{ item: { id: BOUND, definitionId, quantity: 1, curseKnown }, equipped },
  })
  const scroll = holding('unbind-scroll').inventory ?? []
  const camp = (user: Partial<Character>, ally: Partial<Character> = {}, mode: Game['mode'] = 'Camp'): Game =>
    gameIn(mode, (save) => {
      Object.assign(save.roster[0] ?? {}, HERO, { inventory: scroll }, user)
      addMember(save, { ...HERO, ...ally })
      save.party.activeEffects = []
    })
  const use = (ally: number, bound?: number): Command => ({
    ...{ type: 'UseItem', character: 1, item: ITEM, ally },
    ...(bound !== undefined && { bound }),
  })
  const events = (character: number) => [
    { type: 'ItemUsed' as const, character: 1, definitionId: 'unbind-scroll' },
    {
      ...{ type: 'ItemBroke' as const, character: 1 },
      ...{ definitionId: 'unbind-scroll', becomes: 'broken-item' },
    },
    { type: 'Unbound' as const, character, item: BOUND },
  ]
  const breaking = () => queuedDice({ ItemBreaks: [true] }).dice

  test('仲間の呪われた装備が外れ、呪いは残る', () => {
    const before = camp({}, { inventory: [cursed('long-sword-minus-1')] })
    const after = accepted(before, use(2, BOUND), breaking(), {}, events(2))
    expect(find(after, 2).inventory).toEqual([cursed('long-sword-minus-1', true, false)])
    expect(heldBy(after)).toEqual(['broken-item'])
  })
  test('自分の装備も外せる。巻物は壊れたままになる', () => {
    const before = camp({ inventory: [...scroll, cursed('long-sword-minus-1')] })
    const after = accepted(before, use(1, BOUND), breaking(), {}, events(1))
    expect(heldBy(after)).toEqual(['broken-item', 'long-sword-minus-1'])
    expect(find(after, 1).inventory[1]?.equipped).toBe(false)
  })
  test('属性が合わずに呪われた品は、外すと呪いが消える', () => {
    const before = camp({}, { alignment: 'Good', inventory: [cursed('evil-helm-plus-2')] })
    const after = accepted(before, use(2, BOUND), breaking(), {}, events(2))
    expect(find(after, 2).inventory).toEqual([cursed('evil-helm-plus-2', false, false)])
  })
  test('動けない仲間の装備も外せる', () => {
    const before = camp({}, { status: 'Paralyzed', inventory: [cursed('long-sword-minus-1')] })
    accepted(before, use(2, BOUND), breaking(), {}, events(2))
  })
  test.each([
    ['外す品を選んでいない', camp({}, { inventory: [cursed('long-sword-minus-1')] }), use(2), 'NotStuck'],
    ['呪われていない装備', camp({}, { inventory: [cursed('long-sword', false)] }), use(2, BOUND), 'NotStuck'],
    [
      '装備していない呪われた品',
      camp({}, { inventory: [cursed('long-sword-minus-1', true, false)] }),
      use(2, BOUND),
      'NotStuck',
    ],
    ['相手が持っていない品', camp({}), use(2, BOUND), 'NotStuck'],
    [
      '相手が死亡している',
      camp({}, { status: 'Dead', hp: 0, inventory: [cursed('long-sword-minus-1')] }),
      use(2, BOUND),
      'AllyDead',
    ],
    [
      '街',
      camp({}, { inventory: [cursed('long-sword-minus-1')] }, 'Town'),
      use(2, BOUND),
      'ItemNotUsableHere',
    ],
  ] as const)('%s なら拒否し、巻物は減らない', (_label, game, command, reason) => {
    expectRejected(game, command, reason)
  })
})

test('迅速の薬と武器強化の巻物は、戦闘だけで使える', () => {
  for (const id of ['quicken-potion', 'sharpen-scroll']) {
    const game = gameIn('Camp', (save) => {
      Object.assign(save.roster[0] ?? {}, HERO, holding(id))
    })
    expectRejected(game, { type: 'UseItem', character: 1, item: ITEM, ally: 1 }, 'ItemNotUsableHere')
  }
})
