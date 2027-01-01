import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import realParts from '../../src/data/t14-scenario-parts.json' with { type: 'json' }
import { mapAreas } from '../../src/domain/areas.ts'
import type { CombatAction } from '../../src/domain/combat.ts'
import { createDice } from '../../src/domain/dice.ts'
import type { CombatState, Game } from '../../src/domain/game.ts'
import { createDungeon } from '../../src/domain/generation.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { spellOf } from '../../src/domain/spellEffects.ts'
import { reservedIds, rowOf, type Tables } from '../../src/domain/tables.ts'
import { advance } from '../../src/domain/turn.ts'
import type { Character, MonsterParty, Scenario } from '../../src/generated/save-data.ts'
import type { ScenarioParts } from '../../src/generated/t14-scenario-parts.ts'
import { drawScenario, takeCommission } from './commissions.ts'
import {
  DEFEND,
  FIGHT,
  FOE,
  askedFor,
  fighting,
  foesOf,
  group,
  perform,
  round,
  seen,
  typesOf,
  type Answers,
  type Group,
} from './fights.ts'
import { data, freeze, noDungeon, queuedDice, rules, tables, withPhase } from './games.ts'
import { seeds, spread } from './seeds.ts'
import { floorOf, monster, scenarioWithMonsters, walkIn } from './walks.ts'

// ボスの配置、待ち方、倒れたとき、ABRIEL（REQ-142, 242〜246）

/** ボスのいる目的。一覧の1件目に出るように、どれもメイン依頼にする */
const bossGoals = (realParts as ScenarioParts).goals
  .filter(({ boss }) => boss !== null)
  .map((goal) => ({ ...goal, rank: 'Main' as const, omen: null }))
/** ボスのいる目的だけの、本番の題材 */
const minors = (realParts as ScenarioParts).goals.filter(({ rank }) => rank === 'Minor')
const BOSSES: Tables = {
  ...tables,
  scenarioParts: { ...(realParts as ScenarioParts), goals: [...bossGoals, ...minors] },
}
const make = (seed: readonly number[]): Scenario =>
  drawScenario({ rules, tables: BOSSES, dice: createDice(seed) })
const shape = (scenario: Scenario, seed: readonly number[]) =>
  createDungeon(scenario, { rules, tables: BOSSES, dice: createDice(seed), nextId: 1 })
const partiesOf = (dungeon: ReturnType<typeof shape>) => dungeon.floors.flatMap(({ monsters }) => monsters)

describe('REQ-242: 生成と配置', () => {
  test('ボスのいる目的では、ボスを決め、必要なものは付けない', () => {
    const scenarios = spread.slice(0, 40).map(make)
    for (const { goal } of scenarios) {
      const row = rowOf(bossGoals, goal.definitionId)
      expect(goal.boss).toEqual({ monsterId: row.boss?.monster, defeated: false })
      expect(goal.requires).toEqual([])
    }
    expect(new Set(scenarios.map(({ goal }) => goal.definitionId)).size).toBe(bossGoals.length)
  })
  test('最下階の目的の場所に、手下を連れたボスが起きて待つ。同じ部屋に、ほかの組はいない', async () => {
    await fc.assert(
      fc.property(seeds, (seed) => {
        const scenario = make(seed)
        const dungeon = shape(scenario, seed)
        const { goalAt, floors } = dungeon
        const row = rowOf(bossGoals, scenario.goal.definitionId).boss
        if (!row) throw new Error('ボスがいない')
        const bosses = partiesOf(dungeon).filter(({ boss }) => boss)
        expect(bosses).toMatchObject([
          { x: goalAt.x, y: goalAt.y, letter: row.letter, mode: 'IdleWandering', friendly: false },
        ])
        expect(goalAt.depth).toBe(scenario.floorCount)
        const last = floors.at(-1)?.monsters ?? []
        expect(last.some(({ boss }) => boss)).toBe(true)
        const groups = bosses[0]?.groups ?? []
        expect(groups.map(({ monsterId, members }) => [monsterId, members.length])).toEqual([
          [row.monster, 1],
          [row.minions.monster, row.minions.count],
        ])
        expect(groups.every(({ members }) => members.every(({ status }) => status === 'Ok'))).toBe(true)
        const areas = mapAreas(dungeon)
        const roomOf = ({ x, y }: MonsterParty) => areas.at({ depth: goalAt.depth, x, y })
        expect(last.filter((party) => roomOf(party) === areas.at(goalAt))).toHaveLength(1)
        const ids = partiesOf(dungeon).map(({ id }) => id)
        expect(new Set(ids).size).toBe(ids.length)
      }),
      { numRuns: 40 },
    )
  })
  test('REQ-121: 倒した後に作り直した形状には、いない', () => {
    for (const seed of spread.slice(0, 5)) {
      const scenario = make(seed)
      const { goal } = scenario
      if (!goal.boss) throw new Error('ボスがいない')
      const met: Scenario = {
        ...scenario,
        status: 'GoalMet',
        goal: { ...goal, boss: { ...goal.boss, defeated: true } },
      }
      expect(partiesOf(shape(met, seed)).filter(({ boss }) => boss)).toEqual([])
    }
  })
  test('REQ-246: ボスのモンスターは、階の編成に出ない', () => {
    const bossIds = bossGoals.map(({ boss }) => boss?.monster)
    for (const seed of spread.slice(0, 10)) {
      const used = make(seed).letterMap.flatMap(({ formation }) => formation.map((g) => g.monsterId))
      expect(used.filter((id) => bossIds.includes(id))).toEqual([])
    }
  })
})

