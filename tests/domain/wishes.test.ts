import { describe, expect, test } from 'vitest'
import type { CombatAction } from '../../src/domain/combat.ts'
import type { Game } from '../../src/domain/game.ts'
import { currentArmorClass } from '../../src/domain/memberEffects.ts'
import { reservedIds, type Tables } from '../../src/domain/tables.ts'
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
  perform,
  round,
  typesOf,
  withFoe,
  type Answers,
  type Group,
} from './fights.ts'
import { data, freeze, noDice, queuedDice, rules, tables } from './games.ts'
import { floorOf } from './walks.ts'

// REQ-232〜237: 願いの呪文（HAMAN、MAHAMAN、ABRIEL）

type Effect = Tables['spells']['spells'][number]['effect']
type WishName = Extract<Effect, { type: 'Wish' }>['wishes'][number]

const points = (left: number) => ({
  Mage: Array.from({ length: 7 }, () => left),
  Priest: Array.from({ length: 7 }, () => left),
})
const CASTER: Partial<Character> = {
  ...{ class: 'Mage', level: 10, hp: 50, maxHp: 50, knownSpells: ['haman', 'mahaman'], abrielUnlocked: true },
  ...{ mp: points(3), maxMp: points(9) },
}
const PLAIN = withFoe({ mageSpells: 0, priestSpells: 0, spellImmunity: 0, xp: 90 })
const CASTING = withFoe({ mageSpells: 3, priestSpells: 0, spellImmunity: 50, xp: 90 })

const HAMAN: CombatAction = { type: 'Cast', spell: 'haman' }
const ABRIEL: CombatAction = { type: 'Cast', spell: 'abriel' }
const mahaman = (wish: WishName, groupIndex?: number): CombatAction => ({
  ...{ type: 'Cast', spell: 'mahaman', wish },
  ...(groupIndex !== undefined && { target: { monsterParty: FOE, group: groupIndex } }),
})
/** 行動しない敵 */
const still = (hp: number, count = 1, monsterId = 'm1'): Group =>
  group(
    hp,
    Array.from({ length: count }, () => 'Asleep' as const),
    monsterId,
  )
const QUIET: Answers = { MemberInitiative: [0], Identifies: [false] }

const wishesOf = (spell: string, using: Tables = tables): readonly WishName[] => {
  const effect = using.spells.spells.find(({ id }) => id === spell)?.effect
  if (effect?.type !== 'Wish') throw new Error(`${spell} が願いでない`)
  return effect.wishes
}
/** その呪文の一覧を、1つだけにした表 */
const only = (spell: string, wish: WishName, using: Tables = PLAIN): Tables => ({
  ...using,
  spells: {
    ...using.spells,
    spells: using.spells.spells.map((row) =>
      row.id === spell && row.effect.type === 'Wish'
        ? { ...row, effect: { ...row.effect, wishes: [wish] } }
        : row,
    ),
  },
})
const find = (game: Game, id: number) => {
  const found = game.roster.find((c) => c.id === id)
  if (!found) throw new Error(`${id} がいない`)
  return found
}
/** 敵の番を済ませて、次のラウンドの入力を待つ */
function monstersAct(game: Game, using: Tables, answers: Answers = {}) {
  const { dice, asked, unused } = queuedDice(answers)
  const { game: after } = advance(freeze(game), { ...data, tables: using, dice })
  expect(unused()).toBe(0)
  return { game: after, asked }
}
/** 眠っている敵が、目を覚まさない */
const SLEEP: Answers = { MonsterWakes: [false] }
const membersOf = (game: Game, index = 0) => foesOf(game)?.[index]?.members
const refusal = (game: Game, action: CombatAction, using: Tables = PLAIN) => {
  const result = execute(freeze(game), round(action), { ...data, tables: using, dice: noDice })
  return result.type === 'Rejected' ? result.reason : null
}

