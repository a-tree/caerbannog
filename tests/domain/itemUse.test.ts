import { describe, expect, test } from 'vitest'
import type { CombatAction } from '../../src/domain/combat.ts'
import type { Game } from '../../src/domain/game.ts'
import type { Tables } from '../../src/domain/tables.ts'
import { execute, type Command } from '../../src/domain/turn.ts'
import type { Character } from '../../src/generated/save-data.ts'
import {
  askedFor,
  DEFEND,
  FIGHT,
  fighting,
  FOE,
  foesOf,
  group,
  holding,
  miss,
  perform,
  round,
  seen,
  typesOf,
  withFoe,
  type Answers,
} from './fights.ts'
import { addMember, data, freeze, gameIn, MODES, noDice, queuedDice, rules, withPhase } from './games.ts'
import { accepted, expectRejected, find, passed } from './operate.ts'

// アイテムを使う（REQ-49, 83, 91, 102, 179, 210〜212。Issue #91）

const ITEM = 1700
const wearing = (definitionId: string, curseKnown = false): Partial<Character> => ({
  inventory: [{ item: { id: ITEM, definitionId, quantity: 1, curseKnown }, equipped: true }],
})
const heldBy = (game: Game, id = 1) =>
  find(game, id).inventory.map(({ item, equipped }) => [item.definitionId, equipped])

