import { describe, expect, test } from 'vitest'
import type { Direction } from '../../src/domain/cells.ts'
import type { Game } from '../../src/domain/game.ts'
import type { Command, Reason } from '../../src/domain/turn.ts'
import type { Character, MonsterParty } from '../../src/generated/save-data.ts'
import { askedFor, FOE, group, HERO, holding, party, perform, typesOf, withFoe } from './fights.ts'
import { addMember, gameIn, MODES, rules, withPhase } from './games.ts'
import { expectRejected, find } from './operate.ts'
import { floorOf, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// REQ-65〜68, 71〜73, 102, 129, 130, 210, 211, 213: 移動画面でアイテムを使う（Issue #92）。
// 効き方は呪文と共通なので、細かい場合は fieldSpells.test.ts で確かめる

const ITEM = 1700
const use = (direction: Direction = 'Right', character = 1): Command => ({
  ...{ type: 'UseItemInField', character, item: ITEM, direction },
})
const wearing = (definitionId: string): Partial<Character> => ({
  inventory: [{ item: { id: ITEM, definitionId, quantity: 1, curseKnown: false }, equipped: true }],
})
const using = withFoe({ xp: 90, sleepable: true, resists: [], spellImmunity: 0, invisible: false })
const ROWS = [
  '--------------------',
  '|<>................|',
  '|@.................|',
  '|..................|',
  '--------------------',
]
/** `@` の右 distance マスに、起きて徘徊している m1 の組を置く。使う者は、レベル1の FIGHTER */
function aiming(user: Partial<Character>, { distance = 4, foe = {}, edit }: Setting = {}): Game {
  return walkIn(
    ROWS,
    (parts) => {
      const { save, first, floor, at } = parts
      Object.assign(first, HERO, user)
      const { x, y } = at('@')
      floor.monsters = [
        { ...party(x + distance, y, FOE, [group(8, ['Ok', 'Ok'])]), mode: 'IdleWandering', ...foe },
      ]
      save.consecutiveRests = 2
      edit?.(parts)
    },
    { scenario: scenarioWithMonsters() },
  ).game
}
interface Setting {
  readonly distance?: number
  readonly foe?: Partial<MonsterParty>
  readonly edit?: (parts: Parts) => void
}
const used = (definitionId: string) => ({ type: 'ItemUsed', character: 1, definitionId })
const broke = (definitionId: string, becomes = 'broken-item') => ({
  ...{ type: 'ItemBroke', character: 1, definitionId, becomes },
})
const heldBy = (game: Game) =>
  find(game, 1).inventory.map(({ item, equipped }) => [item.definitionId, equipped])
const hps = (game: Game) =>
  floorOf(game).monsters[0]?.groups.map(({ members }) => members.map(({ hp }) => hp))

describe('REQ-102, 213: 離れた敵に使う', () => {
  test('呪文と同じ効果を起こし、品が壊れる。MP は減らず、turn が1進み、戦闘には入らない', () => {
    const game = aiming(holding('halito-scroll'))
    const { game: after, events } = perform(game, use(), { ItemBreaks: [true], SpellAmount: [3] }, using)
    expect(events).toEqual([
      used('halito-scroll'),
      broke('halito-scroll'),
      { type: 'FoesHurt', foe: { monsterId: 'm1', identified: true }, amounts: [3], killed: 0 },
      { type: 'Noticed' },
    ])
    expect(hps(after)).toEqual([[5, 8]])
    expect(floorOf(after).monsters[0]?.mode).toBe('Hostile')
    expect(heldBy(after)).toEqual([['broken-item', false]])
    expect(find(after, 1).mp).toEqual(find(game, 1).mp)
    expect(after).toMatchObject({
      ...{ mode: 'Exploration', combat: null, turn: game.turn + 1, consecutiveRests: 0 },
      ...{ phase: { kind: 'MonsterPhase' }, party: { position: game.party.position } },
    })
  })
  test('射程の中に相手がいなくても、壊れて、turn が進む', () => {
    const game = aiming(holding('halito-scroll'))
    const { game: after, events } = perform(game, use('Down'), { ItemBreaks: [true] }, using)
    expect(events).toEqual([used('halito-scroll'), broke('halito-scroll'), { type: 'SpellMissed' }])
    expect(heldBy(after)).toEqual([['broken-item', false]])
    expect(after.turn).toBe(game.turn + 1)
    expect(floorOf(after).monsters).toEqual(floorOf(game).monsters)
  })
  test('壊れなければ、装備したまま手元に残る。壊れる確率は T-05', () => {
    const { game, asked } = perform(
      aiming({ ...wearing('rod-of-flame'), class: 'Mage' }, { foe: { groups: [group(30, ['Ok', 'Ok'])] } }),
      use(),
      { ItemBreaks: [false], SpellAmount: [1, 1, 1, 1, 2, 2, 2, 2] },
      using,
    )
    expect(askedFor(asked, 'ItemBreaks')).toEqual([0.1])
    expect(hps(game)).toEqual([[26, 22]])
    expect(heldBy(game)).toEqual([['rod-of-flame', true]])
  })
  test('REQ-210: 沈黙していても使える', () => {
    const { events } = perform(
      aiming({ ...holding('halito-scroll'), silenced: true }),
      use(),
      { ItemBreaks: [true], SpellAmount: [3] },
      using,
    )
    expect(typesOf(events)).toContain('FoesHurt')
  })
  test('REQ-129: 眠りの巻物で全員が眠れば、追ってこない', () => {
    const { game } = perform(
      aiming(holding('katino-scroll')),
      use(),
      { ItemBreaks: [true], FoeWithstands: [false, false] },
      using,
    )
    expect(floorOf(game).monsters[0]?.mode).toBe('IdleAsleep')
  })
  test('REQ-130: MASOPIC の効果は、当たらなくても消える', () => {
    const edit = ({ save }: Parts) => {
      save.party.activeEffects = [{ spell: 'masopic', duration: 'WholeExpedition', remainingTurns: null }]
    }
    const game = aiming(holding('halito-scroll'), { edit })
    const { game: after } = perform(game, use('Down'), { ItemBreaks: [true] }, using)
    expect(after.party.activeEffects).toEqual([])
  })
  test('REQ-73: 倒すと、経験値を分ける', () => {
    const foe = { groups: [group(2, ['Ok', 'Ok'])] }
    const edit = ({ save }: Parts) => {
      addMember(save, HERO)
    }
    const { game } = perform(
      aiming(holding('halito-scroll'), { foe, edit }),
      use(),
      { ItemBreaks: [true], SpellAmount: [3] },
      using,
    )
    expect(hps(game)).toEqual([[2]])
    expect(game.roster.map(({ xp }) => xp)).toEqual([45, 45])
  })
})

test.each([1, 9])('REQ-71: 届くマスの数は、使う者のレベルによる（レベル %i）', (level) => {
  const { spellBase, spellLevelDivisor } = rules.range
  const reach = spellBase + Math.floor(level / spellLevelDivisor)
  const at = (distance: number) => aiming({ ...holding('halito-scroll'), level }, { distance })
  const near = perform(at(reach), use(), { ItemBreaks: [true], SpellAmount: [3] }, using)
  expect(typesOf(near.events)).toContain('FoesHurt')
  const far = perform(at(reach + 1), use(), { ItemBreaks: [true] }, using)
  expect(typesOf(far.events)).toContain('SpellMissed')
})

test('REQ-71, 213: 2番目の者が使えば、その者のレベルの射程で、その者の並び順の1体に当たる', () => {
  const edit = ({ save }: Parts) => {
    addMember(save, { ...HERO, ...holding('halito-scroll', ITEM + 1), level: 9 })
  }
  const distance = rules.range.spellBase + Math.floor(9 / rules.range.spellLevelDivisor)
  const game = aiming(holding('halito-scroll'), { distance, edit })
  const command: Command = { type: 'UseItemInField', character: 2, item: ITEM + 1, direction: 'Right' }
  const { game: after } = perform(game, command, { ItemBreaks: [true], SpellAmount: [3] }, using)
  expect(hps(after)).toEqual([[8, 5]])
  expect(heldBy(after)).toEqual([['halito-scroll', false]])
  expect(find(after, 2).inventory.map(({ item }) => item.definitionId)).toEqual(['broken-item'])
})

describe('REQ-72, 211, 213: 使えなければ拒否し、品も turn も変えない', () => {
  test.each([
    ['持っていない', { inventory: [] }, 'NoItem'],
    ['使う品でない', holding('long-sword'), 'NotUsable'],
    ['味方に使う品', holding('dios-potion'), 'ItemNotUsableHere'],
    ['戦闘だけの呪文', holding('badios-scroll'), 'ItemNotUsableHere'],
    ['特別な力', holding('muramasa-blade'), 'ItemNotUsableHere'],
    ['まだ効果が決まっていない呪文', holding('sopic-potion'), 'PowerNotReady'],
    ['装備していない', holding('rod-of-flame'), 'NotEquipped'],
  ] satisfies [string, Partial<Character>, Reason][])('%s', (_label, user, reason) => {
    expectRejected(aiming(user), use(), reason)
  })
  test('行動可能でない者と、パーティにいない者には頼めない', () => {
    const edit = ({ save }: Parts) => {
      addMember(save, HERO)
    }
    const game = aiming({ ...holding('halito-scroll'), status: 'Paralyzed' }, { edit })
    expectRejected(game, use(), 'NotOk')
    expectRejected(game, use('Right', 9), 'NotInParty')
  })
  test('移動画面の入力待ちでなければ拒否する', () => {
    for (const mode of MODES.filter((mode) => mode !== 'Exploration'))
      expectRejected(gameIn(mode), use(), 'WrongMode')
    expectRejected(withPhase(aiming(holding('halito-scroll')), { kind: 'MonsterPhase' }), use(), 'Busy')
  })
})
