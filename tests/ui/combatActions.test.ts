import { describe, expect, test } from 'vitest'
import type { CombatAction } from '../../src/domain/combat.ts'
import type { GameEvent } from '../../src/domain/turn.ts'
import { actionNotices } from '../../src/ui/combatActions.ts'
import { combatNewsOf } from '../../src/ui/combatNews.ts'
import type { Character } from '../../src/generated/save-data.ts'
import {
  DEFEND,
  FIGHT,
  fighting,
  group,
  perform,
  round,
  seen,
  withFoe,
  type Answers,
  type Setting,
} from '../domain/fights.ts'
import { gameIn, tables } from '../domain/games.ts'

const monsterId = tables.monsters.monsters[0]?.id ?? ''
const foe = { monsterId, identified: true }
/** 1つの行動ごとの、知らせの行数 */
const sizes = (...events: GameEvent[]) =>
  actionNotices(events, gameIn('Combat'), tables).map(({ lines }) => lines.length)

const HIT: GameEvent = { type: 'MemberAttacked', character: 1, foe, hits: 1, damage: 3, killed: false }
const BITTEN: GameEvent = { type: 'MonsterAttacked', foe, character: 1, hits: 1, damage: 3 }
const CAST: GameEvent = { type: 'SpellCast', character: 1, spell: 'halito' }
const BURNT: GameEvent = { type: 'FoesHurt', foe, damages: [{ amount: 3, killed: false }] }
const DIED: GameEvent = { type: 'Died', character: 1 }

test('REQ-253: 打撃は1つずつ、呪文は結果と一緒に示す', () => {
  expect(sizes(HIT, CAST, BURNT, BITTEN, BITTEN)).toEqual([1, 2, 1, 1])
})
test('REQ-253: 全グループへのダメージは、グループごとに分けて示す。状態は、そのグループのダメージと一緒に示す', () => {
  const damages = Array.from({ length: 9 }, () => ({ amount: 3, killed: false }))
  const burnt: GameEvent = { type: 'FoesHurt', foe, damages }
  const petrified: GameEvent = { type: 'FoesAfflicted', foe, status: 'Dead', count: 1 }
  expect(sizes(CAST, burnt, petrified, burnt, BURNT, HIT)).toEqual([11, 9, 1, 1])
  // 状態だけが起きたグループも分ける
  expect(sizes(CAST, burnt, { type: 'FoesHurt', foe, damages: [] }, petrified, BURNT)).toEqual([10, 1, 1])
})
test('REQ-253: 呪文が誰にも効かなかったグループは、分けずに続ける', () => {
  const vain: GameEvent = { type: 'FoesHurt', foe, damages: [{ amount: 0, killed: false }] }
  expect(sizes(CAST, vain, vain, vain)).toEqual([4])
  expect(sizes(CAST, BURNT, vain, BURNT)).toEqual([3, 1])
})
test('REQ-253: バックスタブとかばうことは、続く打撃と一緒に示す', () => {
  expect(
    sizes({ type: 'Backstabbed', character: 1 }, HIT, { type: 'Covered', character: 1, ally: 2 }, BITTEN),
  ).toEqual([2, 2])
})
const ENDED: GameEvent = { type: 'RoundEnded' }
test('REQ-253: 打たれての死亡は打撃と一緒に、ラウンドの終わりの毒での死亡は、1人ずつ別に示す', () => {
  expect(sizes(BITTEN, DIED, ENDED)).toEqual([2])
  expect(sizes(BITTEN, { type: 'Poisoned', character: 1 }, ENDED, DIED, { ...DIED })).toEqual([2, 1, 1])
})
test('REQ-253: 増援に願いが及んだら、増援と一緒に示す', () => {
  expect(sizes(BITTEN, ENDED, { type: 'Reinforced' }, { type: 'FoesHushed', foe })).toEqual([1, 2])
})
test('REQ-253: 誰も傷つけないブレスが続いたら、1つにまとめる', () => {
  const breath: GameEvent = { type: 'Breathed', foe, element: 'Fire', damages: [] }
  expect(sizes(breath, breath, breath)).toEqual([1])
})
test('REQ-253: 戦闘の結果と、抜けた先で起きたことは含まない', () => {
  expect(
    sizes(HIT, { type: 'CombatWon' }, { type: 'XpGained', amount: 1 }, { type: 'HiddenDoorFound' }),
  ).toEqual([1])
  expect(sizes({ type: 'Fled' }, { type: 'CombatStarted', surprised: false })).toEqual([])
})
test('REQ-253: 全滅は、最後の打撃の後に示す。街に戻ってからの知らせは含まない', () => {
  expect(sizes(BITTEN, DIED, { type: 'PartyWiped' }, { type: 'ScenarioCompleted' })).toEqual([2, 1])
})