describe('REQ-232: 代償', () => {
  test('MP のほかに、レベルが1つ下がり、HP の上限と経験値も合わせて減る', () => {
    const game = fighting([{ ...CASTER, xp: 9_999_999 }], { groups: [still(5)], using: PLAIN })
    const { game: after, events } = perform(game, round(mahaman('Shield')), QUIET, PLAIN)
    const caster = find(after, 1)
    expect(caster).toMatchObject({ level: 9, hp: 45, maxHp: 45 })
    expect(caster.xp).toBeLessThan(9_999_999)
    expect(caster.mp.Mage).toEqual([3, 3, 3, 3, 3, 3, 2])
    expect(caster.knownSpells).toContain('mahaman')
    expect(events).toContainEqual({ type: 'LevelSpent', character: 1, level: 9, maxHp: 45 })
  })
  test('順番の前に沈黙したら、MP だけが減る', () => {
    const using = withFoe({ mageSpells: 0, priestSpells: 2, breath: null, callsHelp: false, flees: false })
    const game = fighting([CASTER], { groups: [BITER], using })
    const row = using.combat.foeSpells.priest[1]
    const favored = row?.favored === 'montino'
    expect([row?.favored, row?.other]).toContain('montino')
    const answers: Answers = {
      ...{ ...QUIET, MemberInitiative: [9], MonsterInitiative: [2], FoeCasts: [true] },
      ...{
        ...(row?.favored !== row?.other && { FoeSpellFavored: [favored] }),
        FoeTires: [false],
        SpellResisted: [false],
        Withstands: [false],
      },
    }
    const { game: after } = perform(game, round(mahaman('Shield')), answers, using)
    expect(find(after, 1)).toMatchObject({ level: 10, silenced: true })
    expect(find(after, 1).mp.Mage[6]).toBe(2)
  })
  test('場に妨げられたら、MP だけが減る', () => {
    const state = { barriers: { partyScreen: 0, partyFizzle: 9, foeScreen: 0 } }
    const game = fighting([CASTER], { groups: [still(5)], using: PLAIN, state })
    const answers = { ...QUIET, BarrierHolds: [true] }
    const { game: after, events } = perform(game, round(mahaman('Shield')), answers, PLAIN)
    expect(find(after, 1)).toMatchObject({ level: 10, maxHp: 50 })
    expect(find(after, 1).mp.Mage[6]).toBe(2)
    expect(typesOf(events)).not.toContain('MembersAcChanged')
  })
})

/** 先に動く敵。1体がパーティの先頭を打つ */
const BITER = group(90)
const BITE: Answers = { MonsterTarget: [0], MonsterInitiative: [2], MonsterHits: [true], MonsterDamage: [1] }