describe('REQ-243: 待ち方', () => {
  const HALL = ['------------', '|<>........|', '|@.........|', '|..........|', '------------']
  const turn = (
    change: Partial<MonsterParty>,
    answers: Answers,
    { home = { depth: 1, x: 9, y: 3 }, monsterId = 'm2', at = 0 } = {},
  ) => {
    const { game } = walkIn(
      HALL,
      ({ floor, dungeon, scenario }) => {
        const groups = [group(3, ['Ok'], monsterId)]
        floor.monsters = [
          { ...monster(FOE, 9, 3), mode: 'IdleWandering', letter: 'R', boss: true, groups, ...change },
        ]
        dungeon.goalAt = home
        scenario.goal.boss = { monsterId, defeated: false }
      },
      { scenario: scenarioWithMonsters() },
    )
    const { dice, unused } = queuedDice(answers)
    const after = advance(freeze({ ...withPhase(game, { kind: 'MonsterPhase' }), turn: at }), {
      ...{ dice, rules, tables, createDungeon: noDungeon },
    })
    expect(findViolations(after.game, data)).toEqual([])
    expect(unused()).toBe(0)
    return floorOf(after.game).monsters[0]
  }
  const unnoticed = { MonsterNotices: [false] }
  test('気づくまで、目的の場所から動かず、徘徊の抽選もしない', () => {
    expect(turn({}, unnoticed)).toMatchObject({ x: 9, y: 3, mode: 'IdleWandering' })
  })
  test('離れていれば、歩いて戻る', () => {
    expect(turn({ x: 6 }, unnoticed)).toMatchObject({ x: 7, y: 3 })
  })
  test('REQ-268: 速いボスは、2マス動くターンに2マス戻り、着いたら行き過ぎない', () => {
    // どちらかの turn に2マス動く
    const xs = (x: number) =>
      [0, 1].map((at) => turn({ x }, unnoticed, { monsterId: 'caerbannog-rabbit', at })?.x)
    expect(xs(6).sort()).toEqual([7, 8])
    expect(xs(8)).toEqual([9, 9])
  })
  test('気づいたら、追ってくる', () => {
    expect(turn({}, { MonsterNotices: [true] })?.mode).toBe('Hostile')
    expect(turn({ mode: 'Hostile' }, {})).toMatchObject({ x: 8 })
  })
})

// --- 戦闘 ------------------------------------------------------------------------

/** m2 がボス、m1 が2体の手下。m2 の HP は 9、AC は 4 */
const beast = {
  ...(tables.scenarioParts.goals[0] ?? bossGoals[0]),
  id: 'beast',
  boss: {
    ...{ monster: 'm2', letter: 'R', minions: { monster: 'm1', count: 2 } },
    ...{ agility: 10, reachesBack: false, dodgePercent: 0, castsAbriel: true },
  },
} as ScenarioParts['goals'][number]
const USING: Tables = {
  ...tables,
  scenarioParts: { ...tables.scenarioParts, goals: [...tables.scenarioParts.goals, beast] },
  monsters: {
    ...tables.monsters,
    monsters: tables.monsters.monsters.map((row) => {
      if (row.id === 'm1') return { ...row, ac: 10, hp: { count: 1, sides: 8, bonus: 0 } }
      return row.id === 'm2' ? { ...row, ac: 4, hp: { count: 2, sides: 1, bonus: 7 } } : row
    }),
  },
}
const boss = (hp = 9, status: Parameters<typeof group>[1] = ['Ok']) => group(hp, status, 'm2')
const facing = (
  groups: Group[],
  { members = [{}], state = {} }: { members?: Partial<Character>[]; state?: Partial<CombatState> } = {},
): Game => {
  // 呪文を覚えていなければ、沈黙は選ばれない。最初の ABRIEL は、もう唱えてある
  const party = members.map((change) => ({ knownSpells: [], ...change }))
  const game = fighting(party, { groups, using: USING, boss: true, state: { bossWishes: 1, ...state } })
  if (!game.scenario) throw new Error('シナリオがない')
  const goal = { ...game.scenario.goal, definitionId: 'beast' }
  return { ...game, scenario: { ...game.scenario, goal } }
}
/** ラウンドの後の、モンスターの行動を飛ばす */
const ready = (game: Game) => withPhase(game, { kind: 'Input' })
const strikeAt = (index: number): CombatAction => ({
  type: 'Fight',
  target: { monsterParty: FOE, group: index },
})