describe('REQ-253: 実際のラウンドを、行動の切れ目で分ける', () => {
  const using = withFoe({ hp: { count: 20, sides: 8, bonus: 0 } })
  const seven = (n: number) => Array.from({ length: 7 }, () => n)
  const mage = (spell: string): Partial<Character> => ({
    ...{ class: 'Mage', level: 13, knownSpells: [spell] },
    ...{ mp: { Mage: seven(1), Priest: seven(0) }, maxMp: { Mage: seven(9), Priest: seven(0) } },
  })
  const BITES: Answers = { MonsterInitiative: [9], MonsterTarget: [0], MonsterHits: [false] }
  const play = (
    members: Partial<Character>[],
    setting: Partial<Setting>,
    actions: CombatAction[],
    answers: Answers,
  ) => {
    const before = fighting(members, { groups: [group(90)], using, ...setting })
    const { game, told } = perform(before, round(...actions), answers, setting.using ?? using)
    const sheets = actionNotices(told, before, setting.using ?? using).map(({ lines }) => lines)
    return { before, game, told, sheets }
  }

  test('ログの行を、順番も数も変えずに分ける', () => {
    const { before, game, told, sheets } = play([{}], {}, [DEFEND], { ...BITES, ...seen() })
    expect(sheets).toHaveLength(1)
    expect(sheets.flat()).toEqual(combatNewsOf(told, before, game, using).lines)
  })
  test('全グループの呪文を分けても、ログの行の順番と数は変わらない', () => {
    const setting = { groups: [group(90, ['Paralyzed', 'Paralyzed']), group(90, ['Paralyzed'], 'm2')] }
    const { before, game, told, sheets } = play(
      [mage('tiltowait')],
      setting,
      [{ type: 'Cast', spell: 'tiltowait' }],
      { MemberInitiative: [0], SpellAmount: Array.from({ length: 30 }, () => 1), ...seen() },
    )
    expect(sheets.map((lines) => lines.length)).toEqual([3, 1])
    expect(sheets.flat()).toEqual(combatNewsOf(told, before, game, using).lines)
  })
  test('外れた打撃の後に、同じ者が毒で死亡したら、別に示す', () => {
    const { told, sheets } = play([{ hp: 1, poisoned: true }, {}], {}, [DEFEND, DEFEND], {
      ...BITES,
      ...seen(),
    })
    expect(told.map(({ type }) => type)).toEqual(['MonsterAttacked', 'RoundEnded', 'Died'])
    expect(sheets).toEqual([
      [expect.stringContaining('当たらなかった')],
      [expect.stringContaining('死亡した')],
    ])
  })
  test('最後の打撃の後に、時間で魅了が解けたら、別に示す', () => {
    const { sheets } = play(
      [{}],
      { groups: [group(90, ['Asleep']), group(90, ['Charmed'], 'm2')] },
      [FIGHT],
      { MemberInitiative: [0], MemberHits: [false], CharmEnds: [true], GroupAdvances: [false], ...seen() },
    )
    expect(sheets).toEqual([[expect.stringContaining('攻撃した')], [expect.stringContaining('魅了が解けた')]])
  })
  test('PALIOS で消えた場と呪文無効化は、呪文と一緒に示す', () => {
    const barriers = { partyScreen: 0, partyFizzle: 1, foeScreen: 0 }
    const { sheets } = play(
      [mage('palios')],
      { groups: [group(90, ['Asleep'])], state: { barriers, immuneUntil: 9 } },
      [{ type: 'Cast', spell: 'palios' }],
      { MemberInitiative: [0], BarrierHolds: [false], ...seen() },
    )
    expect(sheets.map((lines) => lines.length)).toEqual([3])
  })
  test('願いで消えた呪文無効化と、願いの代償は、呪文と一緒に示す', () => {
    const { sheets } = play(
      [mage('mahaman')],
      { groups: [group(90, ['Asleep'])], using: withFoe({ spellImmunity: 75 }), state: { immuneUntil: 9 } },
      [{ type: 'Cast', spell: 'mahaman', wish: 'StripImmunity' }],
      { MemberInitiative: [0], ...seen() },
    )
    expect(sheets.map((lines) => lines.length)).toEqual([4])
  })
  test('REQ-132: 全滅して LATUMAPIC が切れても、分かっていた敵の名前で示す', () => {
    const latumapic = { spell: 'latumapic', duration: 'WholeExpedition' as const, remainingTurns: null }
    const start = fighting([{ hp: 1 }], { groups: [{ ...group(90), identified: false }], using })
    const before = { ...start, party: { ...start.party, activeEffects: [latumapic] } }
    const { game, told } = perform(
      before,
      round(DEFEND),
      { ...BITES, MonsterHits: [true], MonsterDamage: [4] },
      using,
    )
    expect(game.mode).toBe('Town')
    const name = using.monsters.monsters.find(({ id }) => id === 'm1')?.name ?? '？'
    expect(actionNotices(told, before, using)[0]?.lines[0]).toContain(`${name}は`)
  })
})
