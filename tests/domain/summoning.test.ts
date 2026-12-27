import { describe, expect, test } from 'vitest'
import type { CombatAction } from '../../src/domain/combat.ts'
import type { Game } from '../../src/domain/game.ts'
import type { Tables } from '../../src/domain/tables.ts'
import { advance, execute } from '../../src/domain/turn.ts'
import type { Character } from '../../src/generated/save-data.ts'
import {
  askedFor,
  DEFEND,
  fighting,
  FOE,
  foesOf,
  group,
  hpsOf,
  miss,
  perform,
  round,
  seen,
  typesOf,
  type Answers,
  type Row,
  type Status,
} from './fights.ts'
import { data, freeze, noDice, rules, tables, withPhase } from './games.ts'

// 召喚の呪文と、召喚したモンスターの戦い（REQ-100, 160, 216〜218）

/** 仮のモンスターの性質を変えた表。m1 は敵、m2 は召喚したモンスターに使う */
const using = (foe: Partial<Row> = {}, ally: Partial<Row> = {}): Tables => ({
  ...tables,
  monsters: {
    ...tables.monsters,
    monsters: tables.monsters.monsters.map((row) => {
      if (row.id === 'm1')
        return { ...row, ac: 10, hp: { count: 1, sides: 8, bonus: 0 }, attacks: [die(8)], ...foe }
      return row.id === 'm2'
        ? { ...row, ac: 5, hp: { count: 5, sides: 8, bonus: 0 }, attacks: [die(8)], ...ally }
        : row
    }),
  },
})
const die = (sides: number) => ({ count: 1, sides, bonus: 0 })
const PLAIN = using()

const points = (left: number) => ({
  Mage: Array.from({ length: 7 }, () => left),
  Priest: Array.from({ length: 7 }, () => left),
})
const CASTER: Partial<Character> = {
  ...{ class: 'Bishop', level: 10, knownSpells: ['socordi', 'bamordi'] },
  ...{ mp: points(3), maxMp: points(9) },
}
const cast = (spell: string): CombatAction => ({ type: 'Cast', spell })
const effectOf = (spell: string) => {
  const effect = tables.spells.spells.find(({ id }) => id === spell)?.effect
  if (effect?.type !== 'Summon') throw new Error(`${spell} が召喚でない`)
  return effect
}
const rowsFor = (spell: string) =>
  tables.monsters.monsters.filter(({ kind }) => effectOf(spell).kinds.includes(kind))

/** 召喚したモンスターが、すでにいる戦闘 */
const allied = (
  foes: ReturnType<typeof group>[],
  ally = group(20, ['Ok'], 'm2'),
  setting: { using?: Tables; boss?: boolean; members?: Partial<Character>[] } = {},
): Game =>
  fighting(setting.members ?? [{}], {
    groups: foes,
    using: setting.using ?? PLAIN,
    boss: setting.boss ?? false,
    state: { summoned: [ally] },
  })
const alliesOf = (game: Game) => game.combat?.summoned.map(({ members }) => members.map(({ hp }) => hp))
/** 勝ったときの、倒した組が残す宝箱 */
const CHEST: Answers = {
  ...{ ChestTrapKind: [0], ChestGold: [2, 3], ChestGoldMultiplier: [1], ChestHasItem: [false] },
}
/** 敵の1体は、パーティを狙って外す */
const foeMisses: Answers = { MonsterTargetsAlly: [false], MonsterTarget: [0] }
/** 召喚した1体が先に、敵の先頭のグループの1体目を打つ */
const allyFirst: Answers = { MonsterInitiative: [2, 9], AllyAims: [0], ClashTarget: [0] }

