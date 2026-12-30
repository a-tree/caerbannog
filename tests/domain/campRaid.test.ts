import { describe, expect, test } from 'vitest'
import type { Game } from '../../src/domain/game.ts'
import { advance, type Command } from '../../src/domain/turn.ts'
import type { Character, MonsterParty } from '../../src/generated/save-data.ts'
import { FOE, HERO, group, party, perform, typesOf, type Answers } from './fights.ts'
import { character } from '../schema/sample.ts'
import { freeze, noDungeon, queuedDice, rules, tables, withoutBoundary } from './games.ts'
import { find } from './operate.ts'
import { floorOf, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// キャンプ中に turn が進み、敵が近づいて襲うこと（REQ-277〜279、Issue #89）

const ROWS = ['---------', '|<>.....|', '|..@....|', '|.......|', '---------']
const PRIEST: Partial<Character> = {
  ...{ ...HERO, class: 'Priest', knownSpells: ['dios', 'milwa', 'maporfic'] },
  ...{ mp: { Mage: [0, 0, 0, 0, 0, 0, 0], Priest: [5, 5, 5, 5, 5, 5, 5] } },
  ...{ maxMp: { Mage: [0, 0, 0, 0, 0, 0, 0], Priest: [5, 5, 5, 5, 5, 5, 5] } },
}
/** 1人目が PRIEST で、4人いるキャンプ */
const camp = (
  monsters: MonsterParty[] = [],
  edit: (parts: Parts) => void = () => undefined,
  allies = 3,
): Game =>
  walkIn(
    ROWS,
    (parts) => {
      Object.assign(parts.first, PRIEST)
      for (let id = 2; id <= allies + 1; id++) {
        parts.save.roster.push({ ...character(id, `${id}人目`), ...HERO })
        parts.save.party.members.push(id)
      }
      parts.floor.monsters = monsters
      edit(parts)
    },
    { scenario: scenarioWithMonsters(), mode: 'Camp' },
  ).game
const hunter = (x: number, y = 2, id = FOE) => party(x, y, id, [group(3)])
const DIOS: Command = { type: 'CastInCamp', character: 1, spell: 'dios', ally: 1 }
const healed: Answers = { SpellAmount: [1] }
/** モンスターの行動まで進める */
const act = (game: Game, answers: Answers = {}) => {
  const { dice, unused } = queuedDice(answers)
  const result = advance(freeze(game), {
    rules,
    tables,
    createDungeon: () => game.dungeon ?? noDungeon(),
    dice,
  })
  expect(unused()).toBe(0)
  return withoutBoundary(result)
}
/** 正体は、戦闘の初めと、ラウンドの終わりに見破ろうとする。4人の並びを 4, 3, 2, 1 にし、先頭の者を1回狙う */
const raid = (hit: boolean, damage: number[] = []): Answers => ({
  ...{ Identifies: Array<boolean>(8).fill(false), RaidedOrder: [3, 2, 1, 0] },
  ...{ MonsterInitiative: [5], MonsterTarget: [0], MonsterHits: [hit], MonsterDamage: damage },
})
const cast = (game: Game, answers: Answers = healed) => perform(game, DIOS, answers, tables)

describe('REQ-277: キャンプで turn を進めること', () => {
  test('呪文を唱えると 1 進み、モンスターが行動する。キャンプは続く', () => {
    const before = camp([hunter(7)])
    const { game } = cast(before)
    expect(game).toMatchObject({ mode: 'Camp', turn: before.turn + 1, phase: { kind: 'MonsterPhase' } })
    const after = act(game)
    expect(after.game).toMatchObject({ mode: 'Camp', phase: { kind: 'Input' } })
    expect(floorOf(after.game).monsters[0]).toMatchObject({ x: 6 })
  })
  test('品を使っても 1 進む', () => {
    const before = camp([], ({ first }) => {
      first.inventory = [
        {
          item: { id: 1700, definitionId: 'dios-potion', quantity: 1, curseKnown: false },
          equipped: false,
        },
      ]
    })
    const command: Command = { type: 'UseItem', character: 1, item: 1700, ally: 1 }
    const { game } = perform(before, command, { SpellAmount: [1], ItemBreaks: [true] }, tables)
    expect(game).toMatchObject({ turn: before.turn + 1, phase: { kind: 'MonsterPhase' } })
  })
  test('目印を置いても 1 進む', () => {
    const before = camp([], ({ first }) => {
      first.inventory = [
        { item: { id: 1700, definitionId: 'marker', quantity: 1, curseKnown: false }, equipped: false },
      ]
    })
    const { game } = perform(before, { type: 'PlaceMarker', character: 1, item: 1700 }, {}, tables)
    expect(game).toMatchObject({ mode: 'Camp', turn: before.turn + 1, phase: { kind: 'MonsterPhase' } })
  })
  test('毒と、続く効果の残りも進む。唱えた効果は、1ターン減って始まる', () => {
    const before = camp([], ({ save, first }) => {
      first.poisoned = true
      save.party.activeEffects = [{ spell: 'sopic', duration: 'ShortTurns', remainingTurns: 1 }]
    })
    const { game, events } = perform(before, { type: 'CastInCamp', character: 1, spell: 'milwa' }, {}, tables)
    expect(find(game, 1).hp).toBe(find(before, 1).hp - rules.combat.poisonDamage)
    expect(game.party.activeEffects).toEqual([
      { spell: 'milwa', duration: 'LongTurns', remainingTurns: rules.duration.longTurns - 1 },
    ])
    expect(events).toContainEqual({ type: 'EffectEnded', spell: 'sopic' })
  })
  test('REQ-110: 毒で全滅したら、街に戻る', () => {
    const dying = camp([], ({ first }) => Object.assign(first, { poisoned: true, hp: 1 }), 0)
    const { game, events } = perform(dying, { type: 'CastInCamp', character: 1, spell: 'milwa' }, {}, tables)
    expect(game.mode).toBe('Town')
    expect(typesOf(events)).toContain('PartyWiped')
  })
  test('効果の解除、並べ替え、キャンプを出ることでは進まない', () => {
    const before = camp([hunter(4)], ({ save }) => {
      save.party.activeEffects = [{ spell: 'maporfic', duration: 'WholeExpedition', remainingTurns: null }]
    })
    const commands: Command[] = [
      { type: 'CancelEffect', spell: 'maporfic' },
      { type: 'ReorderParty', members: before.party.members.toReversed() },
      { type: 'LeaveCamp' },
    ]
    for (const command of commands) {
      const { game } = perform(before, command, {}, tables)
      expect(game).toMatchObject({ turn: before.turn, phase: { kind: 'Input' } })
    }
  })
})

describe('REQ-278: 襲われる', () => {
  test('隣まで来た敵が戦闘に入り、並びが乱れ、味方が行動できないラウンドが続く', () => {
    const before = camp([hunter(4)])
    const { game: waiting } = cast(before)
    const order = before.party.members
    const { game, events } = act(waiting, raid(true, [2]))
    expect(typesOf(events)).toEqual(['CombatStarted', 'Ambushed', 'MonsterAttacked'])
    expect(events).toContainEqual({ type: 'Ambushed', inCamp: { isScattered: true } })
    expect(game).toMatchObject({ mode: 'Combat', turn: before.turn + 2, combat: { round: 1 } })
    expect(game.party.members).toEqual(order.toReversed())
    // 乱れた後の先頭が打たれる
    expect(events.at(-1)).toMatchObject({ character: order.at(-1), hits: 1 })
    expect(game.phase.kind).toBe('MonsterPhase')
    expect(act(game).game).toMatchObject({ mode: 'Combat', phase: { kind: 'Input' } })
  })
  test('REQ-85: 同時に隣まで来たほかの組は、そのラウンドの後に加わる', () => {
    const { game } = cast(camp([hunter(4), hunter(4, 1, FOE + 1)]))
    const raided = act(game, raid(false)).game
    expect(raided.combat?.participants).toEqual([FOE])
    expect(act(raided).game.phase.kind).toBe('JoinPhase')
  })
  test('気づかれても、知らせない', () => {
    const wandering = { ...hunter(7), mode: 'IdleWandering' as const }
    const { game } = cast(camp([wandering]))
    const after = act(game, { Wander: [0], MonsterNotices: [true] })
    expect(floorOf(after.game).monsters[0]?.mode).toBe('Hostile')
    expect(typesOf(after.events)).not.toContain('Noticed')
  })
  test('先にキャンプを出れば、不意は突かれない', () => {
    const { game: left, events: told } = perform(camp([hunter(4)]), { type: 'LeaveCamp' }, {}, tables)
    expect(typesOf(told)).toEqual(['Noticed'])
    const waited = perform(left, { type: 'Wait' }, {}, tables).game
    const { events, game } = act(waited, { Identifies: [false, false, false, false] })
    expect(typesOf(events)).toEqual(['CombatStarted'])
    expect(game.party.members).toEqual(left.party.members)
  })
})

describe('REQ-279: 並びを戻す', () => {
  const raided = () => {
    const before = camp([hunter(4)])
    const { game } = act(cast(before).game, raid(false))
    return { order: before.party.members, game: { ...game, phase: { kind: 'Input' as const } } }
  }
  test('勝つと戻る', () => {
    const { order, game } = raided()
    const { game: won } = perform(
      game,
      {
        type: 'ResolveRound',
        actions: game.party.members.map((character, i) => ({
          character,
          action: i < 3 ? { type: 'Fight', target: { monsterParty: FOE, group: 0 } } : { type: 'Defend' },
        })),
      },
      {
        ...{ MemberInitiative: [0, 1, 2], MonsterInitiative: [9], MonsterTarget: [0] },
        ...{ MemberHits: [true], MemberDamage: [2, 1] },
        ...{ ChestTrapKind: [0], ChestGold: [1, 1], ChestGoldMultiplier: [1], ChestHasItem: [false] },
      },
      tables,
    )
    expect(won.mode).toBe('Exploration')
    expect(won.party.members).toEqual(order)
  })
  test('逃げても戻る', () => {
    const { order, game } = raided()
    const { game: fled } = perform(game, { type: 'Flee' }, { FleeSucceeds: [true], FleeCell: [0] }, tables)
    expect(fled.mode).toBe('Exploration')
    expect(fled.party.members).toEqual(order)
  })
  test.each(['malor', 'loktofeit'])('%s で抜けても戻る', (spell) => {
    const { order, game } = raided()
    const roster = game.roster.map((c) => ({ ...c, knownSpells: [...c.knownSpells, spell] }))
    const priest = { ...PRIEST.mp, Mage: [5, 5, 5, 5, 5, 5, 5] } as Character['mp']
    const armed = {
      ...game,
      roster: roster.map((c) => (c.id === 1 ? { ...c, mp: priest, maxMp: priest } : c)),
    }
    expect(game.party.members).not.toEqual(order)
    const { game: gone } = perform(
      armed,
      {
        type: 'ResolveRound',
        actions: game.party.members.map((character) => ({
          character,
          action: character === 1 ? { type: 'Cast', spell } : { type: 'Defend' },
        })),
      },
      {
        ...{ MemberInitiative: [0], MonsterInitiative: [9], MonsterTarget: [0] },
        ...(spell === 'malor' && { TeleportCell: [0] }),
      },
      tables,
    )
    expect(gone.combat).toBeNull()
    expect(gone.party.members).toEqual(order)
  })
  test('REQ-109: 襲われたラウンドで全滅しても、街で戻っている', () => {
    const before = camp([hunter(4)], ({ save }) => {
      for (const c of save.roster.slice(1)) Object.assign(c, { status: 'Dead', hp: 0 })
      Object.assign(save.roster[0] ?? {}, { hp: 1 })
    })
    const { game } = act(cast(before, { SpellAmount: [1] }).game, {
      ...raid(true, [4]),
      Identifies: [false],
    })
    expect(game.mode).toBe('Town')
    expect(game.party.members).toEqual(before.party.members)
  })
})