describe('REQ-233, 99: 唱えられない者', () => {
  test('順番の前にレベル1に下げられたら、唱えず、MP も減らない', () => {
    const using = withFoe({
      mageSpells: 0,
      priestSpells: 0,
      drain: 1,
      attacks: [{ count: 1, sides: 8, bonus: 0 }],
    })
    const game = fighting([{ ...CASTER, level: 2 }], { groups: [BITER], using })
    const answers = { ...QUIET, ...BITE, MemberInitiative: [9] }
    const { game: after, events } = perform(game, round(mahaman('Shield')), answers, using)
    expect(find(after, 1)).toMatchObject({ level: 1, mp: points(3) })
    expect(events).toContainEqual({ type: 'WishUnspoken', character: 1, cause: 'LevelTooLow' })
  })
  test('レベル1の者は選べない。レベル2なら選べる', () => {
    const at = (level: number) => fighting([{ ...CASTER, level }], { groups: [still(5)], using: PLAIN })
    expect(refusal(at(1), mahaman('Shield'))).toBe('LevelTooLow')
    expect(refusal(at(1), HAMAN)).toBe('LevelTooLow')
    const { game } = perform(at(2), round(mahaman('Shield')), QUIET, PLAIN)
    expect(find(game, 1).level).toBe(1)
  })
  test('REQ-141, 99: ABRIEL は、使えるようになった者だけが、どのクラスでも唱えられる', () => {
    const using = only('abriel', 'PerfectArmor')
    const locked = fighting([{ ...CASTER, abrielUnlocked: false }], { groups: [still(5)], using })
    expect(refusal(locked, ABRIEL, using)).toBe('SpellUnknown')
    const fighter = { ...CASTER, class: 'Fighter', knownSpells: [] } satisfies Partial<Character>
    const unlocked = fighting([fighter], { groups: [still(5)], using })
    const { game } = perform(unlocked, round(ABRIEL), { ...QUIET, WishGranted: [0] }, using)
    expect(find(game, 1).level).toBe(9)
  })
  test('MAHAMAN は、一覧にある願いを選ばなければ唱えられない。全滅には相手も要る', () => {
    const game = fighting([CASTER], { groups: [still(5)], using: PLAIN })
    expect(refusal(game, { type: 'Cast', spell: 'mahaman' })).toBe('NoWish')
    expect(refusal(game, mahaman('SummonDemon'))).toBe('NoWish')
    expect(refusal(game, mahaman('SlayGroup'))).toBe('NoTarget')
  })
  test('キャンプでは唱えられない', () => {
    expect(tables.spells.spells.filter(({ effect }) => effect.type === 'Wish')).toMatchObject(
      ['haman', 'mahaman', 'abriel'].map((id) => ({ id, usableIn: ['Combat'] })),
    )
  })
})