describe('REQ-100: 呼び出す', () => {
  const game = (change: Partial<Character> = {}) =>
    fighting([{ ...CASTER, ...change }], { groups: [group(9)], using: PLAIN })
  test('術者のレベルの半分から、同じレベルまでの、決まった種類から選ぶ', () => {
    for (const spell of ['socordi', 'bamordi']) {
      const levels = rowsFor(spell)
        .map(({ hp }) => hp.count)
        .filter((count) => count >= 5 && count <= 10)
      expect(levels.length).toBeGreaterThan(1)
      expect(summonWith(game(), spell).asked).toContainEqual(['SummonedKind', levels.length])
    }
  })
  test('MP が減り、来た者は味方のグループになって、そのラウンドには行動しない', () => {
    const { game: after, events, asked } = summonWith(game(), 'socordi')
    expect(after.roster[0]?.mp.Mage[4]).toBe(2)
    const [ally, ...others] = after.combat?.summoned ?? []
    expect(others).toEqual([])
    expect(ally).toMatchObject({ identified: true })
    expect(ally?.members.every(({ hp, status }) => hp > 0 && status === 'Ok')).toBe(true)
    expect(events).toContainEqual({
      type: 'Summoned',
      monsterId: ally?.monsterId,
      count: ally?.members.length,
    })
    expect(askedFor(asked, 'AllyAims')).toEqual([])
    // 敵の組には加わらない
    expect(after.combat?.line).toEqual([{ monsterParty: FOE, group: 0 }])
  })
  test('範囲に誰もいないほど術者が強ければ、いちばん強い者を呼ぶ', () => {
    for (const spell of ['socordi', 'bamordi']) {
      const strongest = Math.max(...rowsFor(spell).map(({ hp }) => hp.count))
      const { game: after } = summonWith(game({ level: strongest * 2 + 10 }), spell)
      const id = after.combat?.summoned[0]?.monsterId
      expect(rowsFor(spell).find((row) => row.id === id)?.hp.count).toBe(strongest)
    }
  })
  test('どのレベルの術者でも、呼び出せる者がいる', () => {
    for (let level = 1; level <= 40; level++)
      for (const spell of ['socordi', 'bamordi'])
        expect(alliesOf(summonWith(game({ level }), spell).game)).toHaveLength(1)
  })
  test('REQ-216: 呼び出した者が残っているうちは、唱えられず、MP も減らない', () => {
    const busy = allied([group(9)], group(20, ['Paralyzed'], 'm2'), { members: [CASTER] })
    const result = execute(freeze(busy), round(cast('bamordi')), { ...data, tables: PLAIN, dice: noDice })
    expect(result).toEqual({ type: 'Rejected', reason: 'AlreadySummoned' })
  })
  test('REQ-216: 同じラウンドに2人が唱えたら、後の者は唱えず、MP も減らない', () => {
    const both = fighting([CASTER, CASTER], { groups: [group(9)], using: PLAIN })
    const { game: after, events } = summonWith(both, 'socordi', [cast('socordi'), cast('bamordi')])
    expect(events).toContainEqual({ type: 'GateClosed', character: 2 })
    expect(after.roster.map(({ mp }) => [mp.Mage[4], mp.Priest[4]])).toEqual([
      [2, 3],
      [3, 3],
    ])
    expect(after.combat?.summoned).toHaveLength(1)
  })
  test('REQ-160: 戦闘を抜けると、いなくなる', () => {
    const game = allied([group(1)])
    const { game: after } = perform(
      game,
      round(DEFEND),
      { ...foeMisses, ...allyFirst, ...CHEST, MonsterHits: [true], MonsterDamage: [8] },
      PLAIN,
    )
    expect(after.mode).toBe('Exploration')
    expect(after.combat).toBeNull()
  })
})

/** 1 か、候補の最後の者を選び続ける Dice で唱える。来る者の種類によって、ダイスの個数が違うため */
function summonWith(game: Game, spell: string, actions: CombatAction[] = [cast(spell)]) {
  const asked: [string, ...number[]][] = []
  const dice = {
    chance: ({ kind }: { kind: string }, probability: number) => {
      asked.push([kind, probability])
      return false
    },
    pick: <T>({ kind }: { kind: string }, candidates: readonly T[]) => {
      asked.push([kind, candidates.length])
      return candidates.at(-1) as T
    },
    roll: ({ kind }: { kind: string }, min: number, max: number) => {
      asked.push([kind, min, max])
      return min
    },
  }
  const result = execute(freeze(game), round(...actions), { ...data, tables: PLAIN, dice })
  if (result.type === 'Rejected') throw new Error(result.reason)
  return { ...result, asked }
}

