import { describe, expect, test } from 'vitest'
import type { Game } from '../../src/domain/game.ts'
import type { CombatAction } from '../../src/domain/combat.ts'
import type { Command } from '../../src/domain/turn.ts'
import type { Character } from '../../src/generated/save-data.ts'
import { fighting, FOE, group, HERO, holding, miss, party, perform, round, seen, withFoe } from './fights.ts'
import { gameIn, queuedDice, rules, tables } from './games.ts'
import { accepted, expectRejected, find } from './operate.ts'
import { floorOf, scenarioWithMonsters, walkIn } from './walks.ts'

// REQ-102: Issue #129 で足した巻物。どれも、呪文を使えないレベル1の FIGHTER が使う

const ITEM = 1700
const used = (definitionId: string) => ({ type: 'ItemUsed' as const, character: 1, definitionId })
const broke = (definitionId: string) => ({
  ...{ type: 'ItemBroke' as const, character: 1, definitionId, becomes: 'broken-item' },
})
const heldBy = (game: Game) => find(game, 1).inventory.map(({ item }) => item.definitionId)
const breaking = () => queuedDice({ ItemBreaks: [true] }).dice
const USE: Command = { type: 'UseItem', character: 1, item: ITEM }

describe('キャンプで使う', () => {
  const camp = (user: Partial<Character>) =>
    gameIn('Camp', (save) => {
      Object.assign(save.roster[0] ?? {}, { class: 'Fighter' }, user)
      save.party.activeEffects = []
    })
  test.each([
    ['litofeit-scroll', 'litofeit', 'WholeExpedition', null],
    ['basopic-scroll', 'basopic', 'LongTurns', rules.duration.longTurns - 1],
  ] as const)('%s は、%s の効果が続く', (scroll, spell, duration, remainingTurns) => {
    const events = [used(scroll), broke(scroll), { type: 'SpellLasts' as const, spell }]
    const after = accepted(camp(holding(scroll)), USE, breaking(), {}, events)
    expect(after.party.activeEffects).toEqual([{ spell, duration, remainingTurns }])
    expect(heldBy(after)).toEqual(['broken-item'])
  })
  test('緊急避難の巻物は、上り階段へ移り、キャンプを出る', () => {
    const before = walkIn(
      ['---------', '|<..@..>|', '---------'],
      ({ first }) => Object.assign(first, holding('loktofeit-scroll')),
      { scenario: scenarioWithMonsters(), mode: 'Camp' },
    ).game
    const after = accepted(before, USE, breaking(), {}, [
      used('loktofeit-scroll'),
      broke('loktofeit-scroll'),
      { type: 'Relocated', to: 'ReturnPoint' },
    ])
    expect(after).toMatchObject({ mode: 'Exploration', turn: before.turn })
    expect(after.party.position).toEqual({ depth: 1, x: 1, y: 1 })
    expect(heldBy(after)).toEqual(['broken-item'])
  })
  test.each(['kalki-scroll', 'socordi-scroll', 'manifo-scroll', 'kantios-scroll', 'morlis-scroll'])(
    '%s は、キャンプでは使えない',
    (scroll) => {
      expectRejected(camp(holding(scroll)), USE, 'ItemNotUsableHere')
    },
  )
})