describe('REQ-244: ボスが倒れたとき', () => {
  const kill: Answers = { MemberInitiative: [0], MemberHits: [true], MemberDamage: [2, 2] }
  const asleep = (hp: number) => group(hp, ['Asleep'])
  test('手下が残っていても、その時点で目的を果たす。残りは普通の組になる', () => {
    const game = facing([boss(1, ['Asleep']), asleep(8)])
    const { game: after, events } = perform(game, round(FIGHT), { ...kill, ...seen(1) }, USING)
    expect(typesOf(events)).toEqual(['MemberAttacked', 'GoalFulfilled'])
    expect(after.scenario).toMatchObject({ status: 'GoalMet', goal: { boss: { defeated: true } } })
    expect(floorOf(after).monsters).toMatchObject([
      { boss: false, letter: 'R', groups: [{ monsterId: 'm1' }] },
    ])
  })
  test('残った手下から逃げても、目的は果たしたまま。手下を倒しても、もう一度は果たさない', () => {
    const start = facing([boss(1, ['Asleep']), asleep(1)])
    const { game } = perform(start, round(FIGHT), { ...kill, ...seen(1) }, USING)
    const fled = perform(ready(game), { type: 'Flee' }, { FleeSucceeds: [true], FleeCell: [0] }, USING).game
    expect(fled).toMatchObject({ mode: 'Exploration', scenario: { status: 'GoalMet' } })
    const reward = { ChestTrapKind: [0], ChestGold: [2, 3], ChestGoldMultiplier: [1], ChestHasItem: [false] }
    const { events } = perform(ready(game), round(FIGHT), { ...kill, ...reward }, USING)
    expect(typesOf(events)).not.toContain('GoalFulfilled')
  })
  test('手下だけを倒しても、果たさない', () => {
    const game = facing([boss(9, ['Asleep']), asleep(1)], { members: [{ inventory: [] }] })
    const near = { ...game, combat: game.combat && { ...game.combat, line: [...game.combat.line].reverse() } }
    const { game: after } = perform(near, round(strikeAt(1)), { ...kill, ...seen(1) }, USING)
    expect(after.scenario?.status).toBe('Active')
    expect(floorOf(after).monsters).toMatchObject([{ boss: true, groups: [{ monsterId: 'm2' }] }])
  })
})

describe('REQ-244: 遠隔攻撃でボスが倒れたとき', () => {
  test('手下が残っていても、目的を果たし、残りは普通の組として追ってくる', () => {
    const caster: Partial<Character> = {
      ...{ class: 'Mage', level: 10, status: 'Ok', knownSpells: ['halito'] },
      ...{ mp: { Mage: [1, 0, 0, 0, 0, 0, 0], Priest: [0, 0, 0, 0, 0, 0, 0] } },
      ...{ maxMp: { Mage: [9, 0, 0, 0, 0, 0, 0], Priest: [0, 0, 0, 0, 0, 0, 0] } },
    }
    const { game } = walkIn(
      ['--------', '|<>....|', '|.@....|', '--------'],
      ({ floor, first, scenario }) => {
        Object.assign(first, caster)
        const groups = [boss(1), group(8)]
        floor.monsters = [{ ...monster(FOE, 5, 2), mode: 'IdleWandering', letter: 'R', boss: true, groups }]
        scenario.goal.boss = { monsterId: 'm2', defeated: false }
      },
      { scenario: scenarioWithMonsters() },
    )
    const order = { type: 'CastInField', character: 1, spell: 'halito', direction: 'Right' } as const
    const { game: after, events } = perform(game, order, { SpellAmount: [8] }, USING)
    expect(typesOf(events)).toContain('GoalFulfilled')
    expect(after.scenario?.status).toBe('GoalMet')
    expect(floorOf(after).monsters).toMatchObject([
      { boss: false, mode: 'Hostile', groups: [{ monsterId: 'm1' }] },
    ])
  })
})