describe('REQ-217: 召喚したモンスターの行動', () => {
  test('前の2グループから1つを選んで打つ。倒した分の経験値が入る', () => {
    const game = allied([group(5), group(5), group(5)])
    const {
      game: after,
      asked,
      events,
    } = perform(
      game,
      round(DEFEND),
      {
        ...{ MonsterInitiative: [2, 9, 9, 9], AllyAims: [1], ClashTarget: [0] },
        ...{ MonsterHits: [true, false, false], MonsterDamage: [8] },
        ...{ MonsterTargetsAlly: [false, false, false], MonsterTarget: [0, 0, 0] },
        ...seen(),
      },
      PLAIN,
    )
    expect(askedFor(asked, 'AllyAims')).toEqual([2])
    expect(foesOf(after)).toHaveLength(2)
    expect(after.combat?.xp).toBe(tables.monsters.monsters.find(({ id }) => id === 'm1')?.xp)
    expect(events).toContainEqual({
      ...{ type: 'MonstersClashed', attacker: { monsterId: 'm2', identified: true }, isAlly: true },
      ...{ target: { monsterId: 'm1', identified: true }, hits: 1, damage: 8, outcome: 'Killed' },
    })
  })
  test('命中は、レベルと、呪文で変わった敵の AC で決まる。眠っている敵には2倍', () => {
    const game = allied([group(50, ['Asleep'])])
    const [entry] = game.combat?.line ?? []
    if (!game.combat || !entry) throw new Error('戦闘でない')
    const weakened = { ...game, combat: { ...game.combat, line: [{ ...entry, acChange: 3 }] } }
    const { game: after, asked } = perform(
      weakened,
      round(DEFEND),
      {
        MonsterInitiative: [2],
        AllyAims: [0],
        ClashTarget: [0],
        MonsterHits: [true],
        MonsterDamage: [8],
        ...seen(),
      },
      PLAIN,
    )
    // 20 − 13 − 5 = 2 以上なら当たる
    expect(askedFor(asked, 'MonsterHits')).toEqual([0.9])
    expect(foesOf(after)?.[0]?.members[0]?.hp).toBe(50 - 16)
  })
  test.each<[Row['onHit'][number], Answers, string | null, number]>([
    ['Paralyze', { FoeWithstands: [false] }, 'Paralyzed', 49],
    ['Paralyze', { FoeWithstands: [true] }, null, 49],
    ['Petrify', { FoeWithstands: [false] }, 'Petrified', 0],
    ['CriticalHit', { MonsterFells: [true] }, 'Beheaded', 0],
    ['Poison', {}, null, 49],
  ])('打撃の効果 %s %o', (effect, answers, outcome, hp) => {
    const changed = using({}, { onHit: [effect] })
    const game = allied([group(50)], undefined, { using: changed })
    const { events, game: after } = perform(
      game,
      round(DEFEND),
      {
        ...{ ...foeMisses, ...allyFirst, ...answers },
        ...{
          MonsterHits: outcome === null || effect === 'Poison' ? [true, false] : [true],
          MonsterDamage: [1],
        },
        ...(outcome ? { MonsterTargetsAlly: [false], MonsterTarget: [0] } : {}),
        ...(hp > 0 ? seen() : CHEST),
      },
      changed,
    )
    expect(events.find(({ type }) => type === 'MonstersClashed')).toMatchObject({ outcome })
    if (hp > 0) expect(foesOf(after)?.[0]?.members[0]?.hp).toBe(hp)
    else expect(after.mode).toBe('Exploration')
  })
  test('石化は、ボスには効かない', () => {
    const changed = using({}, { onHit: ['Petrify'] })
    // fighting の boss は m2 をボスにする
    const game = allied([group(50, ['Ok'], 'm2')], undefined, { using: changed, boss: true })
    const { game: after } = perform(
      game,
      round(DEFEND),
      { ...foeMisses, ...allyFirst, MonsterHits: [true, false], MonsterDamage: [1], ...seen() },
      changed,
    )
    expect(foesOf(after)?.[0]?.members[0]?.hp).toBe(49)
  })
  test('REQ-143: ボスを倒せば、目的を果たす', () => {
    const game = allied([group(1, ['Ok'], 'm2')], undefined, { boss: true })
    const { game: after } = perform(
      game,
      round(DEFEND),
      { ...foeMisses, ...allyFirst, ...CHEST, MonsterHits: [true], MonsterDamage: [1] },
      PLAIN,
    )
    expect(after.scenario?.goal.boss?.defeated).toBe(true)
  })
  test('ブレスは、敵の1グループの全員に当たる。属性に強い敵には半分', () => {
    const changed = using({ resists: ['Fire'] }, { breath: 'Fire' })
    const game = allied([group(50, ['Paralyzed', 'Paralyzed']), group(50, ['Paralyzed'])], undefined, {
      using: changed,
    })
    const { game: after, events } = perform(
      game,
      round(DEFEND),
      { MonsterInitiative: [2], MonsterBreathes: [true], AllyAims: [0], ...seen() },
      changed,
    )
    expect(foesOf(after)?.map(({ members }) => members.map(({ hp }) => hp))).toEqual([[45, 45], [50]])
    expect(typesOf(events)).toEqual(expect.arrayContaining(['AllyBreathed', 'FoesHurt']))
  })
  test('呪文は、敵が唱えるものと同じ表から選び、敵に当てる。唱え続けると、使うレベルが下がる', () => {
    const changed = using({ resists: [], spellImmunity: 0 }, { mageSpells: 1 })
    const game = allied([group(50, ['Paralyzed', 'Paralyzed'])], undefined, { using: changed })
    const { game: after, events } = perform(
      game,
      round(DEFEND),
      {
        ...{ MonsterInitiative: [2], FoeCasts: [true], FoeSpellFavored: [false], FoeTires: [true] },
        ...{ AllyAims: [0], ClashTarget: [1], SpellAmount: [7], ...seen() },
      },
      changed,
    )
    expect(foesOf(after)?.[0]?.members.map(({ hp }) => hp)).toEqual([50, 43])
    expect(events).toContainEqual({ type: 'AllyCast', monsterId: 'm2', spell: 'halito' })
    expect(after.combat?.summoned[0]?.tired).toEqual({ Mage: 1, Priest: 0 })
    expect(hpsOf(after)).toEqual([50])
  })
  test('逃走に失敗したラウンドにも、行動する', () => {
    const { game: after } = perform(
      allied([group(50)]),
      { type: 'Flee' },
      {
        FleeSucceeds: [false],
        ...foeMisses,
        ...allyFirst,
        MonsterHits: [true, false],
        MonsterDamage: [8],
        ...seen(),
      },
      PLAIN,
    )
    expect(foesOf(after)?.[0]?.members[0]?.hp).toBe(42)
  })
})