describe('REQ-234: 願いの選び方', () => {
  test('一覧は、人間が決めたもの', () => {
    const common = ['HealAll', 'CureAll', 'SilenceFoes', 'StripImmunity']
    expect(wishesOf('haman')).toEqual(common)
    expect(wishesOf('mahaman')).toEqual([...common, 'Shield', 'SlayGroup', 'RaiseAll'])
    expect([...wishesOf('abriel')].sort()).toEqual(
      [
        ...['FellFoes', 'SilenceFoes', 'StripImmunity', 'SummonDemon', 'SlayGroup', 'PerfectArmor'],
        'RaiseAll',
      ].sort(),
    )
  })
  test('HAMAN は、効果のあるものだけから選ぶ', () => {
    // 傷ついた者がいて、敵は呪文を使わず、無効化もない
    const game = fighting([{ ...CASTER, hp: 20 }], { groups: [still(5)], using: PLAIN })
    const { game: after, asked } = perform(game, round(HAMAN), { ...QUIET, WishGranted: [0] }, PLAIN)
    expect(askedFor(asked, 'WishGranted')).toEqual([1])
    // 全快した後に、レベルとともに上限が下がる
    expect(find(after, 1)).toMatchObject({ hp: 45, maxHp: 45 })
  })
  test('効果のあるものが全てなら、全てから選ぶ', () => {
    const members = [{ ...CASTER, hp: 20, poisoned: true }]
    const game = fighting(members, { groups: [still(5)], using: CASTING })
    // 毒は、ラウンドの終わりに HP を減らす
    const { asked } = perform(game, round(HAMAN), { ...QUIET, WishGranted: [1] }, CASTING)
    expect(askedFor(asked, 'WishGranted')).toEqual([4])
  })
  test('効果のあるものがなければ、唱えず、MP もレベルも減らない', () => {
    const game = fighting([CASTER], { groups: [still(5)], using: PLAIN })
    for (const action of [HAMAN, mahaman('HealAll'), mahaman('RaiseAll')]) {
      const { game: after, events } = perform(game, round(action), QUIET, PLAIN)
      expect(find(after, 1)).toMatchObject({ level: 10, mp: points(3) })
      expect(events).toContainEqual({ type: 'WishUnspoken', character: 1, cause: 'NothingToGrant' })
    }
  })
  test('行動できない敵と、呪文を使い切った敵には、沈黙を数えない', () => {
    const using = only('haman', 'SilenceFoes', CASTING)
    const game = fighting([CASTER], { groups: [still(90)], using })
    const lined = (change: object): Game => ({
      ...game,
      combat: game.combat && { ...game.combat, line: game.combat.line.map((e) => ({ ...e, ...change })) },
    })
    for (const change of [{ felled: true }, { hushed: true }, { tired: { Mage: 3, Priest: 0 } }]) {
      const { events } = perform(lined(change), round(HAMAN), QUIET, using)
      expect(typesOf(events)).toContain('WishUnspoken')
    }
    const some = perform(
      lined({ tired: { Mage: 2, Priest: 0 } }),
      round(HAMAN),
      { ...QUIET, WishGranted: [0] },
      using,
    )
    expect(typesOf(some.events)).toContain('FoesHushed')
  })
  test('先に勝っていたら、HAMAN は何も払わず、MAHAMAN は選んだ願いを叶える', () => {
    const victory: Answers = {
      ...{ MemberInitiative: [0, 5], ChestTrapKind: [0], ChestGold: [2, 3] },
      ...{ ChestGoldMultiplier: [1], ChestHasItem: [false] },
    }
    const after = (second: CombatAction) => {
      const members = [CASTER, { ...CASTER, hp: 20 }]
      const game = fighting(members, { groups: [still(90)], using: PLAIN })
      return find(perform(game, round(mahaman('SlayGroup', 0), second), victory, PLAIN).game, 2)
    }
    expect(after(HAMAN)).toMatchObject({ level: 10, hp: 20, mp: points(3) })
    expect(after(mahaman('HealAll'))).toMatchObject({ level: 9, hp: 45 })
  })
  test('REQ-217: 召喚した組が倒れたラウンドにも、ABRIEL は召喚を選ばない', () => {
    const using = only('abriel', 'SummonDemon')
    const game = fighting([CASTER], {
      groups: [still(5)],
      using,
      state: { summoned: [group(0, ['Ok'], 'm2')] },
    })
    const answers = { ...QUIET }
    const { events } = perform(game, round(ABRIEL), answers, using)
    expect(typesOf(events)).toEqual(expect.arrayContaining(['WishUnspoken', 'SummonedFell']))
  })
  test('ABRIEL は、召喚した組が残っていれば、召喚を選ばない', () => {
    const using = only('abriel', 'SummonDemon')
    const state = { summoned: [group(20, ['Paralyzed'], 'm2')] }
    const game = fighting([CASTER], { groups: [still(5)], using, state })
    const { events } = perform(game, round(ABRIEL), { ...QUIET, ParalysisEnds: [false] }, using)
    expect(events).toContainEqual({ type: 'WishUnspoken', character: 1, cause: 'NothingToGrant' })
  })
})

