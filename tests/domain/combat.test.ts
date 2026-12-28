import { describe, expect, test } from 'vitest'
import type { Game } from '../../src/domain/game.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { advance, canAdvance, execute, type Command, type GameEvent } from '../../src/domain/turn.ts'
import type { Character, MonsterParty } from '../../src/generated/save-data.ts'
import { character } from '../schema/sample.ts'
import {
  data,
  freeze,
  noDungeon,
  queuedDice,
  rules,
  tables,
  withParticipants,
  withPhase,
  withoutBoundary,
} from './games.ts'
import { floorOf, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// 戦闘に入る・戦う・抜ける（REQ-82〜91, 130, 131, 159, 160, 170〜174）。計算の式は melee.test.ts と flee.test.ts

type Answers = Parameters<typeof queuedDice>[0]
type Status = MonsterParty['groups'][number]['members'][number]['status']

const FOE = 1600
const group = (hp: number, ...statuses: Status[]): MonsterParty['groups'][number] => ({
  ...{ monsterId: 'm1', identified: true },
  members: statuses.map((status) => ({ hp, status, silenced: false })),
})
const foe = (x: number, y: number, change: Partial<MonsterParty> = {}, id = FOE): MonsterParty => ({
  ...{
    id,
    x,
    y,
    letter: 'a',
    mode: 'Hostile',
    friendly: false,
    boss: false,
    lostSightTurns: 0,
    dazed: false,
  },
  groups: [group(3, 'Ok')],
  ...change,
})
const FIGHTER: Partial<Character> = {
  ...{ class: 'Fighter', hp: 20, maxHp: 20, level: 1, xp: 0, inventory: [], status: 'Ok', poisoned: false },
  attributes: { strength: 10, iq: 8, piety: 5, vitality: 10, agility: 10, luck: 10 },
}
const setFirst =
  (change: Partial<Character> = {}) =>
  ({ first }: Parts) => {
    Object.assign(first, FIGHTER, change)
  }
const addMember = ({ save }: Parts, id: number, change: Partial<Character> = {}) => {
  save.roster.push({ ...character(id, `${id}人目`), ...FIGHTER, ...change })
  save.party.members.push(id)
}

/** 広い部屋の中。パーティは (3, 2) */
const ROOM = ['--------', '|<>....|', '|..@...|', '|......|', '--------']
function start(
  monsters: readonly MonsterParty[],
  edit: (parts: Parts) => void = () => undefined,
  rows: readonly string[] = ROOM,
): Game {
  return walkIn(
    rows,
    (parts) => {
      setFirst()(parts)
      parts.floor.monsters = [...monsters]
      edit(parts)
    },
    { scenario: scenarioWithMonsters() },
  ).game
}

function check(game: Game) {
  expect(findViolations(game, data)).toEqual([])
}
/** 1つの操作。抽選は、answers にあるものだけが、ちょうどその回数だけ起きる */
function perform(game: Game, command: Command, answers: Answers = {}) {
  const { dice, asked, unused } = queuedDice(answers)
  const result = execute(freeze(game), command, { dice, rules, tables, createDungeon: noDungeon })
  if (result.type === 'Rejected') throw new Error(`拒否された: ${result.reason}`)
  check(result.game)
  expect(unused()).toBe(0)
  return { ...withoutBoundary(result), asked }
}
function step(game: Game, answers: Answers = {}) {
  const { dice, asked, unused } = queuedDice(answers)
  const result = advance(freeze(game), { dice, rules, tables, createDungeon: noDungeon })
  check(result.game)
  expect(unused()).toBe(0)
  return { ...result, asked }
}
/** 街に戻る操作。形状は、今と同じものを返す */
function wiping(game: Game, command: Command, answers: Answers) {
  const { dice } = queuedDice(answers)
  const createDungeon = () => game.dungeon ?? noDungeon()
  const result = execute(freeze(game), command, { dice, rules, tables, createDungeon })
  if (result.type === 'Rejected') throw new Error(`拒否された: ${result.reason}`)
  return result
}
const reasonOf = (game: Game, command: Command) => {
  const { dice } = queuedDice({})
  const result = execute(freeze(game), command, { dice, rules, tables, createDungeon: noDungeon })
  return result.type === 'Rejected' ? result.reason : undefined
}
const chanceOf = (asked: readonly [string, ...number[]][], wanted: string) =>
  asked.find(([kind]) => kind === wanted)?.[1]
const XP = tables.monsters.monsters.find(({ id }) => id === 'm1')?.xp ?? 0
const typesOf = (events: readonly GameEvent[]) => events.map(({ type }) => type)
const RIGHT: Command = { type: 'Move', direction: 'Right', pickUp: true }
const FLEE: Command = { type: 'Flee' }
const defend = (id = 1) => ({ character: id, action: { type: 'Defend' as const } })
const strike = (id = 1, monsterParty = FOE, at = 0) => ({
  character: id,
  action: { type: 'Fight' as const, target: { monsterParty, group: at } },
})
const round = (...actions: (ReturnType<typeof defend> | ReturnType<typeof strike>)[]): Command => ({
  type: 'ResolveRound',
  actions,
})
/** 見破りに失敗する答え */
const unseen = (count = 1): Answers => ({ Identifies: Array.from({ length: count }, () => false) })
/** 右隣の敵との戦闘 */
function fighting(
  change: Partial<MonsterParty> = {},
  edit?: (parts: Parts) => void,
  others: readonly MonsterParty[] = [],
  members = 1,
): Game {
  return perform(start([foe(4, 2, change), ...others], edit), RIGHT, unseen(members)).game
}

describe('REQ-82: 接触', () => {
  test('敵のマスへ入ろうとすると、動かずに戦闘になる。turn は進まない', () => {
    const before = start([foe(4, 2)])
    const { game, events } = perform(before, RIGHT, unseen())
    expect(game).toMatchObject({
      mode: 'Combat',
      phase: { kind: 'Input' },
      turn: before.turn,
      party: { position: { x: 3, y: 2 } },
      combat: { round: 0, participants: [FOE], wasFriendly: [], deadAtStart: [], surprised: false, xp: 0 },
    })
    expect(events).toEqual([{ type: 'CombatStarted', surprised: false }])
  })
  test('INV-18: 敵の hp と状態を引き継ぐ', () => {
    const groups = [group(2, 'Ok', 'Asleep')]
    expect(floorOf(fighting({ groups })).monsters[0]?.groups).toEqual(groups)
  })
  test.each(['IdleWandering', 'IdleAsleep'] as const)('%s の相手なら、奇襲になる', (mode) => {
    const status = mode === 'IdleAsleep' ? 'Asleep' : 'Ok'
    const { game, events } = perform(
      start([foe(4, 2, { mode, groups: [group(3, status)] })]),
      RIGHT,
      unseen(),
    )
    expect(game.combat).toMatchObject({ surprised: true })
    expect(floorOf(game).monsters[0]).toMatchObject({ mode: 'Hostile', lostSightTurns: 0 })
    expect(events).toEqual([{ type: 'CombatStarted', surprised: true }])
  })
  test('REQ-130: MASOPIC の効果だけが消え、知らせる', () => {
    const before = start([foe(4, 2)], ({ save }) => {
      save.party.activeEffects = ['masopic', 'litofeit'].map((spell) => ({
        ...{ spell, duration: 'WholeExpedition' as const, remainingTurns: null },
      }))
    })
    const { game, events } = perform(before, RIGHT, unseen())
    expect(game.party.activeEffects.map(({ spell }) => spell)).toEqual(['litofeit'])
    expect(events).toEqual([
      expect.objectContaining({ type: 'CombatStarted' }),
      { type: 'EffectEnded', spell: 'masopic' },
    ])
  })
  test('角の斜め向こうの敵とは、戦闘にならない', () => {
    const corner = ['--------', '|<>|...|', '|..@...|', '--------']
    const game = start([foe(4, 1)], undefined, corner)
    expect(reasonOf(game, { type: 'Move', direction: 'UpRight', pickUp: true })).toBe('Blocked')
  })
  test('トラバサミに挟まれていても、隣の敵とは戦える', () => {
    const game = start([foe(4, 2)], ({ save }) => (save.party.heldTurns = 2))
    expect(perform(game, RIGHT, unseen()).game).toMatchObject({ mode: 'Combat', party: { heldTurns: 2 } })
  })

  const awaiting = (game: Game) => withPhase(game, { kind: 'MonsterPhase' })
  test('Hostile が隣から入ろうとすると戦闘になる。隣に着いただけでは始まらない', () => {
    const far = step(awaiting(start([foe(5, 2)])))
    expect(far.game.mode).toBe('Exploration')
    expect(floorOf(far.game).monsters[0]).toMatchObject({ x: 4, y: 2 })
    const { game, events } = step(awaiting(far.game), unseen())
    expect(game).toMatchObject({ mode: 'Combat', phase: { kind: 'Input' }, combat: { participants: [FOE] } })
    expect(game.combat?.surprised).toBe(false)
    expect(events).toEqual([{ type: 'CombatStarted', surprised: false }])
  })
  test('歩いて来られない斜めの Hostile とは、戦闘にならない', () => {
    // 角を挟んだ斜め
    const rows = ['--------', '|<>|...|', '|..@...|', '--------']
    const game = start([foe(4, 1, { mode: 'Hostile' })], undefined, rows)
    const { game: after } = step(awaiting(game))
    expect(after.mode).toBe('Exploration')
  })
  test('REQ-85: 同じターンの残りの組も行動し、隣に来れば続けて加わる', () => {
    const { game } = step(awaiting(start([foe(4, 2), foe(5, 1, {}, FOE + 1)])), unseen())
    expect(game).toMatchObject({ phase: { kind: 'JoinPhase' }, combat: { participants: [FOE] } })
    expect(floorOf(game).monsters[1]).toMatchObject({ x: 4, y: 1 })
    const joined = step(game)
    expect(joined.game).toMatchObject({ phase: { kind: 'Input' }, combat: { participants: [FOE, FOE + 1] } })
    expect(joined.events).toEqual([{ type: 'Reinforced' }])
  })
})

describe('REQ-83, 195: 武器の射程', () => {
  const carrying = (...ids: string[]): Pick<Character, 'inventory'> => ({
    inventory: ids.map((definitionId, i) => ({
      item: { id: 1700 + i, definitionId, quantity: 1, curseKnown: false },
      equipped: i === 0,
    })),
  })
  /** 気づいていない4グループの敵に触れたところ。1人目と、後列の4人目が同じ物を持つ */
  const facing = (...ids: string[]) =>
    fighting(
      { mode: 'IdleWandering', groups: [1, 2, 3, 4].map(() => group(30, 'Ok')) },
      (parts) => {
        Object.assign(parts.first, carrying(...ids))
        addMember(parts, 2)
        addMember(parts, 3)
        addMember(parts, 4, {
          inventory: carrying(...ids).inventory.map((e) => ({
            ...e,
            item: { ...e.item, id: e.item.id + 10 },
          })),
        })
      },
      [],
      4,
    )
  const others = (id: number) => [1, 2, 3, 4].filter((other) => other !== id).map((other) => defend(other))
  /** 前から順に、4つのグループのそれぞれを狙えるか。狙えなければ、その理由 */
  const reach = (game: Game, id: number) =>
    [0, 1, 2, 3].map((at) => {
      const { dice } = queuedDice({ MemberInitiative: [0], MemberHits: [false], ...unseen(4) })
      const command = round(strike(id, FOE, at), ...others(id))
      const result = execute(freeze(game), command, { dice, rules, tables, createDungeon: noDungeon })
      return result.type === 'Rejected' ? result.reason : 'OK'
    })
  const FAR = 'OutOfReach'
  const never = Array.from({ length: 4 }, () => 'OutOfReachFromBack')

  test.each<[string, string[], string[], string[]]>([
    ['素手', [], ['OK', 'OK', FAR, FAR], never],
    ['剣', ['long-sword'], ['OK', 'OK', FAR, FAR], never],
    ['パイク', ['pike'], ['OK', 'OK', 'OK', FAR], ['OK', 'OK', FAR, FAR]],
    ['盗賊の弓', ['thieves-bow', 'arrow'], ['OK', 'OK', 'OK', 'OK'], ['OK', 'OK', 'OK', FAR]],
    ['長弓', ['long-bow', 'arrow'], ['OK', 'OK', 'OK', 'OK'], ['OK', 'OK', 'OK', 'OK']],
    ['短刀', ['dagger'], ['OK', 'OK', 'OK', 'OK'], ['OK', 'OK', 'OK', 'OK']],
    ['ダーツ', ['dart'], ['OK', 'OK', 'OK', 'OK'], ['OK', 'OK', 'OK', 'OK']],
    ['石弓', ['light-crossbow', 'bolt'], ['OK', 'OK', 'OK', 'OK'], ['OK', 'OK', 'OK', 'OK']],
  ])('%s', (_name, ids, front, back) => {
    const game = facing(...ids)
    expect(reach(game, 1)).toEqual(front)
    expect(reach(game, 4)).toEqual(back)
  })
  test('弓は、その弓で使う弾を本人が持っていなければ使えない', () => {
    const none = Array.from({ length: 4 }, () => 'NoAmmo')
    expect(reach(facing('long-bow'), 1)).toEqual(none)
    expect(reach(facing('long-bow', 'bolt'), 4)).toEqual(none)
    expect(reach(facing('light-crossbow', 'arrow'), 1)).toEqual(none)
    const shared = fighting(
      {},
      (parts) => {
        Object.assign(parts.first, carrying('long-bow'))
        const { inventory } = carrying('staff', 'arrow')
        addMember(parts, 2, {
          inventory: inventory.map((e) => ({ ...e, item: { ...e.item, id: e.item.id + 10 } })),
        })
      },
      [],
      2,
    )
    expect(reasonOf(shared, round(strike(1), defend(2)))).toBe('NoAmmo')
  })
  test('REQ-259, 260: 投げられる武器は、後列から打つときだけ投擲の命中とダメージになり、減らない', () => {
    const game = facing('dart')
    const mages: Game = { ...game, roster: game.roster.map((c) => ({ ...c, class: 'Mage' })) }
    const hitting = (id: number) => {
      const {
        asked,
        events,
        game: after,
      } = perform(mages, round(strike(id, FOE, 0), ...others(id)), {
        ...{ MemberInitiative: [0], MemberHits: [true], MemberDamage: [2] },
        ...unseen(4),
      })
      expect(after.roster.map(({ inventory }) => inventory)).toEqual(
        mages.roster.map(({ inventory }) => inventory),
      )
      const chance = asked.find(([kind]) => kind === 'MemberHits')?.[1] ?? 0
      const damage = events.flatMap((e) => (e.type === 'MemberAttacked' ? [e.damage] : []))
      return { chance, damage }
    }
    const [front, back] = [hitting(1), hitting(4)]
    // MAGE の命中は、近接の 0 に対して、投擲は −2。ダメージは 50%
    expect(front.chance - back.chance).toBeCloseTo(2 / 20)
    expect([front.damage, back.damage]).toEqual([[2], [1]])
  })
  test('REQ-259: 列は、ラウンドの初めの並びで決まる。途中で前列に繰り上がっても、投げたことになる', () => {
    const start = fighting(
      { groups: [group(30, 'Ok')] },
      (parts) => {
        Object.assign(parts.first, { hp: 1 })
        addMember(parts, 2)
        addMember(parts, 3)
        addMember(parts, 4, { class: 'Mage', ...carrying('dart') })
      },
      [],
      4,
    )
    const { events } = perform(start, round(strike(4), ...others(4)), {
      ...{ MemberInitiative: [9], MemberHits: [true], MemberDamage: [2] },
      ...{
        MonsterTarget: [0],
        MonsterInitiative: [2],
        MonsterHits: [true],
        MonsterDamage: [4],
        ...unseen(3),
      },
    })
    expect(typesOf(events)).toEqual(['MonsterAttacked', 'Died', 'MemberAttacked'])
    // 2 の 50%
    expect(events.at(-1)).toMatchObject({ character: 4, damage: 1 })
  })
  /** 1つ目の組は groups、2つ目の組は1グループ。どちらも参加していて、最初のラウンドは動かない */
  const twoParties = (...groups: MonsterParty['groups']) => {
    const met = fighting(
      { mode: 'IdleWandering', groups },
      (parts) => {
        addMember(parts, 2)
      },
      [foe(4, 1, { groups: [group(30, 'Ok')] }, FOE + 1)],
      2,
    )
    if (!met.combat) throw new Error('戦闘になっていない')
    return withParticipants(met, [FOE, FOE + 1])
  }
  test('何番目のグループかは、参加している組を通して数える', () => {
    const game = twoParties(group(30, 'Ok'), group(30, 'Ok'))
    expect(reasonOf(game, round(strike(1, FOE + 1), defend(2)))).toBe('OutOfReach')
  })
  test('前の組がラウンドの途中で全滅しても、当たる確率は初めの番号のまま', () => {
    const { asked } = perform(twoParties(group(1, 'Ok')), round(strike(1), strike(2, FOE + 1)), {
      ...{ MemberInitiative: [0, 9], MemberHits: [true, false], MemberDamage: [1, 1], ...unseen(2) },
    })
    const [first = 0, second = 0] = asked.flatMap(([kind, chance]) => (kind === 'MemberHits' ? [chance] : []))
    expect(first - second).toBeCloseTo(0.15)
  })
  test('戦闘では、弾は減らない', () => {
    const before = facing('long-bow', 'arrow')
    const { game, asked } = perform(before, round(strike(4, FOE, 3), ...others(4)), {
      ...{ MemberInitiative: [0], MemberHits: [true], MemberDamage: [1], ...unseen(4) },
    })
    expect(floorOf(game).monsters[0]?.groups[3]).toEqual(group(28, 'Ok'))
    // 弓でも、後ろのグループほど当たりにくい。命中は FIGHTER の 2 ＋ 長弓の 4
    const ac = tables.monsters.monsters.find(({ id }) => id === 'm1')?.ac ?? 0
    expect(chanceOf(asked, 'MemberHits')).toBeCloseTo((20 - (21 - ac - 6 + 3 * 4 - 6)) / 20)
    expect(game.roster.map(({ inventory }) => inventory)).toEqual(
      before.roster.map(({ inventory }) => inventory),
    )
  })
  test('届くかは、行動を選んだときの並びで決まる。前のグループの全滅を見越しては選べず、詰まった次のラウンドから届く', () => {
    const near = foe(4, 2, { mode: 'IdleWandering', groups: [1, 30, 31].map((hp) => group(hp, 'Ok')) })
    const game = perform(
      start([near], (parts) => {
        addMember(parts, 2)
      }),
      RIGHT,
      unseen(2),
    ).game
    expect(reasonOf(game, round(strike(1), strike(2, FOE, 2)))).toBe('OutOfReach')
    const { game: after } = perform(game, round(strike(1), strike(2, FOE, 1)), {
      ...{ MemberInitiative: [0, 9], MemberHits: [true, false], MemberDamage: [1, 1], ...unseen(2) },
    })
    const next = step(after).game
    expect(floorOf(next).monsters[0]?.groups).toEqual([group(30, 'Ok'), group(31, 'Ok')])
    // 残りの者の行動がないことのほかに、拒否する理由はない
    expect(reasonOf(next, round(strike(1, FOE, 1)))).toBe('CommandMissing')
  })
})

describe('REQ-131: 友好的な相手', () => {
  const friend = foe(4, 2, { friendly: true, mode: 'IdleWandering' })
  const meet = (edit?: (parts: Parts) => void) => perform(start([friend], edit), RIGHT).game
  test('戦うか見逃すかを選ばせる。turn は進まず、自動では進まない', () => {
    const game = meet()
    expect(game).toMatchObject({
      ...{ mode: 'Exploration', turn: start([]).turn },
      phase: { kind: 'FriendlyChoice', monsterParty: FOE, pickUp: true },
    })
    expect(canAdvance(game, rules)).toBe(false)
  })
  test('戦うなら、友好的でなくなって戦闘になる。相手も気づいているので奇襲にならない', () => {
    const { game } = perform(meet(), { type: 'FightFriendly' }, unseen())
    expect(game).toMatchObject({ mode: 'Combat', combat: { wasFriendly: [FOE], surprised: false } })
    expect(floorOf(game).monsters[0]).toMatchObject({ friendly: false, mode: 'Hostile' })
  })
  test('見逃すなら、位置を入れ替えて turn を進め、床の物を拾う', () => {
    const drop = ({ floor }: Parts) => {
      const item = { id: 1500, definitionId: 'marker', quantity: 1, curseKnown: false }
      floor.items = [{ x: 4, y: 2, item }]
    }
    const before = meet(drop)
    const { game } = perform(before, { type: 'PassFriendly' })
    expect(game).toMatchObject({
      ...{ mode: 'Exploration', turn: before.turn + 1, phase: { kind: 'MonsterPhase' } },
      party: { position: { x: 4, y: 2 } },
    })
    expect(floorOf(game).monsters).toEqual([{ ...friend, x: 3, y: 2 }])
    expect(floorOf(game).items).toEqual([])
    const left = perform(start([friend], drop), { ...RIGHT, pickUp: false }).game
    expect(floorOf(perform(left, { type: 'PassFriendly' }).game).items).toHaveLength(1)
  })
  test('REQ-94: 続く効果は、出会ったときには減らず、入れ替わると1だけ減る', () => {
    const effect = { spell: 'milwa', duration: 'LongTurns' as const, remainingTurns: 2 }
    const met = meet(({ save }) => (save.party.activeEffects = [effect]))
    expect(met.party.activeEffects).toEqual([effect])
    const { game } = perform(met, { type: 'PassFriendly' })
    expect(game.party.activeEffects).toEqual([{ ...effect, remainingTurns: 1 }])
  })
  test('やめるなら、何も変わらない', () => {
    expect(perform(meet(), { type: 'LeaveFriendly' }).game).toEqual(start([friend]))
  })
  test('REQ-164: 入れ替えで空きマスのない区画ができるなら拒否する', () => {
    // パーティのいる、ドアの間の部屋は1マスだけ
    const rows = ['------------', '|<>.+@+....|', '------------']
    const game = start([foe(6, 1, { friendly: true, mode: 'IdleWandering' })], undefined, rows)
    const met = perform(game, RIGHT).game
    expect(reasonOf(met, { type: 'PassFriendly' })).toBe('NoRoom')
  })
  test('REQ-191: トラバサミに挟まれていれば、入れ替わらずに turn だけ進む', () => {
    const held = meet(({ save }) => (save.party.heldTurns = 2))
    const { game } = perform(held, { type: 'PassFriendly' })
    expect(game.party).toMatchObject({ heldTurns: 1, position: { x: 3 } })
    expect(game.turn).toBe(held.turn + 1)
  })
  test('REQ-06: 選択待ちでなければ使えない', () => {
    for (const type of ['FightFriendly', 'PassFriendly', 'LeaveFriendly'] as const) {
      expect(reasonOf(start([]), { type })).toBe('WrongMode')
    }
  })
})

describe('REQ-83: ラウンドの解決', () => {
  const quiet = { MonsterTarget: [0], MonsterInitiative: [9], MonsterHits: [false] }
  test('味方の打撃で hp が減り、round と turn が1ずつ進み、モンスターの行動を待つ', () => {
    const before = fighting()
    const { game, events } = perform(before, round(strike()), {
      ...{ MemberInitiative: [0], MemberHits: [true], MemberDamage: [1, 1] },
      ...{ ...quiet, ...unseen() },
    })
    expect(game).toMatchObject({
      turn: before.turn + 1,
      combat: { round: 1 },
      phase: { kind: 'MonsterPhase' },
    })
    expect(floorOf(game).monsters[0]?.groups[0]?.members[0]?.hp).toBe(1)
    expect(events).toEqual([
      {
        type: 'MemberAttacked',
        character: 1,
        foe: { monsterId: 'm1', identified: true },
        hits: 1,
        damage: 2,
        killed: false,
      },
      {
        type: 'MonsterAttacked',
        foe: { monsterId: 'm1', identified: true },
        character: 1,
        hits: 0,
        damage: 0,
      },
    ])
  })
  test('敵の打撃で HP が減る。防御していると当たりにくい', () => {
    const answers = {
      MonsterTarget: [0],
      MonsterInitiative: [2],
      MonsterHits: [true],
      MonsterDamage: [4],
      ...unseen(),
    }
    const { game, asked } = perform(fighting(), round(defend()), answers)
    expect(game.roster[0]?.hp).toBe(16)
    expect(chanceOf(asked, 'MonsterHits')).toBeCloseTo(9 / 20)
    const open = perform(fighting(), round(strike()), {
      ...{ ...answers, MemberInitiative: [9], MemberHits: [false] },
    }).asked
    expect(chanceOf(open, 'MonsterHits')).toBeCloseTo(11 / 20)
    expect(chanceOf(open, 'MemberHits')).toBeCloseTo(14 / 20)
  })
  test('番号の小さい順に行動し、同じなら味方が先', () => {
    const order = (member: number, monster: number) =>
      typesOf(
        perform(fighting(), round(strike()), {
          ...{ MemberInitiative: [member], MemberHits: [false] },
          ...{ MonsterTarget: [0], MonsterInitiative: [monster], MonsterHits: [false], ...unseen() },
        }).events,
      )
    expect(order(5, 4)).toEqual(['MonsterAttacked', 'MemberAttacked'])
    expect(order(4, 4)).toEqual(['MemberAttacked', 'MonsterAttacked'])
  })
  test('REQ-91: 順番の前に倒された敵は、行動しない', () => {
    const { events } = perform(fighting({ groups: [group(1, 'Ok'), group(9, 'Asleep')] }), round(strike()), {
      ...{ MemberInitiative: [0], MemberHits: [true], MemberDamage: [1, 1] },
      ...{ MonsterTarget: [0], MonsterInitiative: [9], ...unseen() },
    })
    expect(typesOf(events)).toEqual(['MemberAttacked'])
  })
  test('REQ-91: 狙ったグループが順番の前に全滅していたら、何もせず、そのことを知らせる', () => {
    const two = (parts: Parts) => {
      addMember(parts, 2)
    }
    const { events } = perform(
      fighting({ groups: [group(1, 'Ok'), group(9, 'Asleep')] }, two, [], 2),
      round(strike(1), strike(2)),
      {
        ...{ MemberInitiative: [0, 1], MemberHits: [true], MemberDamage: [1, 1] },
        ...{ MonsterTarget: [0], MonsterInitiative: [9], ...unseen(2) },
      },
    )
    expect(typesOf(events)).toEqual(['MemberAttacked', 'TargetGone'])
  })
  test('REQ-91: 順番の前に死亡した者は行動せず、死亡した相手への攻撃も無効になる', () => {
    const party = (parts: Parts) => {
      Object.assign(parts.first, { hp: 1 })
      addMember(parts, 2)
    }
    const game = fighting({ groups: [group(3, 'Ok', 'Ok')] }, party, [], 2)
    const { events, game: after } = perform(game, round(strike(1), defend(2)), {
      ...{ MemberInitiative: [9], MonsterTarget: [0, 0], MonsterInitiative: [2, 3] },
      ...{ MonsterHits: [true], MonsterDamage: [4], ...unseen(1) },
    })
    expect(typesOf(events)).toEqual(['MonsterAttacked', 'Died'])
    expect(after.roster[0]).toMatchObject({ hp: 0, status: 'Dead' })
  })
  test('INV-18: 倒した者はグループから消え、残りの者の hp は変わらない', () => {
    const { game } = perform(fighting({ groups: [group(2, 'Ok', 'Asleep')] }), round(strike()), {
      ...{ MemberInitiative: [0], MemberHits: [true], MemberDamage: [1, 1] },
      ...{ MonsterTarget: [0], MonsterInitiative: [9], ...unseen() },
    })
    expect(floorOf(game).monsters[0]?.groups).toEqual([group(2, 'Asleep')])
    expect(game.combat?.xp).toBe(XP)
  })
  test('眠っている敵には2倍のダメージ。目は覚めない', () => {
    const { game } = perform(fighting({ groups: [group(9, 'Asleep')] }), round(strike()), {
      ...{ MemberInitiative: [0], MemberHits: [true], MemberDamage: [1, 2], ...unseen() },
    })
    expect(floorOf(game).monsters[0]?.groups).toEqual([group(3, 'Asleep')])
  })
  test('前列は、戦闘不能でない先頭の3人。後列は、近接の武器や素手では戦えず、狙われない', () => {
    const party = (parts: Parts) => {
      addMember(parts, 2, { status: 'Paralyzed' })
      for (const id of [3, 4, 5]) addMember(parts, id)
    }
    const game = fighting({}, party, [], 4)
    expect(reasonOf(game, round(defend(1), defend(3), defend(4), strike(5)))).toBe('OutOfReachFromBack')
    // 麻痺した2人目を飛ばすので、4人目は前列
    perform(game, round(defend(1), defend(3), strike(4), defend(5)), {
      ...{ ...quiet, MemberInitiative: [0], MemberHits: [false], ...unseen(4) },
    })
    const sleepy = fighting(
      {},
      (parts) => {
        addMember(parts, 2, { status: 'Asleep' })
        for (const id of [3, 4]) addMember(parts, id)
      },
      [],
      3,
    )
    // 眠っている2人目は数えるので、4人目は後列
    expect(reasonOf(sleepy, round(defend(1), defend(3), strike(4)))).toBe('OutOfReachFromBack')
    const { asked } = perform(game, round(defend(1), defend(3), defend(4), defend(5)), {
      ...{ ...quiet, ...unseen(4) },
    })
    expect(asked.find(([kind]) => kind === 'MonsterTarget')).toEqual(['MonsterTarget', 3])
  })
  test('先頭のグループの5番目からは、届くかを抽選する。届かなければ何もしない', () => {
    const { asked, events } = perform(
      fighting({ groups: [group(3, 'Ok', 'Ok', 'Ok', 'Ok', 'Ok')] }),
      round(defend()),
      {
        ...{ MonsterReaches: [false], MonsterTarget: [0, 0, 0, 0], MonsterInitiative: [2, 2, 2, 2] },
        ...{ MonsterHits: [false, false, false, false], ...unseen() },
      },
    )
    expect(asked.filter(([kind]) => kind === 'MonsterReaches')).toEqual([['MonsterReaches', 0.5]])
    expect(events).toHaveLength(4)
  })
  test('奇襲した最初のラウンドは、敵が行動しない。次のラウンドからは行動する', () => {
    const game = fighting({ mode: 'IdleWandering' })
    const first = perform(game, round(defend()), unseen()).game
    expect(first.combat).toMatchObject({ round: 1, surprised: false })
    const next = step(first).game
    expect(typesOf(perform(next, round(defend()), { ...quiet, ...unseen() }).events)).toEqual([
      'MonsterAttacked',
    ])
  })
  test('コマンドが揃わないか、多すぎると、拒否する', () => {
    const game = fighting(
      {},
      (parts) => {
        addMember(parts, 2)
        addMember(parts, 3, { status: 'Asleep' })
      },
      [],
      2,
    )
    expect(reasonOf(game, round(defend(1)))).toBe('CommandMissing')
    expect(reasonOf(game, round(defend(1), defend(1)))).toBe('CommandMissing')
    expect(reasonOf(game, round(defend(1), defend(2), defend(3)))).toBe('NotOk')
    expect(reasonOf(game, round(defend(1), strike(2, FOE, 1)))).toBe('NoTarget')
    expect(reasonOf(game, round(defend(1), strike(2, 9999)))).toBe('NoTarget')
  })
  test('行動可能な者がいなければ、コマンドなしで解決する', () => {
    const game = withPhase(fighting(), { kind: 'Input' })
    const asleep = { ...game, roster: game.roster.map((c) => ({ ...c, status: 'Asleep' as const })) }
    const { game: after } = perform(asleep, round(), {
      ...{ MonsterTarget: [0], MonsterInitiative: [2], MonsterHits: [true], MonsterDamage: [1] },
    })
    // 眠っている味方にも、2倍のダメージ
    expect(after.roster[0]).toMatchObject({ status: 'Asleep' })
    expect(after.roster[0]?.hp).toBe(18)
    expect(reasonOf(asleep, FLEE)).toBe('NoAbleMember')
  })
  test('REQ-06: 戦闘中は、移動もキャンプもできない。戦闘の外では、戦えない', () => {
    expect(reasonOf(fighting(), RIGHT)).toBe('WrongMode')
    expect(reasonOf(fighting(), { type: 'EnterCamp' })).toBe('WrongMode')
    expect(reasonOf(start([]), round(defend()))).toBe('WrongMode')
    expect(reasonOf(start([]), FLEE)).toBe('WrongMode')
  })
})

describe('REQ-132: 正体', () => {
  const unknown = { groups: [{ ...group(3, 'Ok'), identified: false }] }
  test('戦闘に入ったときに見破ると、名前が分かったままになる', () => {
    const { game, asked } = perform(start([foe(4, 2, unknown)]), RIGHT, {
      ...{ Identifies: [true], IdentifiedGroup: [0] },
    })
    // (知恵 8 ＋ 信仰心 5 ＋ レベル 1) ÷ 99
    expect(asked).toEqual([
      ['Identifies', 14 / 99],
      ['IdentifiedGroup', 4],
    ])
    expect(floorOf(game).monsters[0]?.groups[0]?.identified).toBe(true)
  })
  test('選んだ番号にグループがなければ、何も分からない', () => {
    const { game } = perform(start([foe(4, 2, unknown)]), RIGHT, { Identifies: [true], IdentifiedGroup: [1] })
    expect(floorOf(game).monsters[0]?.groups[0]?.identified).toBe(false)
  })
})

describe('REQ-84, 85, 90: ラウンドの後の移動画面と増援', () => {
  const after = (others: readonly MonsterParty[], change: Partial<MonsterParty> = {}) =>
    withPhase(fighting(change, undefined, others), { kind: 'MonsterPhase' })
  test('ほかのモンスターは動き、参加中の者は動かない', () => {
    const { game } = step(after([foe(6, 2, {}, FOE + 1)]))
    expect(floorOf(game).monsters.map(({ x, y }) => [x, y])).toEqual([
      [4, 2],
      [5, expect.any(Number)],
    ])
  })
  test('INV-29: 合わせて4グループを超えるなら、移動画面で待つ。小さい組は先に加わる', () => {
    const big = foe(3, 1, { groups: [group(1, 'Ok'), group(1, 'Ok')] }, FOE + 1)
    const small = foe(3, 3, {}, FOE + 2)
    const three = { groups: [group(3, 'Asleep'), group(3, 'Asleep'), group(3, 'Asleep')] }
    const asleep = { MonsterWakes: [false, false, false] }
    const { game } = step(after([big, small], three), asleep)
    expect(game.phase.kind).toBe('JoinPhase')
    const joined = step(game).game
    expect(joined.combat?.participants).toEqual([FOE, FOE + 2])
    // 加わった組は、並びの最後になる
    expect(joined.combat?.line.at(0)?.monsterParty).toBe(FOE)
    expect(joined.combat?.line.at(-1)?.monsterParty).toBe(FOE + 2)
    const waited = canAdvance(joined, rules) ? step(joined).game : joined
    expect(waited).toMatchObject({ phase: { kind: 'Input' }, combat: { participants: [FOE, FOE + 2] } })
  })
  test('全員が眠っている Hostile は加わらない', () => {
    const { game } = step(after([foe(3, 1, { groups: [group(3, 'Asleep')] }, FOE + 1)]), {
      MonsterWakes: [false],
    })
    expect(game.phase.kind).toBe('Input')
  })
  test('角を挟んだ、歩いて入れない斜めの Hostile は加わらない', () => {
    // 右側は1列だけなので、上の組は動けない
    const rows = ['------', '|<>|.|', '|..@.|', '------']
    const base = start([foe(4, 2), foe(4, 1, {}, FOE + 1)], undefined, rows)
    const { game } = step(withPhase(perform(base, RIGHT, unseen()).game, { kind: 'MonsterPhase' }))
    expect(floorOf(game).monsters[1]).toMatchObject({ x: 4, y: 1 })
    expect(game.phase.kind).toBe('Input')
    expect(game.combat?.participants).toEqual([FOE])
  })
})

/** 地下1階の宝箱（T-13 の reward-10）。罠なし、お金 50、品なし */
const REWARD = {
  ...{ ChestTrapKind: [0], ChestGold: [2, 3], ChestGoldMultiplier: [1], ChestHasItem: [false] },
} satisfies Answers

describe('REQ-89: 勝利', () => {
  const kill = { MemberInitiative: [0], MemberHits: [true], MemberDamage: [2, 2] }
  const silent = { MonsterTarget: [0], MonsterInitiative: [9] }
  test('倒した敵が階から消え、戦闘不能でない者で経験値を分ける', () => {
    const game = fighting({}, (parts) => {
      addMember(parts, 2, { status: 'Asleep' })
      addMember(parts, 3, { status: 'Paralyzed' })
    })
    const { game: after, events } = perform(game, round(strike()), { ...kill, ...silent, ...REWARD })
    expect(after).toMatchObject({ mode: 'Exploration', combat: null, phase: { kind: 'MonsterPhase' } })
    expect(after.turn).toBe(game.turn + 1)
    expect(floorOf(after).monsters).toEqual([])
    const share = Math.floor(XP / 2)
    expect(after.roster.map((c) => c.xp)).toEqual([share, share, 0])
    expect(typesOf(events)).toEqual(['MemberAttacked', 'CombatWon', 'XpGained', 'ChestLeft'])
  })
  test('REQ-174: 毒のダメージは、勝敗の判定より先に与える。相打ちなら全滅を優先する', () => {
    const game = fighting({}, setFirst({ hp: 1, poisoned: true }))
    const result = wiping(game, round(strike()), { ...kill, ...silent })
    expect(result.game).toMatchObject({ mode: 'Town', combat: null })
    expect(result.game.roster[0]).toMatchObject({ hp: 1, status: 'Ok', xp: 0 })
    expect(typesOf(result.events)).toContain('PartyWiped')
  })
  test('REQ-109: 戦闘の開始時に死亡していた者は、全滅しても死亡したまま。途中で死亡した者は生き返る', () => {
    const base = fighting(
      {},
      (parts) => {
        Object.assign(parts.first, { hp: 1 })
        addMember(parts, 2, { status: 'Dead', hp: 0 })
        addMember(parts, 3, { hp: 1 })
      },
      [],
      2,
    )
    // 3 は、前のラウンドで死亡した
    const roster = base.roster.map((c) => (c.id === 3 ? { ...c, hp: 0, status: 'Dead' as const } : c))
    const result = wiping({ ...base, roster }, round(defend()), {
      ...{ MonsterTarget: [0], MonsterInitiative: [2], MonsterHits: [true], MonsterDamage: [4] },
    })
    expect(result.game.roster.map((c) => c.status)).toEqual(['Ok', 'Dead', 'Ok'])
  })
})

describe('REQ-89: 報酬（Issue #74 の決定）', () => {
  const kill = { MemberInitiative: [0], MemberHits: [true], MemberDamage: [2, 2] }
  const silent = { MonsterTarget: [0], MonsterInitiative: [9] }
  const win = (game: Game, answers: Answers = REWARD) =>
    perform(game, round(strike()), { ...kill, ...silent, ...answers })
  const chestsAfter = (game: Game) => floorOf(win(game).game).chests.map(({ x, y }) => [x, y])

  test('倒したモンスターパーティのいたマスに、未開封の宝箱が残る。中身は階の深さで決まる', () => {
    const before = fighting()
    const { game, events } = win(before, {
      ...REWARD,
      ...{ ChestTrapKind: [1], ChestTrap: [0], ChestHasItem: [true], ChestItem: [0] },
    })
    const [definitionId] = tables.treasures.itemGroups.find(({ id }) => id === 'common')?.items ?? []
    expect(floorOf(game).chests).toEqual([
      {
        ...{ x: 4, y: 2, opened: false, gold: 50 },
        trap: { trapType: 'poison-needle', state: 'Hidden' },
        items: [{ id: before.nextId, definitionId, quantity: 1, curseKnown: false }],
      },
    ])
    expect(game.nextId).toBe(before.nextId + 1)
    // お金は、宝箱を開けるまで入らない
    expect(game.roster.map((c) => c.gold)).toEqual(before.roster.map((c) => c.gold))
    expect(typesOf(events)).toContain('ChestLeft')
    expect(typesOf(events)).not.toContain('GoldFound')
  })
  test('強い徘徊者なら、段階を2つ深くした宝箱を残す（REQ-31）', () => {
    const game = fighting({}, ({ scenario }) => {
      const [row] = scenario.letterMap
      if (row) row.strongWanderer = true
    })
    // 地下1階なので、浅い方から3番目の reward-12。お金は 6d5 × 10
    const { game: after } = win(game, {
      ...{ ChestTrapKind: [0], ChestGold: [1, 1, 1, 1, 1, 1], ChestGoldMultiplier: [1] },
      ChestHasItem: [false, false],
    })
    expect(floorOf(after).chests).toMatchObject([{ x: 4, y: 2, gold: 60 }])
  })
  test('ほかの階の強い徘徊者と同じ文字でも、段階は深くならない', () => {
    const game = fighting({}, ({ scenario }) => {
      const [row] = scenario.letterMap
      if (row) scenario.letterMap.unshift({ ...row, depth: 2, strongWanderer: true })
    })
    expect(chestsAfter(game)).toEqual([[4, 2]])
  })
  test.each<[string, (parts: Parts) => void]>([
    [
      '罠',
      ({ floor }) => floor.traps.push({ x: 4, y: 2, trapType: 'bear-trap', state: 'Hidden', dropsTo: null }),
    ],
    [
      '別の宝箱',
      ({ floor }) => floor.chests.push({ x: 4, y: 2, trap: null, opened: true, gold: 0, items: [] }),
    ],
    [
      '床の品',
      ({ floor }) => {
        const item = { id: 1900, definitionId: 'arrow', quantity: 5, curseKnown: false }
        floor.items.push({ x: 4, y: 2, item })
      },
    ],
    ['目印', ({ dungeon }) => dungeon.markers.push({ depth: 1, x: 4, y: 2 })],
    ['目的の場所', ({ dungeon }) => (dungeon.goalAt = { depth: 1, x: 4, y: 2 })],
  ])('REQ-176: %sのあるマスなら、歩いて最も近い、何もないマスに置く', (_, edit) => {
    const { game } = win(fighting({}, edit))
    expect(floorOf(game).chests.at(-1)).toMatchObject({ x: 3, y: 1 })
  })
  test('ドアで倒したら、ドアの隣に置く。パーティのいるマスには置かない', () => {
    const rows = ['--------', '|<>@+..|', '--------']
    const met = perform(start([foe(4, 1)], undefined, rows), RIGHT, unseen()).game
    expect(chestsAfter(met)).toEqual([[5, 1]])
  })
  test('続くラウンドで倒した組の分も、勝ったときに1組ずつ残る', () => {
    const base = fighting({}, undefined, [foe(3, 1, {}, FOE + 1)])
    const both: Game = withParticipants(base, [FOE, FOE + 1])
    const first = perform(both, round(strike()), {
      ...{ ...kill, MonsterTarget: [0, 0], MonsterInitiative: [9, 9], MonsterHits: [false], ...unseen() },
    })
    expect(first.game.mode).toBe('Combat')
    expect(floorOf(first.game).chests).toEqual([])
    const last = perform({ ...first.game, phase: { kind: 'Input' } }, round(strike(1, FOE + 1)), {
      ...{ ...kill, ...silent },
      ...{
        ChestTrapKind: [0, 0],
        ChestGold: [2, 3, 1, 1],
        ChestGoldMultiplier: [1, 1],
        ChestHasItem: [false, false],
      },
    })
    expect(floorOf(last.game).chests).toMatchObject([
      { x: 4, y: 2, gold: 50 },
      { x: 3, y: 1, gold: 20 },
    ])
  })
  /** 1ラウンドで両方を倒す。1人目が FOE、2人目が FOE + 1 を狙う */
  const winBoth = (second: Partial<MonsterParty>, answers: Answers, edit?: (parts: Parts) => void) => {
    const base = fighting(
      {},
      (parts) => {
        addMember(parts, 2)
        edit?.(parts)
      },
      [foe(3, 1, second, FOE + 1)],
      2,
    )
    const both: Game = withParticipants(base, [FOE, FOE + 1])
    return perform(both, round(strike(1), strike(2, FOE + 1)), {
      ...{ MemberInitiative: [0, 0], MemberHits: [true, true], MemberDamage: [2, 2, 2, 2] },
      ...{ MonsterTarget: [0, 0], MonsterInitiative: [9, 9], ...answers },
    })
  }
  test('INV-04: 2つの宝箱の品に、別の番号が付く。知らせは1つにまとめる', () => {
    const { game, events } = winBoth(
      {},
      {
        ...{ ChestTrapKind: [0, 0], ChestGold: [2, 3, 1, 1], ChestGoldMultiplier: [1, 1] },
        ...{ ChestHasItem: [true, true], ChestItem: [0, 1] },
      },
    )
    const ids = floorOf(game).chests.flatMap(({ items }) => items.map(({ id }) => id))
    expect(ids).toEqual([game.nextId - 2, game.nextId - 1])
    expect(events.filter(({ type }) => type === 'ChestLeft')).toEqual([{ type: 'ChestLeft', count: 2 }])
  })
  test('置けるマスがなければ、戦闘不能でない者がお金を分け合う', () => {
    const rows = ['------', '|<>@+-', '------']
    const edit = (parts: Parts) => {
      addMember(parts, 2, { status: 'Asleep', gold: 0 })
      addMember(parts, 3, { status: 'Dead', hp: 0, gold: 0 })
      Object.assign(parts.first, { gold: 0 })
    }
    const met = perform(start([foe(4, 1)], edit, rows), RIGHT, unseen()).game
    const { game, events } = win(met, { ChestGold: [2, 3], ChestGoldMultiplier: [1] })
    expect(floorOf(game).chests).toEqual([])
    expect(game.roster.map((c) => c.gold)).toEqual([25, 25, 0])
    expect(events).toContainEqual({ type: 'GoldFound', amount: 50 })
    // 強い徘徊者なら、段階を2つ深くした額（6d5 × 10）
    const strong = structuredClone(met)
    strong.scenario?.letterMap.forEach((row) => Object.assign(row, { strongWanderer: true }))
    const rich = win(strong, { ChestGold: [1, 1, 1, 1, 1, 1], ChestGoldMultiplier: [1] })
    expect(rich.events).toContainEqual({ type: 'GoldFound', amount: 60 })
  })
  test('倒しきらずに逃げたら、報酬はない', () => {
    const base = fighting({}, undefined, [foe(4, 1, {}, FOE + 1)])
    const both: Game = withParticipants(base, [FOE, FOE + 1])
    const first = perform(both, round(strike()), {
      ...{ ...kill, MonsterTarget: [0, 0], MonsterInitiative: [9, 9], MonsterHits: [false], ...unseen() },
    })
    const { game, events } = perform({ ...first.game, phase: { kind: 'Input' } }, FLEE, {
      ...{ FleeSucceeds: [true], FleeCell: [0] },
    })
    expect(typesOf(events)).toEqual(['Fled', 'XpGained'])
    expect(floorOf(game).chests).toEqual([])
    expect(game.roster.map((c) => c.gold)).toEqual(base.roster.map((c) => c.gold))
  })
})

describe('REQ-87, 88: 逃走', () => {
  const ok = { FleeSucceeds: [true] }
  test('どの敵も歩いて来られない隣の空きマスへ動き、敵は1ターン動けない', () => {
    const before = fighting()
    const { game, events, asked } = perform(before, FLEE, { ...ok, FleeCell: [0] })
    // 左の3マスだけ
    // 1人だけなので、60 + 15
    expect(asked).toEqual([
      ['FleeSucceeds', 0.75],
      ['FleeCell', 3],
    ])
    expect(game.party.position?.x).toBe(2)
    expect(game).toMatchObject({ mode: 'Exploration', combat: null, turn: before.turn + 1 })
    expect(floorOf(game).monsters[0]).toMatchObject({ x: 4, y: 2, mode: 'Hostile', dazed: true })
    expect(typesOf(events)).toEqual(['Fled'])
    const next = step(game).game
    expect(next.mode).toBe('Exploration')
    expect(floorOf(next).monsters[0]).toMatchObject({ x: 4, y: 2, dazed: false })
  })
  test('失敗すると、味方は行動できず、敵だけが行動する', () => {
    const { game, events } = perform(fighting(), FLEE, {
      ...{
        FleeSucceeds: [false],
        MonsterTarget: [0],
        MonsterInitiative: [2],
        MonsterHits: [false],
        ...unseen(),
      },
    })
    expect(typesOf(events)).toEqual(['FleeFailed', 'MonsterAttacked'])
    expect(game).toMatchObject({ mode: 'Combat', combat: { round: 1 }, turn: start([]).turn + 1 })
  })
  test('REQ-88: 逃げる先がなければ、抽選せずに失敗する', () => {
    const around = [foe(2, 2, {}, FOE + 1), foe(3, 1, {}, FOE + 2)]
    const surrounded = {
      ...fighting({}, undefined, around),
    }
    const joined = withParticipants(surrounded, [FOE, FOE + 1, FOE + 2])
    const three = [0, 0, 0]
    const { events } = perform(joined, FLEE, {
      ...{
        MonsterTarget: three,
        MonsterInitiative: [2, 2, 2],
        MonsterHits: [false, false, false],
        ...unseen(),
      },
    })
    expect(events[0]).toEqual({ type: 'FleeFailed', cause: 'NoCell' })
  })
  test('トラバサミに挟まれていれば、逃げられない', () => {
    const game = fighting({}, ({ save }) => (save.party.heldTurns = 2))
    const { events } = perform(game, FLEE, {
      ...{ MonsterTarget: [0], MonsterInitiative: [2], MonsterHits: [false], ...unseen() },
    })
    expect(events[0]).toEqual({ type: 'FleeFailed', cause: 'Held' })
  })
  test('鍵のかかったドアへは逃げられない', () => {
    // 右の敵から逃げる先は、左のドアだけ
    const rows = ['--------', '|<>+@..|', '--------']
    const flees = (locked: boolean) => {
      const game = perform(
        start(
          [foe(5, 1)],
          ({ floor }) => {
            floor.doors.forEach((door) => (door.locked = locked))
          },
          rows,
        ),
        RIGHT,
        unseen(),
      ).game
      return typesOf(
        perform(game, FLEE, {
          ...(locked
            ? { MonsterTarget: [0], MonsterInitiative: [2], MonsterHits: [false], ...unseen() }
            : { ...ok, FleeCell: [0] }),
        }).events,
      )[0]
    }
    expect(flees(true)).toBe('FleeFailed')
    expect(flees(false)).toBe('Fled')
  })
  test('REQ-87, 167: 条件つきのドアへは、必要なものが揃っていれば逃げられ、達成になる', () => {
    const flee = (state: 'Held' | 'NotFound') => {
      const { game } = walkIn(
        ['----------', '|<>..@+..|', '----------'],
        (parts) => {
          setFirst()(parts)
          parts.floor.monsters = [foe(4, 1)]
          parts.floor.doors.forEach((door) => (door.conditionId = 'c1'))
          parts.scenario.keyItems.forEach((item) => (item.state = state))
          if (state === 'NotFound') parts.floor.keyItems = [{ x: 3, y: 1, keyItemId: 'k1' }]
        },
        { scenario: scenarioWithMonsters({ c1: ['k1'] }) },
      )
      const missed = { MonsterTarget: [0], MonsterInitiative: [2], MonsterHits: [false], ...unseen() }
      return perform(
        perform(game, { ...RIGHT, direction: 'Left' }, unseen()).game,
        FLEE,
        state === 'Held' ? { ...ok, FleeCell: [0] } : missed,
      )
    }
    const fled = flee('Held')
    expect(typesOf(fled.events)).toEqual(['Fled', 'ConditionAchieved'])
    expect(fled.game.scenario?.conditions[0]?.achieved).toBe(true)
    expect(flee('NotFound').events[0]).toEqual({ type: 'FleeFailed', cause: 'NoCell' })
  })
  test('REQ-87: 全滅した組は、ほかの敵との戦闘が続いていても、逃げ道をふさがない', () => {
    const passage = ['-------', '|<.@.>|', '-------']
    const met = start([foe(4, 1), foe(2, 1, {}, FOE + 1)], undefined, passage)
    const begun = perform(met, RIGHT, unseen()).game
    const both = withParticipants(begun, [FOE, FOE + 1])
    const { game } = perform(both, round(strike(1)), {
      ...{ MemberInitiative: [0], MemberHits: [true], MemberDamage: [2, 2] },
      ...{ MonsterTarget: [0, 0], MonsterInitiative: [9, 9], MonsterHits: [false], ...unseen() },
    })
    expect(floorOf(game).monsters.map(({ id }) => id)).toEqual([FOE + 1])
    expect(game.combat?.participants).toEqual([FOE + 1])
    const { game: fled, asked } = perform(step(game, {}).game, FLEE, { ...ok, FleeCell: [0] })
    expect(asked).toContainEqual(['FleeCell', 1])
    expect(fled.party.position).toMatchObject({ x: 4, y: 1 })
    // 倒した分の経験値は、抜けるときに入る（REQ-170）
    expect(fled.roster[0]?.xp).toBe(XP)
  })
  test('REQ-166, 173: 着いたマスの罠は作動し、床の物は拾わない', () => {
    const game = fighting({}, ({ floor }) => {
      floor.traps = [1, 2, 3].map((y) => ({ x: 2, y, trapType: 'bear-trap', state: 'Hidden', dropsTo: null }))
      const item = { definitionId: 'marker', quantity: 1, curseKnown: false }
      floor.items = [1, 2, 3].map((y) => ({ x: 2, y, item: { id: 1500 + y, ...item } }))
    })
    const { game: after, events } = perform(game, FLEE, { ...ok, FleeCell: [1] })
    expect(typesOf(events)).toContain('TrapSprung')
    expect(floorOf(after).items).toHaveLength(3)
  })
  test('REQ-170: 倒した分の経験値を得て、残りの者はそのまま残る', () => {
    const wounded = perform(fighting({ groups: [group(1, 'Ok', 'Ok')] }), round(strike()), {
      ...{ MemberInitiative: [0], MemberHits: [true], MemberDamage: [1, 1] },
      ...{ MonsterTarget: [0, 0], MonsterInitiative: [9, 9], MonsterHits: [false], ...unseen() },
    }).game
    const { game, events } = perform(withPhase(wounded, { kind: 'Input' }), FLEE, { ...ok, FleeCell: [0] })
    expect(typesOf(events)).toEqual(['Fled', 'XpGained'])
    expect(game.roster[0]?.xp).toBe(XP)
    expect(floorOf(game).monsters[0]?.groups).toEqual([group(1, 'Ok')])
  })
  test('REQ-171: 残った全員が眠っていれば、IdleAsleep になる', () => {
    const { game } = perform(fighting({ groups: [group(3, 'Asleep')], lastSeen: { x: 3, y: 2 } }), FLEE, {
      ...ok,
      FleeCell: [0],
    })
    const [monsters] = floorOf(game).monsters
    expect(monsters).toMatchObject({ mode: 'IdleAsleep' })
    expect(monsters?.lastSeen).toBeUndefined()
  })
  test('REQ-159: 友好的だった相手は、友好的な IdleWandering に戻る', () => {
    const friend = foe(4, 2, { friendly: true, mode: 'IdleWandering' })
    const choosing = perform(start([friend]), RIGHT).game
    const game = perform(choosing, { type: 'FightFriendly' }, unseen()).game
    const after = perform(game, FLEE, { ...ok, FleeCell: [0] }).game
    expect(floorOf(after).monsters[0]).toMatchObject({ friendly: true, mode: 'IdleWandering' })
  })
  test('REQ-159: KATU で友好的にした相手は、戦いを仕掛けて逃げても、友好的に戻らない', () => {
    const friend = foe(4, 2, { friendly: true, charmed: true, mode: 'IdleWandering' })
    const choosing = perform(start([friend]), RIGHT).game
    const game = perform(choosing, { type: 'FightFriendly' }, unseen()).game
    const after = perform(game, FLEE, { ...ok, FleeCell: [0] }).game
    expect(floorOf(after).monsters[0]).toMatchObject({ friendly: false, mode: 'Hostile' })
    expect(floorOf(after).monsters[0]?.charmed).toBeUndefined()
  })
})

test('INV-10, REQ-143: ボスを倒したら、目的を果たしたことになる', () => {
  const boss = foe(4, 2, { boss: true, letter: 'R' })
  const game = start([boss], ({ scenario }) => {
    scenario.goal = { ...scenario.goal, boss: { monsterId: 'm1', defeated: false } }
  })
  const { game: after } = perform(perform(game, RIGHT, unseen()).game, round(strike()), {
    ...{ MemberInitiative: [0], MemberHits: [true], MemberDamage: [2, 2] },
    ...{ MonsterTarget: [0], MonsterInitiative: [9], ...REWARD },
  })
  expect(after.scenario).toMatchObject({ status: 'GoalMet', goal: { boss: { defeated: true } } })
  // REQ-89: ボスの文字は、文字の割り当てにないが、宝箱を残す
  expect(floorOf(after).chests).toMatchObject([{ x: 4, y: 2, opened: false }])
})
test('REQ-143: ボスを倒すと同時に全滅しても、目的を果たしたことになる', () => {
  const boss = foe(4, 2, { boss: true, letter: 'R' })
  const game = start([boss], (parts) => {
    Object.assign(parts.first, { hp: 1, poisoned: true })
    parts.scenario.goal = { ...parts.scenario.goal, boss: { monsterId: 'm1', defeated: false } }
  })
  const met = perform(game, RIGHT, unseen()).game
  const { game: after } = wiping(met, round(strike()), {
    ...{ MemberInitiative: [0], MemberHits: [true], MemberDamage: [2, 2] },
    ...{ MonsterTarget: [0], MonsterInitiative: [9] },
  })
  expect(after).toMatchObject({
    mode: 'Town',
    scenario: { status: 'Completed', goal: { boss: { defeated: true } } },
  })
})

describe('打撃の計算とのつながり', () => {
  const wears = (...ids: string[]) => ({
    inventory: ids.map((definitionId, i) => ({
      item: { id: 1400 + i, definitionId, quantity: 1, curseKnown: false },
      equipped: true,
    })),
  })
  const alone = { MemberInitiative: [0], ...unseen() }
  test('着ている鎧の AC が、敵の命中に効く', () => {
    const { asked } = perform(fighting({}, setFirst(wears('plate-mail'))), round(strike()), {
      ...{ ...alone, MemberHits: [false], MonsterTarget: [0], MonsterInitiative: [9], MonsterHits: [false] },
    })
    // 20 − AC 5 − レベル 1 = 14 以上
    expect(chanceOf(asked, 'MonsterHits')).toBeCloseTo(6 / 20)
  })
  test('攻撃の回数だけ判定し、当たった分を合計する', () => {
    const game = fighting({ groups: [group(20, 'Asleep')] }, setFirst({ level: 10 }))
    const { events } = perform(game, round(strike()), {
      ...{ ...alone, MemberHits: [true, false, true], MemberDamage: [1, 1, 2, 1] },
    })
    expect(events[0]).toMatchObject({ hits: 2, damage: 10 })
  })
  test('苦手とする武器では、ダメージが2倍になる', () => {
    const mage = tables.monsters.monsters.find(({ kind }) => kind === 'Mage')
    if (!mage) throw new Error('Mage の種類がいない')
    const groups = [{ ...group(50, 'Paralyzed'), monsterId: mage.id }]
    const { events } = perform(fighting({ groups }, setFirst(wears('mage-masher'))), round(strike()), {
      ...{ ...alone, MemberHits: [true, false], MemberDamage: [3] },
    })
    // (3 + 1) × 2
    expect(events[0]).toMatchObject({ hits: 1, damage: 8 })
  })
  test('REQ-85: 加わった組は、先の組より後ろのグループとして数える', () => {
    const second = foe(3, 1, { groups: [group(3, 'Paralyzed')] }, FOE + 1)
    const base = fighting({ groups: [group(3, 'Paralyzed')] }, undefined, [second])
    const both = withParticipants(base, [FOE, FOE + 1])
    const { game, asked } = perform(both, round(strike(1, FOE + 1)), {
      ...{ ...alone, MemberHits: [true], MemberDamage: [1, 1] },
    })
    expect(chanceOf(asked, 'MemberHits')).toBeCloseTo(11 / 20)
    expect(floorOf(game).monsters.map(({ groups }) => groups[0]?.members[0]?.hp)).toEqual([3, 1])
  })
  test('2番目のグループでは、4番目の者から、届くかを抽選する', () => {
    const groups = [group(3, 'Paralyzed'), group(3, 'Ok', 'Ok', 'Ok', 'Ok')]
    const { asked } = perform(fighting({ groups }), round(defend()), {
      ...{ ...unseen(), MonsterReaches: [false], MonsterTarget: [0, 0, 0], MonsterInitiative: [2, 2, 2] },
      MonsterHits: [false, false, false],
    })
    expect(asked.filter(([kind]) => kind === 'MonsterReaches')).toEqual([['MonsterReaches', 0.6]])
  })
  test('2人目は、グループの2番目の者を狙う', () => {
    const game = fighting(
      { groups: [group(9, 'Paralyzed', 'Paralyzed')] },
      (parts) => {
        addMember(parts, 2)
      },
      [],
      2,
    )
    const { game: after } = perform(game, round(defend(1), strike(2)), {
      ...{ MemberInitiative: [0], MemberHits: [true], MemberDamage: [1, 1], ...unseen(2) },
    })
    expect(floorOf(after).monsters[0]?.groups[0]?.members.map(({ hp }) => hp)).toEqual([9, 7])
  })
})

describe('逃げる先と、着いた後', () => {
  const ok = { FleeSucceeds: [true], FleeCell: [0] }
  const cells = (game: Game) => chanceOf(perform(game, FLEE, ok).asked, 'FleeCell')
  test('REQ-87: 参加していない敵は、いるマスだけをふさぐ', () => {
    const other = foe(2, 1, { groups: [group(3, 'Asleep')], mode: 'IdleAsleep' }, FOE + 1)
    expect(cells(fighting({}, undefined, [other]))).toBe(2)
  })
  test('REQ-87: 角の斜め向こうへは逃げられない', () => {
    const rows = ['--------', '|<>|...|', '|..@...|', '--------']
    // 左の (2, 2) だけ。左上の (2, 1) は角の向こう
    expect(cells(perform(start([foe(4, 2)], undefined, rows), RIGHT, unseen()).game)).toBe(1)
  })
  test('REQ-87: 角を挟んだ敵は、隣り合っていると数えない', () => {
    // 敵 (4, 1) から (3, 2) へは、角があって斜めに入れない
    const rows = ['--------', '|<>|...|', '|....@.|', '--------']
    const game = perform(
      start([foe(4, 1)], undefined, rows),
      { ...RIGHT, direction: 'UpLeft' },
      unseen(),
    ).game
    // (5, 1), (6, 1), (4, 2), (6, 2) のうち、敵の隣でない (6, 1) と (6, 2)
    expect(cells(game)).toBe(2)
    const beside = perform(
      start([foe(4, 1)], ({ save }) => (save.party.position = { depth: 1, x: 4, y: 2 }), rows),
      { ...RIGHT, direction: 'Up' },
      unseen(),
    ).game
    expect(cells(beside)).toBe(1)
  })
  test('REQ-110: 逃げた先で全滅したら、戦闘中に死亡した者は、死亡したままになる', () => {
    const base = fighting(
      {},
      (parts) => {
        Object.assign(parts.first, { hp: 1, poisoned: true })
        addMember(parts, 2)
      },
      [],
      2,
    )
    const roster = base.roster.map((c) => (c.id === 2 ? { ...c, hp: 0, status: 'Dead' as const } : c))
    const { game } = wiping({ ...base, roster }, FLEE, ok)
    expect(game.roster.map(({ status }) => status)).toEqual(['Ok', 'Dead'])
  })
  test('REQ-159, 171: 友好的だった相手の全員が眠っていれば、友好的な IdleAsleep になる', () => {
    const friend = foe(4, 2, { friendly: true, mode: 'IdleAsleep', groups: [group(3, 'Asleep')] })
    const choosing = perform(start([friend]), RIGHT).game
    const game = perform(choosing, { type: 'FightFriendly' }, unseen()).game
    expect(floorOf(perform(game, FLEE, ok).game).monsters[0]).toEqual({ ...friend, dazed: true })
  })
})

test('REQ-166: 位置を入れ替えて着いたマスでも、罠が作動する', () => {
  const friend = foe(4, 2, { friendly: true, mode: 'IdleWandering' })
  const game = start([friend], ({ floor }) => {
    floor.traps = [{ x: 4, y: 2, trapType: 'bear-trap', state: 'Hidden', dropsTo: null }]
  })
  const { events } = perform(perform(game, RIGHT).game, { type: 'PassFriendly' })
  expect(typesOf(events)).toContain('TrapSprung')
})