describe('戦闘で使う', () => {
  const using = withFoe({ sleepable: true, resists: [], spellImmunity: 0 })
  const use: CombatAction = { type: 'Use', item: ITEM }
  const rest = { MemberInitiative: [0], ...miss, ...seen(1) }
  test('祝福の巻物で、AC が 1 良くなる', () => {
    const before = fighting([holding('kalki-scroll')], { groups: [group(9)], using })
    const { game } = perform(before, round(use), { ...rest, ItemBreaks: [true] }, using)
    expect(game.combat?.acChanges).toMatchObject([{ character: 1, change: -1 }])
    expect(heldBy(game)).toEqual(['broken-item'])
  })
  test('召喚の巻物は、レベル1の者が使っても、弱いモンスターを呼び出す', () => {
    const before = fighting([{ ...holding('socordi-scroll'), level: 1 }], { groups: [group(9)], using })
    const hps = Array<number>(9).fill(1)
    const answers = { ...rest, ItemBreaks: [true], SummonedKind: [0], GroupSize: hps, MonsterHp: hps }
    const { game, events } = perform(before, round(use), answers, using)
    const [called] = game.combat?.summoned ?? []
    const row = tables.monsters.monsters.find(({ id }) => id === called?.monsterId)
    expect(row?.hp.count).toBe(1)
    expect(events).toContainEqual(expect.objectContaining({ type: 'Summoned' }))
    expect(heldBy(game)).toEqual(['broken-item'])
  })
  test('REQ-216: 同じラウンドに2人が使ったら、後の者は使わず、巻物も壊れない', () => {
    const scroll = holding('socordi-scroll')
    const other = scroll.inventory?.map((e) => ({ ...e, item: { ...e.item, id: ITEM + 1 } })) ?? []
    const before = fighting([scroll, { inventory: other }], { groups: [group(9)], using })
    const { game, events } = perform(
      before,
      round(use, { type: 'Use', item: ITEM + 1 }),
      {
        ...{ MemberInitiative: [0, 0], ...miss, ...seen(2) },
        ...{ ItemBreaks: [true], SummonedKind: [0], GroupSize: Array<number>(9).fill(1) },
        MonsterHp: Array<number>(9).fill(1),
      },
      using,
    )
    expect(events).toContainEqual({ type: 'GateClosed', character: 2 })
    expect(heldBy(game)).toEqual(['broken-item'])
    expect(find(game, 2).inventory.map(({ item }) => item.definitionId)).toEqual(['socordi-scroll'])
  })
  test('REQ-216: 順番の前に敵がいなくなったら、召喚の巻物を使わず、壊れない', () => {
    const scroll = holding('socordi-scroll')
    const other = scroll.inventory?.map((e) => ({ ...e, item: { ...e.item, id: ITEM + 1 } })) ?? []
    const before = fighting([holding('halito-scroll'), { inventory: other }], { groups: [group(1)], using })
    const { game, events } = perform(
      before,
      round(
        { type: 'Use', item: ITEM, target: { monsterParty: FOE, group: 0 } },
        { type: 'Use', item: ITEM + 1 },
      ),
      {
        ...{ MemberInitiative: [0, 1], MonsterInitiative: [9], MonsterTarget: [0] },
        ...{ ItemBreaks: [true], SpellAmount: [8] },
        ...{ ChestTrapKind: [0], ChestGold: [1, 1], ChestGoldMultiplier: [1], ChestHasItem: [false] },
      },
      using,
    )
    expect(events).toContainEqual({ type: 'CombatWon' })
    expect(find(game, 2).inventory.map(({ item }) => item.definitionId)).toEqual(['socordi-scroll'])
  })
  test('緊急避難の巻物で、戦闘を抜けて上り階段へ移る', () => {
    const before = fighting([holding('loktofeit-scroll')], { groups: [group(9)], using })
    const { game, events } = perform(
      before,
      round(use),
      { MemberInitiative: [0], MonsterInitiative: [9], MonsterTarget: [0], ItemBreaks: [true] },
      using,
    )
    expect(events).toContainEqual({ type: 'Relocated', to: 'ReturnPoint' })
    expect(game).toMatchObject({ mode: 'Exploration', combat: null })
    expect(heldBy(game)).toEqual(['broken-item'])
  })
  test('REQ-216: 前に呼び出した組が残っていれば、召喚の巻物を使えない', () => {
    const before = fighting([holding('socordi-scroll')], {
      ...{ groups: [group(9)], using },
      state: { summoned: [group(20, ['Ok'], 'm2')] },
    })
    expectRejected(before, round(use), 'AlreadySummoned')
  })
})

describe('REQ-213: 移動画面で、離れた敵に使う', () => {
  const using = withFoe({ sleepable: true, resists: [], spellImmunity: 0, invisible: false })
  const field = (scroll: string) =>
    walkIn(
      ['------------', '|<>........|', '|@.........|', '------------'],
      ({ first, floor, at }) => {
        Object.assign(first, HERO, holding(scroll))
        const { x, y } = at('@')
        floor.monsters = [{ ...party(x + 4, y, FOE, [group(8, ['Ok'])]), mode: 'IdleWandering' }]
      },
      { scenario: scenarioWithMonsters() },
    ).game
  const aim: Command = { type: 'UseItemInField', character: 1, item: ITEM, direction: 'Right' }
  const foe = (game: Game) => floorOf(game).monsters[0]?.groups[0]
  test('麻痺の巻物は、先頭のグループを麻痺させる', () => {
    const { game } = perform(
      field('manifo-scroll'),
      aim,
      { ItemBreaks: [true], FoeWithstands: [false] },
      using,
    )
    expect(foe(game)?.members).toMatchObject([{ status: 'Paralyzed' }])
    expect(heldBy(game)).toEqual(['broken-item'])
  })
  test('混乱の巻物は、気を散らす', () => {
    const { game } = perform(
      field('kantios-scroll'),
      aim,
      { ItemBreaks: [true], FoeWithstands: [false] },
      using,
    )
    expect(foe(game)?.members[0]?.distracted).toBeDefined()
  })
  test('萎縮の巻物は、AC を 3 悪くする', () => {
    const { game } = perform(field('morlis-scroll'), aim, { ItemBreaks: [true] }, using)
    expect(foe(game)).toMatchObject({ weakened: { change: 3 } })
  })
})