describe('味方への願い', () => {
  const FALLEN: Partial<Character> = { hp: 0, status: 'Dead', maxHp: 40 }
  test('HealAll は、死者を除く全員の HP を全快させる', () => {
    const game = fighting([CASTER, { hp: 3 }, FALLEN], { groups: [still(5)], using: PLAIN })
    const answers = { MemberInitiative: [0], Identifies: [false, false] }
    const { game: after } = perform(game, round(mahaman('HealAll'), DEFEND), answers, PLAIN)
    expect(hpsOf(after)).toEqual([45, 50, 0])
    expect(find(after, 3).status).toBe('Dead')
  })
  test('CureAll は、毒・沈黙・眠り・麻痺・石化を治し、死者には効かない', () => {
    const members: Partial<Character>[] = [
      { ...CASTER, poisoned: true },
      { status: 'Petrified', silenced: true },
      { status: 'Paralyzed' },
      { status: 'Asleep' },
      FALLEN,
    ]
    const game = fighting(members, { groups: [still(5)], using: PLAIN })
    const answers = { MemberInitiative: [0], Identifies: [false, false, false, false] }
    const { game: after } = perform(game, round(mahaman('CureAll')), answers, PLAIN)
    expect(after.roster.map(({ status }) => status)).toEqual(['Ok', 'Ok', 'Ok', 'Ok', 'Dead'])
    expect(after.roster.some(({ poisoned, silenced }) => poisoned || silenced)).toBe(false)
  })
  test('Shield は、全員の AC を良くし、重なる', () => {
    const game = fighting([CASTER, {}], { groups: [still(5)], using: PLAIN })
    const answers = { MemberInitiative: [0], Identifies: [false, false] }
    const cast = (now: Game) => perform(now, round(mahaman('Shield'), DEFEND), answers, PLAIN).game
    const changes = (now: Game) =>
      now.roster.map(
        (c, i) => currentArmorClass(now, c, PLAIN) - currentArmorClass(game, find(game, i + 1), PLAIN),
      )
    const once = cast(game)
    expect(rules.wish.armorClass).toBe(-4)
    expect(changes(once)).toEqual([-4, -4])
    expect(changes(cast(monstersAct(once, PLAIN, SLEEP).game))).toEqual([-8, -8])
  })
  test('PerfectArmor は、全員の AC を -10 にし、もっと良い者は変えない', () => {
    const using = only('abriel', 'PerfectArmor')
    const state = { acChanges: [{ character: 2, change: -30 }] }
    const game = fighting([CASTER, {}, {}], { groups: [still(5)], using, state })
    const answers = { MemberInitiative: [0], Identifies: [false, false, false], WishGranted: [0] }
    const { game: after } = perform(game, round(ABRIEL, DEFEND, DEFEND), answers, using)
    const [first, second, third] = after.roster.map((c) => currentArmorClass(after, c, using))
    expect([first, third]).toEqual([-10, -10])
    expect(second).toBe(currentArmorClass(game, find(game, 2), using))
  })
  test('RaiseAll は、死者と灰の者を、必ず、生命力を下げずに、HP 全快で生き返らせる', () => {
    const members = [
      CASTER,
      { ...FALLEN, poisoned: true, silenced: true },
      { ...FALLEN, status: 'Ashes' as const },
      { ...FALLEN, status: 'Lost' as const },
    ]
    const game = fighting(members, { groups: [still(5)], using: PLAIN })
    const answers = { MemberInitiative: [0], Identifies: [false, false, false] }
    const { game: after, events } = perform(game, round(mahaman('RaiseAll')), answers, PLAIN)
    expect(after.roster.map(({ status, hp }) => [status, hp])).toEqual([
      ['Ok', 45],
      ['Ok', 40],
      ['Ok', 40],
      ['Lost', 0],
    ])
    expect(find(after, 2)).toMatchObject({ poisoned: false, silenced: false, attributes: { vitality: 10 } })
    expect(typesOf(events).filter((type) => type === 'Revived')).toHaveLength(2)
    // REQ-109: 続けて全滅したら、この戦闘で死亡した者として扱う
    expect(game.combat?.deadAtStart).toEqual([2, 3, 4])
    expect(after.combat?.deadAtStart).toEqual([4])
  })
  test('REQ-91: このラウンドに死亡して生き返った者は、選んであった行動をしない', () => {
    const using = withFoe({
      mageSpells: 0,
      priestSpells: 0,
      onHit: [],
      drain: 0,
      attacks: [{ count: 1, sides: 8, bonus: 0 }],
    })
    const game = fighting([{ hp: 1 }, CASTER], { groups: [BITER], using })
    const fight: CombatAction = { type: 'Fight', target: { monsterParty: FOE, group: 0 } }
    const answers = { ...BITE, MemberInitiative: [9, 4], Identifies: [false, false] }
    const { game: after, events } = perform(game, round(fight, mahaman('RaiseAll')), answers, using)
    expect(find(after, 1)).toMatchObject({ status: 'Ok', hp: 50 })
    expect(typesOf(events)).not.toContain('MemberAttacked')
  })
})