describe('REQ-142, REQ-245: ボスの ABRIEL', () => {
  const wishes: Answers = { BossWishes: [true], MonsterInitiative: [5], ...seen(1) }
  const cast = (game: Game, answers: Answers = {}, using = USING) =>
    perform(game, round(...game.party.members.map(() => DEFEND)), { ...wishes, ...answers }, using)
  /** 傷のない、手下の揃ったボス。手下は眠っている */
  const full = () => [boss(), group(8, ['Asleep', 'Asleep'])]
  const caster: Partial<Character> = { class: 'Mage', knownSpells: ['halito'] }

  test('最初の1回の後は、決まった確率で、あと1回だけ唱える', () => {
    const { game, events, asked } = cast(facing(full()), { WishGranted: [1] })
    expect(askedFor(asked, 'BossWishes')).toEqual([rules.boss.abrielPercent / 100])
    expect(events[0]).toMatchObject({ type: 'FoeSpellCast', spell: 'abriel', foe: { monsterId: 'm2' } })
    expect(game.combat?.bossWishes).toBe(2)
    // もう抽選しないので、次のラウンドは打撃になる
    const blow = { MonsterInitiative: [5], MonsterTarget: [0], MonsterHits: [false], ...seen(1) }
    const next = perform(ready(game), round(DEFEND), blow, USING)
    expect(askedFor(next.asked, 'BossWishes')).toEqual([])
  })
  test('手下は唱えず、ボスのいない組も唱えない', () => {
    const game = facing([boss(9, ['Asleep']), group(8)])
    const miss = { MonsterTarget: [0], MonsterInitiative: [9], MonsterHits: [false], ...seen(1) }
    expect(askedFor(perform(game, round(DEFEND), miss, USING).asked, 'BossWishes')).toEqual([])
  })
  test('沈黙しているか、気が散っていれば、唱えない', () => {
    const miss = { MonsterTarget: [0], MonsterInitiative: [9], MonsterHits: [false], ...seen(1) }
    for (const change of [{ silenced: true }, { distracted: 5 }]) {
      const [lord, minions] = full()
      if (!lord || !minions) throw new Error('組がない')
      const hushed = { ...lord, members: lord.members.map((m) => ({ ...m, ...change })) }
      const free = { VoiceReturnsToFoe: [false], DistractionEnds: [false] }
      const answers = {
        ...miss,
        ...('silenced' in change
          ? { VoiceReturnsToFoe: free.VoiceReturnsToFoe }
          : { DistractionEnds: free.DistractionEnds }),
      }
      const { asked } = perform(facing([hushed, minions]), round(DEFEND), answers, USING)
      expect(askedFor(asked, 'BossWishes')).toEqual([])
    }
  })
  test('選ぶ前に倒されたら、起きない', () => {
    const answers = { BossWishes: [true], MonsterInitiative: [9], MemberInitiative: [0], ...seen(1) }
    const { events } = perform(
      facing([boss(1), group(8, ['Asleep', 'Asleep'])]),
      round(FIGHT),
      { ...answers, MemberHits: [true], MemberDamage: [2, 2] },
      USING,
    )
    expect(typesOf(events)).toEqual(['MemberAttacked', 'GoalFulfilled'])
  })
  test('効果のあるものだけから選ぶ', () => {
    const countOf = (game: Game, armored: number) =>
      askedFor(cast(game, { WishGranted: [armored] }).asked, 'WishGranted')
    // 傷がなく、手下が揃い、呪文を使う者もいないので、悪魔か AC
    expect(countOf(facing(full()), 1)).toEqual([2])
    // 傷つき、手下が減り、呪文を使う者がいれば、全て
    const worn = facing([boss(2), group(8, ['Asleep'])], { members: [caster] })
    expect(countOf(worn, 2)).toEqual([5])
  })
  test('全員の沈黙: 呪文を使える者がいれば選べ、耐性では防げない。死亡した者には及ばない', () => {
    const members = [caster, { ...caster }, { ...caster, status: 'Dead' as const, hp: 0 }]
    const game = facing(full(), { members })
    const { game: after, events } = perform(
      game,
      round(DEFEND, DEFEND),
      {
        BossWishes: [true],
        MonsterInitiative: [5],
        WishGranted: [0],
        ...seen(2),
      },
      USING,
    )
    expect(events[1]).toEqual({ type: 'Silenced', characters: [1, 2] })
    expect(after.roster.slice(0, 3).map(({ silenced }) => silenced)).toEqual([true, true, false])
  })
  test('悪魔を呼ぶ: 1体が、新しいグループとして加わる。ボスは選ばれない', () => {
    const reserved = reservedIds(USING)
    const demons = tables.monsters.monsters.filter(({ id, kind }) => kind === 'Demon' && !reserved.has(id))
    const hp = rowOf(tables.monsters.monsters, demons[0]?.id ?? '').hp
    const { game, events, asked } = cast(facing(full()), {
      ...{ WishGranted: [0], DemonCalled: [0], MonsterHp: Array.from({ length: hp.count }, () => 1) },
    })
    expect(askedFor(asked, 'DemonCalled')).toEqual([demons.length])
    expect(events[1]).toMatchObject({ type: 'DemonJoined', foe: { monsterId: demons[0]?.id } })
    expect(foesOf(game)?.map(({ monsterId, members }) => [monsterId, members.length])).toEqual([
      ['m2', 1],
      ['m1', 2],
      [demons[0]?.id, 1],
    ])
    expect(game.combat?.line).toHaveLength(3)
  })
  test('REQ-236: 味方の願いは、呼ばれた悪魔にも及ぶ', () => {
    const { game } = cast(facing(full(), { state: { decrees: ['stripped'] } }), {
      ...{ WishGranted: [0], DemonCalled: [0], MonsterHp: Array.from({ length: 10 }, () => 1) },
    })
    expect(game.combat?.line[2]?.stripped).toBe(true)
  })
  test('AC: 最良の値になる', () => {
    const { game, events } = cast(facing(full()), { WishGranted: [1] })
    expect(events[1]).toMatchObject({ type: 'BossArmored', armorClass: rules.wish.bestArmorClass })
    expect(game.combat?.line[0]?.acChange).toBe(rules.wish.bestArmorClass - 4)
  })
  test('HP: 元の値まで全快する', () => {
    const { game, events } = cast(facing([boss(2), group(8, ['Asleep', 'Asleep'])]), { WishGranted: [2] })
    expect(events[1]).toMatchObject({ type: 'BossHealed', amount: 7 })
    expect(foesOf(game)?.[0]?.members[0]?.hp).toBe(9)
  })
  test('手下: 減った分だけ、元の数まで加わる', () => {
    const { game, events } = cast(facing([boss(), group(8, ['Asleep'])]), {
      WishGranted: [2],
      MonsterHp: [5],
    })
    expect(events[1]).toMatchObject({
      type: 'MinionsRose',
      count: 1,
      foe: { monsterId: 'm1', identified: true },
    })
    expect(foesOf(game)?.[1]?.members).toMatchObject([{ status: 'Asleep' }, { hp: 5, status: 'Ok' }])
  })
  test('手下: 全滅していれば、新しいグループとして加わる', () => {
    const { game } = cast(facing([boss()]), { WishGranted: [2], MonsterHp: [5, 6] })
    expect(foesOf(game)?.map(({ members }) => members.map(({ hp }) => hp))).toEqual([[9], [5, 6]])
    expect(foesOf(game)?.[1]?.identified).toBe(true)
    expect(game.combat?.line.map((entry) => entry.group)).toEqual([0, 1])
  })
  test('敵のグループが上限なら、グループの増えるものは選ばない', () => {
    const crowd = [boss(), ...['m3', 'm4', 'm5'].map((id) => group(8, ['Asleep'], id))]
    const { asked, events } = cast(facing(crowd), { WishGranted: [0] })
    expect(askedFor(asked, 'WishGranted')).toEqual([1])
    expect(events[1]?.type).toBe('BossArmored')
  })
  test('呪文を妨げる場では失敗し、唱えたことになる。魔法の壁では防げない', () => {
    const base = facing(full(), { state: { barriers: { partyScreen: 9, partyFizzle: 0, foeScreen: 0 } } })
    expect(typesOf(cast(base, { WishGranted: [1] }).events)).toEqual(['FoeSpellCast', 'BossArmored'])
    if (!base.combat) throw new Error('戦闘中でない')
    const line = base.combat.line.map((entry) => ({ ...entry, fizzle: 9 }))
    const { game, events } = cast({ ...base, combat: { ...base.combat, line } }, { BarrierHolds: [true] })
    expect(typesOf(events)).toEqual(['FoeSpellCast', 'SpellFizzled'])
    expect(game.combat?.bossWishes).toBe(2)
  })
})