describe('キャンプで使う', () => {
  /** 1人目が使い、2人目がいる */
  const camp = (user: Partial<Character>, ally: Partial<Character> = {}, mode: Game['mode'] = 'Camp') =>
    gameIn(mode, (save) => {
      Object.assign(save.roster[0] ?? {}, { class: 'Fighter', maxHp: 50, hp: 50 }, user)
      addMember(save, { maxHp: 50, hp: 50, ...ally })
      save.party.activeEffects = []
    })
  const use = (ally?: number): Command => ({
    ...{ type: 'UseItem', character: 1, item: ITEM },
    ...(ally !== undefined && { ally }),
  })
  const used = (definitionId: string) => ({ type: 'ItemUsed' as const, character: 1, definitionId })
  const broke = (definitionId: string, becomes = 'broken-item') => ({
    ...{ type: 'ItemBroke' as const, character: 1, definitionId, becomes },
  })
  const dice = (answers: Answers) => queuedDice(answers).dice

  test('REQ-102: 薬は仲間の HP を回復し、壊れたアイテムになる。MP は変わらない', () => {
    const before = camp(holding('dios-potion'), { hp: 20 })
    const after = accepted(before, use(2), dice({ ItemBreaks: [true], SpellAmount: [8] }), {}, [
      used('dios-potion'),
      broke('dios-potion'),
      { type: 'Healed', character: 2, amount: 8 },
    ])
    expect(after).toEqual({
      ...passed(before),
      roster: before.roster.map((c) => (c.id === 2 ? { ...c, hp: 28 } : { ...c, ...holding('broken-item') })),
    })
  })
  test('REQ-102: 明かりの巻物は、呪文と同じ効果が冒険の間続く', () => {
    const events = [
      used('lomilwa-scroll'),
      broke('lomilwa-scroll'),
      { type: 'SpellLasts' as const, spell: 'lomilwa' },
    ]
    const after = accepted(camp(holding('lomilwa-scroll')), use(), dice({ ItemBreaks: [true] }), {}, events)
    expect(after.party.activeEffects).toEqual([
      { spell: 'lomilwa', duration: 'WholeExpedition', remainingTurns: null },
    ])
  })
  test('REQ-94: 隠れ身の薬は、呪文と同じ長さだけ続く', () => {
    const events = [
      used('sopic-potion'),
      broke('sopic-potion'),
      { type: 'SpellLasts' as const, spell: 'sopic' },
    ]
    const after = accepted(camp(holding('sopic-potion')), use(), dice({ ItemBreaks: [true] }), {}, events)
    expect(after.party.activeEffects).toEqual([
      { spell: 'sopic', duration: 'ShortTurns', remainingTurns: rules.duration.shortTurns - 1 },
    ])
  })
  test('REQ-210: 沈黙していても使える', () => {
    const after = accepted(
      camp({ ...holding('latumofis-potion'), silenced: true, poisoned: true }),
      use(1),
      dice({ ItemBreaks: [true] }),
      {},
      [used('latumofis-potion'), broke('latumofis-potion'), { type: 'Cured', character: 1 }],
    )
    expect(find(after, 1)).toMatchObject({ poisoned: false, silenced: true })
  })
  test.each([
    ['持っていない', camp({ inventory: [] }), use(), 'NoItem'],
    ['使う品でない', camp(holding('long-sword')), use(), 'NotUsable'],
    ['壊れたアイテム', camp(holding('broken-item')), use(), 'NotUsable'],
    ['戦闘だけの呪文', camp(wearing('ring-of-porfic')), use(), 'ItemNotUsableHere'],
    ['移動中と戦闘の呪文', camp(holding('halito-scroll')), use(), 'ItemNotUsableHere'],
    ['装備していない、戦闘だけの品', camp(holding('ring-of-porfic')), use(), 'ItemNotUsableHere'],
    ['使う者が動けない', camp({ ...holding('dios-potion'), status: 'Paralyzed' }), use(1), 'NotOk'],
    ['相手が死亡している', camp(holding('dios-potion'), { status: 'Dead', hp: 0 }), use(2), 'AllyDead'],
    ['相手を選んでいない', camp(holding('dios-potion')), use(), 'NotInParty'],
    ['相手がパーティにいない', camp(holding('dios-potion')), use(9), 'NotInParty'],
  ] as const)('%s なら拒否する', (_label, game, command, reason) => {
    expectRejected(game, command, reason)
  })
  test('使う者がパーティにいないなら拒否する', () => {
    expectRejected(camp({}), { type: 'UseItem', character: 9, item: ITEM }, 'NotInParty')
  })
  test('REQ-07: 処理の途中には使えない', () => {
    const game = withPhase(camp(holding('dios-potion')), { kind: 'MonsterPhase' })
    expectRejected(game, use(1), 'Busy')
  })

  describe('REQ-179: 特別な力は、装備していなくても、クラスが合わなくても使える', () => {
    const user = (change: Partial<Character> = {}): Partial<Character> => ({
      ...{ class: 'Mage', alignment: 'Neutral', ...change },
      attributes: { strength: 10, iq: 10, piety: 10, vitality: 10, agility: 10, luck: 10 },
    })
    test('村正で力が1増える。壊れても力は起きる', () => {
      const after = accepted(
        camp({ ...user(), ...holding('muramasa-blade') }),
        use(),
        dice({ ItemBreaks: [true] }),
        {},
        [
          used('muramasa-blade'),
          broke('muramasa-blade'),
          { type: 'AttributeChanged', character: 1, attribute: 'strength', change: 1 },
        ],
      )
      expect(find(after, 1).attributes.strength).toBe(11)
      expect(heldBy(after)).toEqual([['broken-item', false]])
    })
    test('壊れなければ手元に残る。壊れる確率は T-05', () => {
      const { dice: queued, asked } = queuedDice({ ItemBreaks: [false] })
      const before = camp({ ...user(), ...holding('muramasa-blade') })
      const after = accepted(before, use(), queued, {}, [
        used('muramasa-blade'),
        { type: 'AttributeChanged', character: 1, attribute: 'strength', change: 1 },
      ])
      expect(heldBy(after)).toEqual([['muramasa-blade', false]])
      expect(asked).toEqual([['ItemBreaks', 0.5]])
    })
    test('力は 18 を超えない', () => {
      const strong = { ...user(), ...holding('muramasa-blade') }
      const before = camp({
        ...strong,
        attributes: { strength: 18, iq: 10, piety: 10, vitality: 10, agility: 10, luck: 10 },
      })
      const events = [used('muramasa-blade'), { type: 'SpellFailed' as const }]
      const after = accepted(before, use(), dice({ ItemBreaks: [false] }), {}, events)
      expect(after).toEqual(passed(before))
    })
    test('手裏剣で HP の上限だけが1増える', () => {
      const after = accepted(
        camp({ ...user(), ...holding('shuriken'), hp: 7, maxHp: 20 }),
        use(),
        dice({ ItemBreaks: [false] }),
        {},
        [used('shuriken'), { type: 'MaxHpGained', character: 1 }],
      )
      expect(find(after, 1)).toMatchObject({ hp: 7, maxHp: 21 })
    })
    test('聖なる鎧で、死亡していない全員の HP が上限になる。状態は変わらない', () => {
      const before = camp(
        { ...user(), ...holding('lords-garb'), hp: 1, maxHp: 20 },
        { status: 'Petrified', hp: 3, maxHp: 30 },
      )
      const after = accepted(before, use(), dice({ ItemBreaks: [false] }), {}, [
        used('lords-garb'),
        { type: 'Healed', character: 1, amount: 19 },
        { type: 'Healed', character: 2, amount: 27 },
      ])
      expect(find(after, 2)).toMatchObject({ status: 'Petrified', hp: 30 })
      const dead = camp({ ...user(), ...holding('lords-garb') }, { status: 'Dead', hp: 0 })
      const same = accepted(dead, use(), dice({ ItemBreaks: [false] }), {}, [
        used('lords-garb'),
        { type: 'SpellFailed' },
      ])
      expect(same).toEqual(passed(dead))
    })
    test('盗賊の短刀で、クラスだけが NINJA に変わる。条件は問わず、装備できない品だけが外れる', () => {
      const entry = (id: number, definitionId: string, equipped: boolean, curseKnown = false) => ({
        ...{ item: { id, definitionId, quantity: 1, curseKnown }, equipped },
      })
      const before = camp({
        ...user({ class: 'Lord', level: 9, xp: 5 }),
        inventory: [
          entry(ITEM, 'thieves-dagger', false),
          entry(1701, 'lords-garb', true),
          entry(1702, 'helm', true),
          entry(1703, 'long-sword', true),
        ],
      })
      const after = accepted(before, use(), dice({ ItemBreaks: [true] }), {}, [
        used('thieves-dagger'),
        broke('thieves-dagger'),
        { type: 'BecameNinja', character: 1 },
      ])
      expect(find(after, 1)).toEqual({
        ...find(before, 1),
        class: 'Ninja',
        inventory: [
          entry(ITEM, 'broken-item', false),
          entry(1701, 'lords-garb', false),
          entry(1702, 'helm', true),
          entry(1703, 'long-sword', true),
        ],
      })
    })
    test('すでに NINJA なら、何も起きないが、品は壊れる', () => {
      const before = camp({ ...user({ class: 'Ninja' }), ...holding('thieves-dagger') })
      const after = accepted(before, use(), dice({ ItemBreaks: [true] }), {}, [
        used('thieves-dagger'),
        broke('thieves-dagger'),
        { type: 'SpellFailed' },
      ])
      expect(heldBy(after)).toEqual([['broken-item', false]])
    })
    test('NINJA になっても、呪われた品は外れない', () => {
      const cursed = { item: { id: 1701, definitionId: 'lords-garb', quantity: 1, curseKnown: true } }
      const dagger = holding('thieves-dagger').inventory ?? []
      const before = camp({
        ...user({ class: 'Lord' }),
        inventory: [...dagger, { ...cursed, equipped: true }],
      })
      const after = accepted(before, use(), dice({ ItemBreaks: [true] }), {}, [
        used('thieves-dagger'),
        broke('thieves-dagger'),
        { type: 'BecameNinja', character: 1 },
      ])
      expect(heldBy(after)[1]).toEqual(['lords-garb', true])
    })
    test('装備中の品が壊れたアイテムになると、外れる。属性が合わない呪いも消える', () => {
      const after = accepted(
        camp({ ...user({ class: 'Ninja' }), ...wearing('shuriken', true) }),
        use(),
        dice({ ItemBreaks: [true] }),
        {},
        [used('shuriken'), broke('shuriken'), { type: 'MaxHpGained', character: 1 }],
      )
      expect(find(after, 1).inventory).toEqual(holding('broken-item').inventory)
    })
  })

  describe('REQ-211: 使える場面', () => {
    const muramasa = holding('muramasa-blade')
    test('街では、特別な力だけを使える', () => {
      const events = [
        used('muramasa-blade'),
        {
          type: 'AttributeChanged' as const,
          character: 1,
          attribute: 'strength' as const,
          change: 1 as const,
        },
      ]
      const strength = { strength: 9, iq: 10, piety: 10, vitality: 10, agility: 10, luck: 10 }
      accepted(
        camp({ ...muramasa, attributes: strength }, {}, 'Town'),
        use(),
        dice({ ItemBreaks: [false] }),
        {},
        events,
      )
      expectRejected(camp(holding('dios-potion'), {}, 'Town'), use(1), 'ItemNotUsableHere')
    })
    test.each(MODES.filter((mode) => mode !== 'Camp' && mode !== 'Town'))('%s では使えない', (mode) => {
      expectRejected(camp(muramasa, {}, mode), use(), 'WrongMode')
    })
  })
})