describe('敵への願い（REQ-235）', () => {
  const FOE_SCREEN = { barriers: { partyScreen: 0, partyFizzle: 0, foeScreen: 50 } }
  test('SilenceFoes は、レベルや壁によらず、全ての敵を黙らせる', () => {
    const using = withFoe({ mageSpells: 7, hp: { count: 20, sides: 8, bonus: 0 } })
    const groups = [still(90, 2), still(90, 1, 'm2')]
    const game = fighting([CASTER], { groups, using, state: FOE_SCREEN })
    const { game: after, events } = perform(game, round(mahaman('SilenceFoes')), QUIET, using)
    expect(foesOf(after)?.flatMap(({ members }) => members.map(({ silenced }) => silenced))).toEqual([
      true,
      true,
      true,
    ])
    expect(after.combat?.barriers.foeScreen).toBe(50)
    expect(events).toContainEqual({
      ...{ type: 'FoesHushed', foe: { monsterId: 'm1', identified: true } },
    })
  })
  test('StripImmunity の後は、攻撃呪文を無効化しない', () => {
    const spells = { ...CASTER, knownSpells: ['mahaman', 'halito'] }
    const game = fighting([spells], { groups: [still(90)], using: CASTING })
    const stripped = monstersAct(
      perform(game, round(mahaman('StripImmunity')), QUIET, CASTING).game,
      CASTING,
      SLEEP,
    ).game
    const halito: CombatAction = {
      ...{ type: 'Cast', spell: 'halito', target: { monsterParty: FOE, group: 0 } },
    }
    // 無効化（FoeUnaffected）を聞かれない
    const { game: after } = perform(stripped, round(halito), { ...QUIET, SpellAmount: [4] }, CASTING)
    expect(membersOf(after)?.[0]?.hp).toBeLessThan(90)
    // 2度目は、効果がない
    const again = perform(stripped, round(mahaman('StripImmunity')), QUIET, CASTING)
    expect(typesOf(again.events)).toContain('WishUnspoken')
  })
  test('SlayGroup は、選んだグループを全滅させ、経験値に数える', () => {
    const groups = [still(90, 1, 'm2'), still(90, 3)]
    const game = fighting([CASTER], { groups, using: PLAIN, state: FOE_SCREEN })
    const { game: after } = perform(game, round(mahaman('SlayGroup', 1)), QUIET, PLAIN)
    expect(foesOf(after)?.map(({ monsterId }) => monsterId)).toEqual(['m2'])
    expect(after.combat?.xp).toBe(270)
  })
  test('ABRIEL の全滅は、グループを無作為に選ぶ', () => {
    const using = only('abriel', 'SlayGroup')
    const groups = [still(90, 1, 'm2'), still(90, 3)]
    const game = fighting([CASTER], { groups, using })
    const answers = { ...QUIET, WishGranted: [0], WishedGroup: [0] }
    const { game: after, asked } = perform(game, round(ABRIEL), answers, using)
    expect(askedFor(asked, 'WishedGroup')).toEqual([2])
    expect(foesOf(after)?.map(({ monsterId }) => monsterId)).toEqual(['m1'])
  })
  test('ボス自身にも効き、目的を果たす', () => {
    const game = fighting([CASTER], { groups: [still(90, 1, 'm2')], using: PLAIN, boss: true })
    const answers: Answers = {
      ...{ MemberInitiative: [0], ChestTrapKind: [0], ChestGold: [2, 3] },
      ...{ ChestGoldMultiplier: [1], ChestHasItem: [false] },
    }
    const { game: after } = perform(game, round(mahaman('SlayGroup', 0)), answers, PLAIN)
    expect(after.mode).toBe('Exploration')
    expect(after.scenario?.goal.boss?.defeated).toBe(true)
  })
  test('ABRIEL の全滅は、指示に相手が付いていても、無作為に選ぶ', () => {
    const using = only('abriel', 'SlayGroup')
    const game = fighting([CASTER], { groups: [still(90, 1, 'm2'), still(90)], using })
    const aimed = { ...ABRIEL, target: { monsterParty: FOE, group: 1 } } as CombatAction
    const answers = { ...QUIET, WishGranted: [0], WishedGroup: [0] }
    const { game: after } = perform(game, round(aimed), answers, using)
    expect(foesOf(after)?.map(({ monsterId }) => monsterId)).toEqual(['m1'])
  })
  test('REQ-202: 敵への願いは姿を現し、味方への願いは隠れたまま', () => {
    const state = { hiddenCharacters: [1] }
    const game = fighting([{ ...CASTER, class: 'Ninja' }], { groups: [still(90)], using: CASTING, state })
    const cast = (wish: WishName) => perform(game, round(mahaman(wish)), QUIET, CASTING).game.combat
    expect(cast('SilenceFoes')).toMatchObject({ hiddenCharacters: [], exposedCharacters: [1] })
    expect(cast('Shield')).toMatchObject({ hiddenCharacters: [1], exposedCharacters: [] })
  })
  test('FellFoes は、全ての敵を、戦闘が終わるまで行動不能にする', () => {
    const using = only('abriel', 'FellFoes')
    const groups = [group(90, ['Ok', 'Asleep'])]
    const game = fighting([CASTER], { groups, using })
    const answers: Answers = {
      ...{ ...QUIET, WishGranted: [0], MonsterTarget: [0], MonsterInitiative: [9] },
    }
    const felled = perform(game, round(ABRIEL), answers, using).game
    expect(membersOf(felled)?.map(({ status }) => status)).toEqual(['Paralyzed', 'Paralyzed'])
    expect(felled.combat?.line[0]?.felled).toBe(true)
    // 麻痺が解けるか（ParalysisEnds）を聞かれない
    const { game: next } = monstersAct(felled, using)
    expect(membersOf(next)?.map(({ status }) => status)).toEqual(['Paralyzed', 'Paralyzed'])
    // 普通の麻痺なら、聞かれる
    const line = felled.combat?.line.map(({ felled: _, ...rest }) => rest) ?? []
    const plain = felled.combat ? { ...felled, combat: { ...felled.combat, line } } : felled
    expect(monstersAct(plain, using, { ParalysisEnds: [true, false] }).asked).toHaveLength(2)
  })
  test('REQ-236: 沈黙、無効化なし、行動不能は、後から加わった組にも効く', () => {
    const using = only('abriel', 'FellFoes', CASTING)
    const newcomers = [group(90, ['Ok', 'Ok'])]
    const game = fighting([CASTER], { groups: [still(90)], joined: newcomers, using })
    if (!game.combat) throw new Error('戦闘中でない')
    // 2組目を、まだ加わっていないことにする
    const line = game.combat.line.filter(({ monsterParty }) => monsterParty === FOE)
    const alone: Game = { ...game, combat: { ...game.combat, participants: [FOE], line } }
    const joinTo = (from: Game) => {
      const waiting: Game = { ...from, phase: { kind: 'JoinPhase' } }
      const { game: now, events } = advance(freeze(waiting), { ...data, tables: using, dice: noDice })
      const members = floorOf(now).monsters.find(({ id }) => id === FOE + 1)?.groups[0]?.members
      return {
        entry: now.combat?.line.find(({ monsterParty }) => monsterParty === FOE + 1),
        states: members?.map(({ status, silenced }) => [status, silenced]),
        events: typesOf(events),
      }
    }
    const joinAfter = (action: CombatAction, more: Answers = {}) =>
      joinTo(perform(alone, round(action), { ...QUIET, ...more }, using).game)
    const plain = [
      ['Ok', false],
      ['Ok', false],
    ]
    expect(joinTo(alone)).toMatchObject({ states: plain, events: ['Reinforced'] })
    expect(joinAfter(mahaman('SilenceFoes'))).toMatchObject({
      ...{ entry: { hushed: true }, events: ['Reinforced', 'FoesHushed'] },
      states: plain.map(([status]) => [status, true]),
    })
    expect(joinAfter(mahaman('StripImmunity'))).toMatchObject({
      ...{ entry: { stripped: true }, states: plain, events: ['Reinforced', 'FoesStripped'] },
    })
    expect(joinAfter(ABRIEL, { WishGranted: [0] })).toMatchObject({
      ...{ entry: { felled: true }, events: ['Reinforced', 'FoesFelled'] },
      states: plain.map(() => ['Paralyzed', false]),
    })
  })
  test('REQ-236: 呪文無効化をなくしたことは、持っていたグループだけを知らせる', () => {
    const groups = [still(90), still(90, 1, 'm2')]
    const game = fighting([CASTER], { groups, using: CASTING })
    const { game: after, events } = perform(game, round(mahaman('StripImmunity')), QUIET, CASTING)
    expect(events.filter(({ type }) => type === 'FoesStripped')).toEqual([
      { type: 'FoesStripped', foe: { monsterId: 'm1', identified: true } },
    ])
    expect(after.combat?.line.map(({ stripped }) => stripped)).toEqual([true, true])
  })
  test('REQ-236, 237: 願いの沈黙は解けず、呼ばれて来た者も黙ったまま', () => {
    const using = withFoe({ mageSpells: 5, priestSpells: 0, callsHelp: true, breath: null, flees: false })
    const game = fighting([CASTER], { groups: [group(90)], using })
    // 1体目が、このラウンドの後の順番で仲間を呼ぶ
    const answers: Answers = {
      ...{ ...QUIET, FoeCasts: [false], MonsterCalls: [true], MonsterInitiative: [9] },
      ...{ HelpComes: [true], MonsterHp: [8] },
    }
    const cast = perform(game, round(mahaman('SilenceFoes')), answers, using).game
    const silences = (now: Game) => membersOf(now)?.map(({ silenced }) => silenced)
    expect(silences(cast)).toEqual([true, true])
    const waiting = monstersAct(cast, using).game
    // 声が戻るか（VoiceReturnsToFoe）を聞かれない
    const quiet: Answers = {
      ...{ Identifies: [false], FoeCasts: [false, false], MonsterCalls: [false, false] },
      ...{ MonsterTarget: [0, 0], MonsterInitiative: [9, 9], MonsterHits: [false, false] },
    }
    expect(silences(perform(waiting, round(DEFEND), quiet, using).game)).toEqual([true, true])
  })
  test('SummonDemon は、術者のレベルによらず、最も強い悪魔を呼び出す', () => {
    const using = only('abriel', 'SummonDemon')
    const demons = using.monsters.monsters.filter(
      ({ id, kind }) => kind === 'Demon' && !reservedIds(using).has(id),
    )
    const strongest = demons.reduce((a, b) => (b.hp.count > a.hp.count ? b : a))
    const game = fighting([{ ...CASTER, level: 2 }], { groups: [still(90)], using })
    const answers: Answers = {
      ...{ ...QUIET, WishGranted: [0], SummonedKind: [0], GroupSize: [1] },
      MonsterHp: Array.from({ length: strongest.hp.count }, () => 1),
    }
    const { game: after, asked } = perform(game, round(ABRIEL), answers, using)
    expect(askedFor(asked, 'SummonedKind')).toEqual([1])
    expect(after.combat?.summoned.map(({ monsterId }) => monsterId)).toEqual([strongest.id])
  })
})