describe('REQ-142, REQ-247: 最初の ABRIEL', () => {
  const first = { bossWishes: 0 }
  const points = { Mage: [9, 9, 9, 9, 9, 9, 9], Priest: [0, 0, 0, 0, 0, 0, 0] }
  const mage: Partial<Character> = {
    ...{ class: 'Mage', level: 13, knownSpells: ['halito', 'bacortu', 'palios'], mp: points, maxMp: points },
  }
  const spell = (id: string): CombatAction => ({
    ...{ type: 'Cast', spell: id, target: { monsterParty: FOE, group: 0 } },
  })
  const minions = group(8, ['Asleep', 'Asleep'])
  const open = (members: Partial<Character>[] = [mage]) =>
    perform(
      facing([boss(), minions], { members, state: first }),
      round(...members.map(() => DEFEND)),
      { MonsterInitiative: [1], ...seen(members.length) },
      USING,
    )
  const idle = { BossWishes: [false], MonsterInitiative: [9], MonsterTarget: [0], MonsterHits: [false] }

  test('最初の番に、抽選せずに唱え、呪文無効化だけが起きる', () => {
    const { game, events, asked } = open()
    expect(events.slice(0, 2)).toMatchObject([
      { type: 'FoeSpellCast', spell: 'abriel' },
      { type: 'BarrierRaised', barrier: 'FoeImmunity' },
    ])
    expect(askedFor(asked, 'BossWishes')).toEqual([])
    expect(askedFor(asked, 'WishGranted')).toEqual([])
    expect(game.combat?.bossWishes).toBe(1)
  })
  test('次のラウンドの終わりまで、BACORTU も含めて、必ず防ぐ。その後は効く', () => {
    for (const id of ['halito', 'bacortu']) {
      const next = perform(
        ready(open().game),
        round(spell(id)),
        { MemberInitiative: [0], ...idle, ...seen(1) },
        USING,
      )
      expect(next.events).toContainEqual({ type: 'ScreenHeld', barrier: 'FoeImmunity' })
      expect(next.events).toContainEqual({ type: 'BarrierGone', barrier: 'FoeImmunity' })
      expect(next.game.combat?.immuneUntil).toBeNull()
    }
  })
  test('唱えるより先に当てた呪文は、防がれない', () => {
    const { events } = perform(
      facing([boss(), minions], { members: [mage], state: first }),
      round(spell('halito')),
      { MemberInitiative: [0], MonsterInitiative: [1], SpellAmount: [1], ...seen(1) },
      USING,
    )
    expect(typesOf(events)).toEqual(['SpellCast', 'FoesHurt', 'FoeSpellCast', 'BarrierRaised'])
  })
  test('PALIOS で、すぐに消える', () => {
    const { events, game } = perform(
      ready(open().game),
      round(spell('palios')),
      { MemberInitiative: [0], ...idle, ...seen(1) },
      USING,
    )
    expect(events.filter(({ type }) => type === 'BarrierGone')).toHaveLength(1)
    expect(game.combat?.immuneUntil).toBeNull()
  })
  const wisher: Partial<Character> = { ...mage, knownSpells: ['mahaman', 'halito'] }
  const wishing = (wish: 'StripImmunity' | 'SilenceFoes'): CombatAction => ({
    ...{ type: 'Cast', spell: 'mahaman', wish },
  })
  test('先に呪文無効化をなくす願いが叶っていれば、効果がないと知らせる', () => {
    const { game, events } = perform(
      facing([boss(), minions], { state: { ...first, decrees: ['stripped'] } }),
      round(DEFEND),
      { MonsterInitiative: [1], ...seen(1) },
      USING,
    )
    expect(typesOf(events)).toEqual(['FoeSpellCast', 'SpellFailed'])
    expect(game.combat).toMatchObject({ bossWishes: 1, immuneUntil: null })
  })
  test('呪文無効化をなくす願いは、無効化に防がれず、無効化を消す', () => {
    const { game, events } = perform(
      ready(open([wisher]).game),
      round(wishing('StripImmunity')),
      { MemberInitiative: [0], ...idle, ...seen(1) },
      USING,
    )
    expect(events.filter(({ type }) => type === 'BarrierGone')).toHaveLength(1)
    expect(game.combat?.immuneUntil).toBeNull()
  })
  test('敵を沈黙させる願いは、ABRIEL のほかに呪文を使わないボスにも叶う', () => {
    const { events, game } = perform(
      facing([boss(), minions], { members: [wisher], state: first }),
      round(wishing('SilenceFoes')),
      { MemberInitiative: [0], MonsterInitiative: [9], ...seen(1) },
      USING,
    )
    expect(typesOf(events)).toContain('SpellInaudible')
    expect(game.combat?.immuneUntil).toBeNull()
  })
  test('ボスのほかのグループと、品の呪文と、AC を変える呪文も防ぐ', () => {
    const user: Partial<Character> = {
      ...{ ...mage, knownSpells: ['morlis', 'halito'] },
      inventory: [
        {
          item: { id: 1700, definitionId: 'halito-scroll', quantity: 1, curseKnown: false },
          equipped: false,
        },
      ],
    }
    const target = { monsterParty: FOE, group: 1 }
    const actions: CombatAction[] = [
      { type: 'Cast', spell: 'halito', target },
      { type: 'Cast', spell: 'morlis', target },
      { type: 'Use', item: 1700, target },
    ]
    for (const action of actions) {
      const { events } = perform(
        ready(open([user]).game),
        round(action),
        { MemberInitiative: [0], ...idle, ...seen(1), ...(action.type === 'Use' && { ItemBreaks: [false] }) },
        USING,
      )
      expect(events).toContainEqual({ type: 'ScreenHeld', barrier: 'FoeImmunity' })
    }
  })
  test('奇襲した最初のラウンドには唱えず、次のラウンドに唱える。期限は、唱えたラウンドから数える', () => {
    const start = facing([boss(), minions], { state: { ...first, surprised: true } })
    const calm = perform(start, round(DEFEND), seen(1), USING).game
    expect(calm.combat).toMatchObject({ bossWishes: 0, immuneUntil: null })
    const cast = { MonsterInitiative: [1], ...seen(1) }
    const { game } = perform(ready(calm), round(DEFEND), cast, USING)
    expect(game.combat?.immuneUntil).toBe(game.combat?.round)
  })
  test('逃走に失敗したラウンドも、期限に数える', () => {
    const { game, events } = perform(
      ready(open().game),
      { type: 'Flee' },
      { FleeSucceeds: [false], ...idle, ...seen(1) },
      USING,
    )
    expect(events).toContainEqual({ type: 'BarrierGone', barrier: 'FoeImmunity' })
    expect(game.combat?.immuneUntil).toBeNull()
  })
  test('順番の前に麻痺したら、唱えたことにならない。沈黙させられたら、唱えたことになる', () => {
    for (const [id, count] of [
      ['rokdo', 0],
      ['montino', 1],
    ] as const) {
      const priest = { Mage: points.Mage, Priest: points.Mage }
      const both = { ...mage, class: 'Bishop' as const, knownSpells: [id], mp: priest, maxMp: priest }
      const { game } = perform(
        facing([boss(), minions], { members: [both], state: first }),
        round(spell(id)),
        {
          ...{ MemberInitiative: [0], MonsterInitiative: [1], FoeWithstands: [false], ...seen(1) },
        },
        USING,
      )
      expect(game.combat?.bossWishes).toBe(count)
    }
  })
  test('呪文を妨げる場では、最初の ABRIEL も失敗し、唱えたことになる', () => {
    const base = facing([boss(), minions], { state: first })
    if (!base.combat) throw new Error('戦闘中でない')
    const line = base.combat.line.map((entry) => ({ ...entry, fizzle: 9 }))
    const { game, events } = perform(
      { ...base, combat: { ...base.combat, line } },
      round(DEFEND),
      { MonsterInitiative: [1], BarrierHolds: [true], ...seen(1) },
      USING,
    )
    expect(typesOf(events)).toEqual(['FoeSpellCast', 'SpellFizzled'])
    expect(game.combat).toMatchObject({ bossWishes: 1, immuneUntil: null })
  })
})