describe('戦闘で使う', () => {
  const PLAIN = withFoe({ sleepable: true, resists: [], spellImmunity: 0 })
  const at = (index = 0) => ({ monsterParty: FOE, group: index })
  const useAt = (index = 0): CombatAction => ({ type: 'Use', item: ITEM, target: at(index) })
  const useOn = (ally: number): CombatAction => ({ type: 'Use', item: ITEM, ally })
  const use: CombatAction = { type: 'Use', item: ITEM }
  const then = (members = 1): Answers => ({ MemberInitiative: [0], ...miss, ...seen(members) })
  const facing = (user: Partial<Character>, using: Tables = PLAIN) =>
    fighting([user], { groups: [group(9)], using })
  const problemOf = (game: Game, action: CombatAction) => {
    const result = execute(freeze(game), round(action), { ...data, tables: PLAIN, dice: noDice })
    return result.type === 'Rejected' ? result.reason : null
  }

  test('REQ-102: 炎の巻物でダメージを与える。MAGE でなくても使え、MP は変わらない', () => {
    const before = facing(holding('halito-scroll'))
    const answers = { ...then(), ItemBreaks: [true], SpellAmount: [5] }
    const { game: after, events, asked } = perform(before, round(useAt()), answers, PLAIN)
    expect(foesOf(after)?.[0]?.members[0]?.hp).toBe(4)
    expect(typesOf(events).slice(0, 3)).toEqual(['ItemUsed', 'ItemBroke', 'FoesHurt'])
    expect(askedFor(asked, 'ItemBreaks')).toEqual([1])
    expect(find(after, 1).mp).toEqual(find(before, 1).mp)
    expect(heldBy(after)).toEqual([['broken-item', false]])
  })
  test('薬は仲間に、守りの指輪は自分に効く', () => {
    const healed = perform(
      facing({ ...holding('dios-potion'), hp: 20 }),
      round(useOn(1)),
      { ...then(), ItemBreaks: [true], SpellAmount: [3] },
      PLAIN,
    )
    expect(find(healed.game, 1).hp).toBe(23)
    const guarded = perform(
      facing(wearing('ring-of-porfic')),
      round(use),
      { ...then(), ItemBreaks: [false] },
      PLAIN,
    )
    expect(guarded.game.combat?.acChanges).toMatchObject([{ character: 1 }])
    expect(heldBy(guarded.game)).toEqual([['ring-of-porfic', true]])
  })
  test('壊れない品は、判定しない', () => {
    const { game: after } = perform(
      facing({ ...wearing('evil-helm-plus-2', true) }),
      round(useAt()),
      { ...then(), SpellAmount: [1] },
      PLAIN,
    )
    expect(heldBy(after)).toEqual([['evil-helm-plus-2', true]])
  })
  test('壊れて別の装備品に変わったら、装備したままになる', () => {
    const { game: after } = perform(
      facing({ ...wearing('staff-of-montino'), class: 'Priest' }),
      round(useAt()),
      { ...then(), ItemBreaks: [true], FoeWithstands: [false] },
      PLAIN,
    )
    expect(heldBy(after)).toEqual([['staff', true]])
  })
  test('REQ-210: 沈黙していても使える', () => {
    const { events } = perform(
      facing({ ...holding('halito-scroll'), silenced: true }),
      round(useAt()),
      { ...then(), ItemBreaks: [true], SpellAmount: [5], VoiceReturns: [false] },
      PLAIN,
    )
    expect(typesOf(events)).toContain('FoesHurt')
    expect(typesOf(events)).not.toContain('SpellInaudible')
  })
  test('REQ-212: 不意を突いたラウンドにも使える', () => {
    const surprised = fighting([holding('halito-scroll')], {
      ...{ groups: [group(9)], using: PLAIN, state: { surprised: true } },
    })
    const answers = { MemberInitiative: [0], ItemBreaks: [true], SpellAmount: [5], ...seen() }
    const { game: after } = perform(surprised, round(useAt()), answers, PLAIN)
    expect(foesOf(after)?.[0]?.members[0]?.hp).toBe(4)
  })
  test('REQ-202: 隠れている者が敵に使うと、姿を現す。味方に使っても現さない', () => {
    const hidden = (item: string) =>
      fighting([{ ...holding(item), class: 'Thief', hp: 20 }, {}], {
        ...{ groups: [group(9)], using: PLAIN, state: { hiddenCharacters: [1] } },
      })
    const answers = { ...then(2), ItemBreaks: [true], SpellAmount: [5] }
    const attacked = perform(hidden('halito-scroll'), round(useAt(), DEFEND), answers, PLAIN)
    expect(attacked.game.combat).toMatchObject({ hiddenCharacters: [], exposedCharacters: [1] })
    const healed = perform(
      hidden('dios-potion'),
      round(useOn(1), DEFEND),
      { ...answers, Spotted: [false] },
      PLAIN,
    )
    expect(healed.game.combat?.hiddenCharacters).toEqual([1])
  })
  test('REQ-91: 狙った相手がいなくなっていれば、使わず、壊れない', () => {
    const both = fighting([{}, holding('halito-scroll')], {
      ...{ groups: [group(1), group(9)], using: PLAIN },
    })
    const { game: after, events } = perform(
      both,
      round(FIGHT, useAt()),
      {
        ...{ MemberInitiative: [0, 9], MemberHits: [true], MemberDamage: [2, 2] },
        ...{ MonsterTarget: [0, 0], MonsterInitiative: [9, 9], MonsterHits: [false] },
        ...seen(2),
      },
      PLAIN,
    )
    expect(typesOf(events)).toContain('TargetGone')
    expect(heldBy(after, 2)).toEqual([['halito-scroll', false]])
  })
  test('REQ-91: 使う相手の仲間が先に死亡したら、使わず、壊れない', () => {
    const game = fighting([{ hp: 1 }, holding('dios-potion')], { groups: [group(9)], using: PLAIN })
    const { game: after, events } = perform(
      game,
      round(DEFEND, useOn(1)),
      {
        ...{ MemberInitiative: [9], MonsterTarget: [0], MonsterInitiative: [2] },
        ...{ MonsterHits: [true], MonsterDamage: [4], ...seen(1) },
      },
      PLAIN,
    )
    expect(typesOf(events)).toContain('AllyGone')
    expect(heldBy(after, 2)).toEqual([['dios-potion', false]])
  })
  test('REQ-143: 品でボスの組を全滅させても、目的を果たす', () => {
    const game = fighting([holding('halito-scroll')], {
      ...{ groups: [group(1, ['Ok'], 'm2')], joined: [group(90)], using: PLAIN, boss: true },
    })
    const { game: after } = perform(
      game,
      round(useAt()),
      {
        ...{ ...then(), MonsterTarget: [0, 0], MonsterInitiative: [9, 9] },
        ...{ ItemBreaks: [true], SpellAmount: [8] },
      },
      PLAIN,
    )
    expect(after.scenario?.goal.boss?.defeated).toBe(true)
  })
  test.each<[string, Partial<Character>, CombatAction, string]>([
    ['持っていない', { inventory: [] }, useAt(), 'NoItem'],
    ['使う品でない', holding('long-sword'), useAt(), 'NotUsable'],
    ['装備していない', holding('ring-of-porfic'), use, 'NotEquipped'],
    ['REQ-211: 特別な力は使えない', wearing('lords-garb'), use, 'ItemNotUsableHere'],
    ['キャンプだけの呪文', holding('sopic-potion'), use, 'ItemNotUsableHere'],
    ['狙う敵がいない', holding('halito-scroll'), useAt(1), 'NoTarget'],
    ['敵を選んでいない', holding('halito-scroll'), use, 'NoTarget'],
    ['仲間でない', holding('dios-potion'), useOn(99), 'NotInParty'],
  ])('%s なら拒否する', (_label, user, action, reason) => {
    const lord = user.inventory?.[0]?.equipped ? { ...user, class: 'Lord' as const } : user
    expect(problemOf(facing(lord), action)).toBe(reason)
  })
})