describe('REQ-218: 敵の打撃', () => {
  const struck = (ally: ReturnType<typeof group>, answers: Answers, changed = PLAIN) =>
    perform(allied([group(50)], ally, { using: changed }), round(DEFEND), { ...answers, ...seen() }, changed)
  const still = (statuses: readonly Status[] = ['Paralyzed']) => group(20, statuses, 'm2')
  const aimsAtAlly: Answers = { MonsterTargetsAlly: [true], MonsterInitiative: [9], ClashTarget: [0] }

  test('決まった確率で、召喚したモンスターを打つ。パーティは傷つかない', () => {
    const {
      game: after,
      asked,
      events,
    } = struck(still(), {
      ...aimsAtAlly,
      ...{ MonsterHits: [true], MonsterDamage: [8], ParalysisEnds: [false] },
    })
    expect(askedFor(asked, 'MonsterTargetsAlly')).toEqual([rules.summon.targetPercent / 100])
    expect(alliesOf(after)).toEqual([[12]])
    expect(hpsOf(after)).toEqual([50])
    expect(events).toContainEqual(expect.objectContaining({ type: 'MonstersClashed', isAlly: false }))
  })
  test('全滅すると、いなくなったことを知らせ、また呼べる', () => {
    const weak = group(3, ['Paralyzed'], 'm2')
    const { game: after, events } = struck(weak, { ...aimsAtAlly, MonsterHits: [true], MonsterDamage: [8] })
    expect(after.combat?.summoned).toEqual([])
    expect(events).toContainEqual({ type: 'AlliesGone', monsterId: 'm2' })
  })
  test('倒れた者だけが除かれる', () => {
    const { game: after } = struck(
      {
        ...still(['Paralyzed', 'Paralyzed']),
        members: [
          { hp: 3, status: 'Paralyzed', silenced: false },
          { hp: 9, status: 'Paralyzed', silenced: false },
        ],
      },
      { ...aimsAtAlly, MonsterHits: [true], MonsterDamage: [8], ParalysisEnds: [false] },
    )
    expect(alliesOf(after)).toEqual([[9]])
  })
  test('パーティに狙える者がいなければ、必ず召喚したモンスターを狙う', () => {
    const game = allied([group(50)], still(), { members: [{ class: 'Ninja' }] })
    if (!game.combat) throw new Error('戦闘でない')
    const hidden = { ...game, combat: { ...game.combat, hiddenCharacters: [1] } }
    const { game: after } = perform(
      hidden,
      round(DEFEND),
      {
        ...{ MonsterInitiative: [9], ClashTarget: [0], MonsterHits: [true], MonsterDamage: [8] },
        ...{ Spotted: [false], ParalysisEnds: [false], ...seen() },
      },
      PLAIN,
    )
    expect(alliesOf(after)).toEqual([[12]])
  })
  test('麻痺は、ほかのモンスターと同じ確率で、ラウンドの終わりに解ける', () => {
    const { game: after, asked } = struck(still(), {
      ...{ ...miss, MonsterTargetsAlly: [false], ParalysisEnds: [true] },
    })
    expect(askedFor(asked, 'ParalysisEnds')).toEqual([(5 * rules.wakePercent.paralyzedPerLevel) / 100])
    expect(after.combat?.summoned[0]?.members[0]?.status).toBe('Ok')
  })
  test('敵のブレスは、召喚したモンスターに当たらない', () => {
    const changed = using({ breath: 'Fire' })
    const { game: after } = struck(
      still(),
      { MonsterBreathes: [true], MonsterInitiative: [9], Resist: [false], ParalysisEnds: [false] },
      changed,
    )
    expect(alliesOf(after)).toEqual([[20]])
    expect(hpsOf(after)).toEqual([25])
  })
  test('HP の回復する種類は、ラウンドの終わりに、ダイスの最大まで回復する', () => {
    const changed = using({}, { regeneration: 30 })
    const { game: after } = struck(
      still(),
      { ...miss, MonsterTargetsAlly: [false], ParalysisEnds: [false] },
      changed,
    )
    expect(alliesOf(after)).toEqual([[40]])
  })
})

test('召喚した者がいる戦闘も、続く MonsterTurn を進められる', () => {
  const game = withPhase(allied([group(9, ['Paralyzed'])]), { kind: 'MonsterPhase' })
  const { game: after } = advance(freeze(game), {
    ...data,
    tables: PLAIN,
    dice: { ...noDice, chance: () => false },
  })
  expect(alliesOf(after)).toEqual([[20]])
})