describe('REQ-248〜250: ボスの素早さ、届き方、かわす確率', () => {
  const like = (change: Partial<NonNullable<ScenarioParts['goals'][number]['boss']>>): Tables => ({
    ...USING,
    scenarioParts: {
      ...USING.scenarioParts,
      goals: USING.scenarioParts.goals.map((goal) =>
        goal.id === 'beast' && goal.boss ? { ...goal, boss: { ...goal.boss, ...change } } : goal,
      ),
    },
  })
  const silent = { castsAbriel: false }
  const party = Array.from({ length: 6 }, () => ({}))
  test('ABRIEL を唱えないボスは、最初の番も打撃を行う', () => {
    const { events } = perform(
      facing([boss()], { state: { bossWishes: 0 } }),
      round(DEFEND),
      { MonsterInitiative: [5], MonsterTarget: [0], MonsterHits: [false], ...seen(1) },
      like(silent),
    )
    expect(typesOf(events)).toEqual(['MonsterAttacked'])
  })
  test('素早さ 18 は、キャラクターと同じ修正を受け、同じ順番なら味方が先になる', () => {
    const strike = { MemberInitiative: [1], MemberHits: [false], MonsterTarget: [0], MonsterHits: [false] }
    const { events } = perform(
      facing([boss()], { members: [{ attributes: { ...fast, agility: 18 } }] }),
      round(FIGHT),
      { ...strike, MonsterInitiative: [4], ...seen(1) },
      like({ ...silent, agility: 18 }),
    )
    expect(typesOf(events)).toEqual(['MemberAttacked', 'MonsterAttacked'])
  })
  test('素早さ 30 は、順番を振らずに、最も速い味方より先に動く', () => {
    const { events, asked } = perform(
      facing([boss()], { members: [{ attributes: { ...fast, agility: 18 } }] }),
      round(FIGHT),
      {
        ...{ MemberInitiative: [0], MemberHits: [false], MonsterTarget: [0], MonsterHits: [false] },
        ...seen(1),
      },
      like({ ...silent, agility: 30 }),
    )
    expect(typesOf(events)).toEqual(['MonsterAttacked', 'MemberAttacked'])
    expect(askedFor(asked, 'MonsterInitiative')).toEqual([])
  })
  test.each([
    [2, 9, ['MonsterAttacked', 'MemberAttacked']],
    [2, 8, ['MemberAttacked', 'MonsterAttacked']],
    [3, 9, ['MemberAttacked', 'MonsterAttacked']],
  ])('REQ-261: 迅速の薬を %i 本飲み、%i が出たら、素早さ 30 のボスとの順は %j', (count, rolled, order) => {
    const quickened = Array.from({ length: count }, () => ({ character: 1, initiative: -4, agility: 1 }))
    const { events } = perform(
      facing([boss()], { state: { quickened } }),
      round(FIGHT),
      {
        ...{ MemberInitiative: [rolled], MemberHits: [false], MonsterTarget: [0], MonsterHits: [false] },
        ...seen(1),
      },
      like({ ...silent, agility: 30 }),
    )
    expect(typesOf(events)).toEqual(order)
  })
  test('後列に届くボスは、6人の誰でも狙う。届かないボスは、前列だけを狙う', () => {
    for (const [reachesBack, count] of [
      [true, 6],
      [false, 3],
    ] as const) {
      const { asked } = perform(
        facing([boss()], { members: party }),
        round(...party.map(() => DEFEND)),
        { MonsterInitiative: [5], MonsterTarget: [count - 1], MonsterHits: [false], ...seen(6) },
        like({ ...silent, reachesBack }),
      )
      expect(askedFor(asked, 'MonsterTarget')).toEqual([count])
    }
  })
  test('後列に届くボスは、後ろのグループからでも必ず届き、隠れた者は狙わない', () => {
    const minions = ['m3', 'm4', 'm5'].map((id) => group(8, ['Asleep'], id))
    const { asked } = perform(
      facing([...minions, boss()], {
        members: [...party.slice(1), { class: 'Thief' }],
        state: { hiddenCharacters: [6] },
      }),
      round(...party.map(() => DEFEND)),
      {
        ...{ MonsterInitiative: [5], MonsterTarget: [0], MonsterHits: [false], ...seen(6) },
        Spotted: [false],
      },
      like({ ...silent, reachesBack: true }),
    )
    expect(askedFor(asked, 'MonsterReaches')).toEqual([])
    expect(askedFor(asked, 'MonsterTarget')).toEqual([5])
  })
  test('判定のない MAWXIWTZ の沈黙も、かわす確率で防ぐ', () => {
    const points = { Mage: [9, 9, 9, 9, 9, 9, 9], Priest: [0, 0, 0, 0, 0, 0, 0] }
    const mage: Partial<Character> = {
      ...{ class: 'Mage', level: 13, knownSpells: ['mawxiwtz'], mp: points, maxMp: points },
    }
    const rays = spellOf('mawxiwtz', tables)?.effect
    if (rays?.type !== 'Rays') throw new Error('光線でない')
    const silence = rays.rays.findIndex((ray) => ray.type === 'Inflict' && ray.status === 'Silenced')
    // 1本だけにした光線
    const using = like({ ...silent, dodgePercent: 50 })
    const spells = using.spells.spells.map((row) =>
      row.id === 'mawxiwtz' ? { ...row, effect: { ...rays, count: 1 } } : row,
    )
    const { asked, game } = perform(
      facing([boss()], { members: [mage] }),
      round({ type: 'Cast', spell: 'mawxiwtz' }),
      {
        ...{ MemberInitiative: [0], RayDrawn: [silence], FoeWithstands: [true] },
        ...{ MonsterInitiative: [9], MonsterTarget: [0], MonsterHits: [false], ...seen(1) },
      },
      { ...using, spells: { ...using.spells, spells } },
    )
    expect(askedFor(asked, 'FoeWithstands')).toEqual([0.5])
    expect(foesOf(game)?.[0]?.members[0]?.silenced).toBe(false)
  })
  test('移動画面で唱えた状態の呪文も、かわす', () => {
    const points = { Mage: [9, 9, 9, 9, 9, 9, 9], Priest: [0, 0, 0, 0, 0, 0, 0] }
    const { game } = walkIn(
      ['--------', '|<>....|', '|.@....|', '--------'],
      ({ floor, first, scenario }) => {
        Object.assign(first, { class: 'Mage', level: 13, status: 'Ok', knownSpells: ['rokdo'] })
        Object.assign(first, { mp: points, maxMp: points })
        const groups = [boss()]
        floor.monsters = [{ ...monster(FOE, 5, 2), mode: 'IdleWandering', letter: 'R', boss: true, groups }]
        scenario.goal.boss = { monsterId: 'm2', defeated: false }
        scenario.goal.definitionId = 'beast'
      },
      { scenario: scenarioWithMonsters() },
    )
    const order = { type: 'CastInField', character: 1, spell: 'rokdo', direction: 'Right' } as const
    const { asked } = perform(game, order, { FoeWithstands: [true] }, like({ dodgePercent: 50 }))
    expect(askedFor(asked, 'FoeWithstands')).toEqual([0.5])
  })
  test('状態の呪文を防ぐ確率は、かわす確率を下回らない', () => {
    const points = { Mage: [9, 9, 9, 9, 9, 9, 9], Priest: [0, 0, 0, 0, 0, 0, 0] }
    const mage: Partial<Character> = {
      ...{ class: 'Mage', level: 13, knownSpells: ['rokdo'], mp: points, maxMp: points },
    }
    const { asked, game } = perform(
      facing([boss()], { members: [mage] }),
      round({ type: 'Cast', spell: 'rokdo', target: { monsterParty: FOE, group: 0 } }),
      {
        ...{ MemberInitiative: [0], FoeWithstands: [true], MonsterInitiative: [9], MonsterTarget: [0] },
        ...{ MonsterHits: [false], ...seen(1) },
      },
      like({ ...silent, dodgePercent: 50 }),
    )
    expect(askedFor(asked, 'FoeWithstands')).toEqual([0.5])
    expect(foesOf(game)?.[0]?.members[0]?.status).toBe('Ok')
  })
})
const fast = { strength: 10, iq: 10, piety: 10, vitality: 10, agility: 10, luck: 10 }

test('REQ-246: 召喚で、ボスと、宝箱に化けるモンスターは来ない', () => {
  const goals = [...tables.scenarioParts.goals, ...bossGoals]
  const using: Tables = { ...tables, scenarioParts: { ...tables.scenarioParts, goals } }
  const summoner: Partial<Character> = {
    ...{ class: 'Mage', level: 16, knownSpells: ['socordi'] },
    ...{ mp: { Mage: [0, 0, 0, 0, 1, 0, 0], Priest: [0, 0, 0, 0, 0, 0, 0] } },
    ...{ maxMp: { Mage: [9, 9, 9, 9, 9, 9, 9], Priest: [0, 0, 0, 0, 0, 0, 0] } },
  }
  const game = fighting([summoner], { groups: [group(8, ['Asleep'])], using: tables })
  const kinds = ['Demon', 'Dragon', 'Enchanted', 'Mythical']
  // 古竜はレベル 16 の竜で、ミミックも呼べる種類なので、除かなければ候補に入る
  const reserved = [
    'ancient-dragon',
    'mimic',
    'greater-mimic',
    'legendary-black-beast',
    'arch-demon',
    'cave-hydra',
  ]
  const able = using.monsters.monsters.filter(
    ({ id, kind, hp }) => !reserved.includes(id) && kinds.includes(kind) && hp.count >= 8 && hp.count <= 16,
  )
  const [first] = able
  if (!first) throw new Error('召喚できる者がいない')
  const count = Array.from({ length: first.count.count }, () => 1)
  const hp = Array.from({ length: (count.length + first.count.bonus) * first.hp.count }, () => 1)
  const { asked } = perform(
    game,
    round({ type: 'Cast', spell: 'socordi' }),
    { MemberInitiative: [0], SummonedKind: [0], GroupSize: count, MonsterHp: hp, ...seen(1) },
    using,
  )
  expect(askedFor(asked, 'SummonedKind')).toEqual([able.length])
})

test('REQ-103: 街から、ボスのいる依頼を受けられる', () => {
  const { game } = walkIn(['----', '|<>|', '|@.|', '----'], () => undefined, { mode: 'Town' })
  // 1つの依頼にだけ現れるボスは、メイン依頼にすると INV-42 に反するので除く
  const shared = bossGoals.filter(({ id }) => ['sealing-amulet', 'woken-dragon'].includes(id))
  const scenarioParts = { ...BOSSES.scenarioParts, goals: [...shared, ...minors] }
  const using = { ...BOSSES, scenarioParts }
  const context = { rules, tables: using, dice: createDice([1, 2, 3, 4]), createDungeon }
  const taken = takeCommission(game, context)
  expect(taken.scenario?.goal.boss?.defeated).toBe(false)
  expect(findViolations(taken, context)).toEqual([])
})
