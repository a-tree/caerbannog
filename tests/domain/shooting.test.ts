import { describe, expect, test } from 'vitest'
import type { Direction } from '../../src/domain/cells.ts'
import type { Dice } from '../../src/domain/dice.ts'
import type { Game } from '../../src/domain/game.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { advance, execute, type Command } from '../../src/domain/turn.ts'
import type { Character, MonsterParty } from '../../src/generated/save-data.ts'
import { FOE, group, HERO, party, perform, typesOf, withFoe, type Answers } from './fights.ts'
import { addMember, freeze, gameIn, MODES, noDungeon, queuedDice, rules, withPhase } from './games.ts'
import { expectRejected, find } from './operate.ts'
import { floorOf, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// REQ-63, 65, 68〜70, 72, 73, 76, 128, 130, 259, 260: 移動画面での射撃と投擲

const shoot = (direction: Direction = 'Right', character = 1): Command => ({
  type: 'Shoot',
  character,
  direction,
})
const item = (id: number, definitionId: string, quantity = 1, equipped = false) => ({
  item: { id, definitionId, quantity, curseKnown: false },
  equipped,
})
const armed = (arrows = 3, bow = 'long-bow', ammo = 'arrow'): Partial<Character> => ({
  ...HERO,
  inventory: [item(1700, bow, 1, true), ...(arrows > 0 ? [item(1701, ammo, arrows)] : [])],
})
/** m1 は AC 10、レベル1。HP 1〜8 */
const using = withFoe({ xp: 90 })

const ROWS = ['---------------', '|<>...........|', '|@............|', '|.............|', '---------------']
/** `@` の右 distance マスに、眠っている m1 の組を置く */
function aiming(
  change: Partial<MonsterParty> = {},
  {
    rows = ROWS,
    distance = 4,
    edit,
  }: { rows?: string[]; distance?: number; edit?: (parts: Parts) => void } = {},
): Game {
  return walkIn(
    rows,
    (parts) => {
      const { first, floor, at } = parts
      Object.assign(first, armed())
      const { x, y } = at('@')
      floor.monsters = [
        { ...party(x + distance, y, FOE, [group(8, ['Asleep', 'Asleep'])]), mode: 'IdleAsleep', ...change },
      ]
      edit?.(parts)
    },
    { scenario: scenarioWithMonsters() },
  ).game
}
const HIT: Answers = { MemberHits: [true], MemberDamage: [2] }
const MISS: Answers = { MemberHits: [false] }
const quantityOf = (game: Game, id = 1) =>
  find(game, id)
    .inventory.filter(({ item }) => item.definitionId === 'arrow')
    .map(({ item }) => item.quantity)
const itemsOn = (game: Game) =>
  floorOf(game).items.map(({ x, y, item: { definitionId, quantity } }) => ({ x, y, definitionId, quantity }))

describe('REQ-63, 69: 命中', () => {
  test('先頭のグループの1体を傷つけ、弾を1つ消費する。戦闘には入らず、turn が 1 進む', () => {
    const game = aiming({ groups: [group(8, ['Ok', 'Ok']), group(8, ['Ok'], 'm2')], mode: 'IdleWandering' })
    const { game: after, events } = perform(game, shoot(), HIT, using)
    // 長弓は 1d6 + 1
    expect(events).toEqual([
      {
        ...{ type: 'ShotHit', character: 1, thrown: null, damage: 3, killed: false },
        foe: { monsterId: 'm1', identified: true },
      },
      { type: 'Noticed' },
    ])
    expect(floorOf(after).monsters[0]?.groups.map(({ members }) => members.map(({ hp }) => hp))).toEqual([
      [5, 8],
      [8],
    ])
    expect(quantityOf(after)).toEqual([2])
    expect(itemsOn(after)).toEqual([])
    expect(after).toMatchObject({
      ...{ mode: 'Exploration', combat: null, turn: game.turn + 1 },
      phase: { kind: 'MonsterPhase' },
    })
    expect(after.party.position).toEqual(game.party.position)
  })
  test('最後の1本なら、持ち物の枠が空く', () => {
    const game = aiming({}, { edit: ({ first }) => Object.assign(first, armed(1)) })
    expect(find(perform(game, shoot(), HIT, using).game, 1).inventory).toHaveLength(1)
  })
  test('攻撃の回数が多くても、撃つのは1本だけ', () => {
    const game = aiming(
      {},
      { edit: ({ first }) => Object.assign(first, armed(3, 'sylvan-bow'), { level: 30 }) },
    )
    const { asked } = perform(game, shoot(), MISS, using)
    expect(asked.filter(([kind]) => kind === 'MemberHits')).toHaveLength(1)
  })
  test('並び順の番号で、狙う1体が決まる', () => {
    const game = aiming(
      {},
      {
        edit: ({ save }) => {
          addMember(save, armed())
          save.roster.forEach((c) => {
            if (c.id === 2) c.inventory = [item(1710, 'long-bow', 1, true), item(1711, 'arrow', 3)]
          })
        },
      },
    )
    const { game: after } = perform(game, shoot('Right', 2), HIT, using)
    expect(floorOf(after).monsters[0]?.groups[0]?.members.map(({ hp }) => hp)).toEqual([8, 2])
    expect([quantityOf(after), quantityOf(after, 2)]).toEqual([[3], [2]])
  })
  test('石弓は、太矢を使う', () => {
    const edit = ({ first }: Parts) => Object.assign(first, armed(2, 'light-crossbow', 'bolt'))
    const { game: after } = perform(aiming({}, { edit }), shoot(), MISS, using)
    expect(itemsOn(after)).toEqual([expect.objectContaining({ definitionId: 'bolt', quantity: 1 })])
  })
})

describe('T-12, REQ-128: 命中率とダメージは、戦闘で先頭のグループを打つのと同じ', () => {
  const chanceFor = (id: Character['class']) => {
    const game = aiming({}, { edit: ({ first }) => Object.assign(first, { class: id }) })
    return perform(game, shoot(), MISS, using).asked.find(([kind]) => kind === 'MemberHits')?.[1] ?? 0
  }
  test('弓の命中率は SAMURAI > FIGHTER = NINJA >> その他', () => {
    expect(chanceFor('Samurai')).toBeGreaterThan(chanceFor('Fighter'))
    expect(chanceFor('Fighter')).toBe(chanceFor('Ninja'))
    expect(chanceFor('Fighter')).toBeGreaterThan(chanceFor('Lord'))
  })
  test('眠っている相手には、ダメージが2倍', () => {
    expect(perform(aiming(), shoot(), HIT, using).events[0]).toMatchObject({ damage: 6 })
  })
})

describe('飛ぶ道筋', () => {
  const { shooting } = rules.range
  const LONG = [
    '--------------------',
    '|<>................|',
    '|@.................|',
    '--------------------',
  ]
  test('REQ-63: 射程の端の相手まで届き、その先には届かない', () => {
    const hit = perform(aiming({}, { rows: LONG, distance: shooting }), shoot(), HIT, using)
    expect(typesOf(hit.events)).toContain('ShotHit')
    const { game, events } = perform(aiming({}, { rows: LONG, distance: shooting + 1 }), shoot(), {}, using)
    expect(events).toEqual([{ type: 'ShotMissed', character: 1, thrown: null, seen: false }])
    expect(itemsOn(game)).toEqual([{ x: 1 + shooting, y: 2, definitionId: 'arrow', quantity: 1 }])
  })
  test('最初に当たる組だけを狙う', () => {
    const edit = ({ floor }: Parts) => floor.monsters.push(party(3, 2, FOE + 1, [group(8)]))
    const { game } = perform(aiming({}, { edit }), shoot(), HIT, using)
    const [far, near] = floorOf(game).monsters
    expect([far?.mode, near?.groups[0]?.members[0]?.hp]).toEqual(['IdleAsleep', 5])
  })
  test.each<[string, string[]]>([
    ['壁', ['-------', '|<>...|', '|@.|..|', '-------']],
    ['ドア', ['-------', '|<>|..|', '|@.+..|', '-------']],
  ])('%s の手前に落ちる', (_name, rows) => {
    const { game } = perform(aiming({}, { rows }), shoot(), {}, using)
    expect(itemsOn(game)).toEqual([{ x: 2, y: 2, definitionId: 'arrow', quantity: 1 }])
  })
  test('ドアのマスにいる相手には当たる', () => {
    const rows = ['-------', '|<>|..|', '|@.+..|', '-------']
    const { events } = perform(aiming({}, { rows, distance: 2 }), shoot(), HIT, using)
    expect(typesOf(events)).toContain('ShotHit')
  })
  test('見つけていない隠しドアの手前に落ちる', () => {
    const rows = ['-------', '|<>|..|', '|@.+..|', '-------']
    const edit = ({ floor }: Parts) => {
      floor.doors.forEach((door) => (door.hidden = true))
    }
    const { game } = perform(aiming({}, { rows, edit }), shoot(), {}, using)
    expect(itemsOn(game)).toEqual([{ x: 2, y: 2, definitionId: 'arrow', quantity: 1 }])
  })
  test('斜めなら、壁の角の間を通る', () => {
    const rows = ['-------', '|<>...|', '|@|...|', '|.....|', '-------']
    const beside = ({ floor }: Parts) => {
      floor.monsters = [party(2, 1, FOE, [group(8)])]
    }
    // @ の右は壁。右上の相手へは歩いて入れないが、弾は届く
    const { events } = perform(aiming({}, { rows, edit: beside }), shoot('UpRight'), HIT, using)
    expect(typesOf(events)).toContain('ShotHit')
  })
  test('すぐ隣が壁なら、足元に落ちる。turn は進む', () => {
    const game = aiming()
    const { game: after } = perform(game, shoot('Left'), {}, using)
    expect(itemsOn(after)).toEqual([{ x: 1, y: 2, definitionId: 'arrow', quantity: 1 }])
    expect(after.turn).toBe(game.turn + 1)
  })
  test('斜めにも飛ぶ', () => {
    const edit = ({ floor }: Parts) => {
      floor.monsters = [party(2, 3, FOE, [group(8)])]
    }
    expect(typesOf(perform(aiming({}, { edit }), shoot('DownRight'), HIT, using).events)).toContain('ShotHit')
  })
})

describe('REQ-70: 外れ', () => {
  test('弾は相手のマスに落ち、相手は気づかない', () => {
    const game = aiming()
    const { game: after, events } = perform(game, shoot(), MISS, using)
    expect(events).toEqual([{ type: 'ShotMissed', character: 1, thrown: null, seen: true }])
    expect(itemsOn(after)).toEqual([{ x: 5, y: 2, definitionId: 'arrow', quantity: 1 }])
    expect(quantityOf(after)).toEqual([2])
    expect(floorOf(after).monsters).toEqual(floorOf(game).monsters)
  })
  test('同じマスの弾は、束の上限までまとまる', () => {
    const lying = (quantity: number) =>
      aiming(
        {},
        {
          edit: ({ floor }) => (floor.items = [{ x: 5, y: 2, item: item(1720, 'arrow', quantity).item }]),
        },
      )
    const quantities = (game: Game) => itemsOn(game).map(({ quantity }) => quantity)
    expect(quantities(perform(lying(19), shoot(), MISS, using).game)).toEqual([20])
    expect(quantities(perform(lying(20), shoot(), MISS, using).game)).toEqual([20, 1])
  })
})

describe('REQ-76, 130: 撃たれた相手', () => {
  test('眠っている組は、全員が目覚めて追ってくる。麻痺は解けない', () => {
    const groups = [group(8, ['Asleep', 'Paralyzed']), group(8, ['Asleep'], 'm2')]
    const { game, events } = perform(aiming({ groups }), shoot(), HIT, using)
    const [after] = floorOf(game).monsters
    expect(after).toMatchObject({ mode: 'Hostile', lastSeen: { x: 1, y: 2 }, lostSightTurns: 0 })
    expect(after?.groups.flatMap(({ members }) => members.map(({ status }) => status))).toEqual([
      ...['Ok', 'Paralyzed', 'Ok'],
    ])
    expect(typesOf(events)).toContain('Noticed')
  })
  test('友好的な相手は、友好的でなくなる', () => {
    const { game } = perform(aiming({ mode: 'IdleWandering', friendly: true }), shoot(), HIT, using)
    expect(floorOf(game).monsters[0]).toMatchObject({ mode: 'Hostile', friendly: false })
  })
  test('もう追ってきている相手なら、気づかれたと知らせない', () => {
    const { events } = perform(aiming({ mode: 'Hostile', groups: [group(8)] }), shoot(), HIT, using)
    expect(typesOf(events)).toEqual(['ShotHit'])
  })
  test.each([
    ['当たっても', HIT],
    ['外れても', MISS],
  ])('MASOPIC の効果は、%s消える。ほかの効果は残る', (_name, answers) => {
    const effect = { duration: 'WholeExpedition' as const, remainingTurns: null }
    const edit = ({ save }: Parts) =>
      (save.party.activeEffects = [
        { spell: 'masopic', ...effect },
        { spell: 'lomilwa', ...effect },
      ])
    const { game, events } = perform(aiming({}, { edit }), shoot(), answers, using)
    expect(game.party.activeEffects.map(({ spell }) => spell)).toEqual(['lomilwa'])
    expect(events.filter(({ type }) => type === 'EffectEnded')).toEqual([
      { type: 'EffectEnded', spell: 'masopic' },
    ])
  })
})

describe('REQ-81: 見えない相手のことは、教えない', () => {
  const dark = (answers: Answers) => {
    const edit = ({ floor }: Parts) => (floor.lighting = floor.lighting.map((row) => 'D'.repeat(row.length)))
    return perform(aiming({}, { edit }), shoot(), answers, using).events
  }
  test('当たっても名前を伏せ、外れたら、誰もいないのと同じに知らせる', () => {
    expect(dark(HIT)).toEqual([
      { type: 'ShotHit', character: 1, thrown: null, foe: null, damage: 6, killed: false },
    ])
    expect(dark(MISS)).toEqual([{ type: 'ShotMissed', character: 1, thrown: null, seen: false }])
  })
})

describe('REQ-81: 透明な相手', () => {
  const invisible = withFoe({ invisible: true })
  const hitFoe = (game: Game) => perform(game, shoot(), HIT, invisible).events[0]
  const named = { foe: { monsterId: 'm1', identified: true } }
  test('当たっても名前を伏せる。ほかのグループが見えていても同じ', () => {
    expect(hitFoe(aiming())).toMatchObject({ foe: null })
    expect(hitFoe(aiming({ groups: [group(8), group(8, ['Ok'], 'm2')] }))).toMatchObject({ foe: null })
  })
  test.each(['basopic', 'masopic'])('%s が有効なら、名前が分かる', (spell) => {
    const edit = ({ save }: Parts) =>
      (save.party.activeEffects = [{ spell, duration: 'WholeExpedition', remainingTurns: null }])
    expect(hitFoe(aiming({}, { edit }))).toMatchObject(named)
  })
})

describe('REQ-73, 89: 倒す', () => {
  test('1体を倒すと除き、経験値を分ける。残りは追ってくる', () => {
    const groups = [group(2, ['Ok']), group(8, ['Ok'], 'm2')]
    const { game, events } = perform(aiming({ groups }), shoot(), HIT, using)
    expect(typesOf(events)).toEqual(['ShotHit', 'XpGained', 'Noticed'])
    expect(floorOf(game).monsters[0]?.groups.map(({ monsterId }) => monsterId)).toEqual(['m2'])
    expect(find(game, 1).xp).toBe(90)
    expect(floorOf(game).chests).toEqual([])
  })
  /** 必ず当たり、ほかの抽選は最小。報酬の中身は tests/domain/combat.test.ts で確かめる */
  const least: Dice = {
    chance: ({ kind }) => kind === 'MemberHits',
    roll: (_question, min) => min,
    pick: (_question, candidates) => candidates[0] as (typeof candidates)[number],
  }
  const finish = (game: Game) => {
    const data = { rules, tables: using }
    const result = execute(freeze(game), shoot(), { ...data, dice: least, createDungeon: noDungeon })
    if (result.type === 'Rejected') throw new Error(`拒否された: ${result.reason}`)
    expect(findViolations(result.game, data)).toEqual([])
    return result
  }
  test('首をはねて倒したら、戦闘と同じように知らせる', () => {
    const edit = ({ first }: Parts) => Object.assign(first, { class: 'Ninja', alignment: 'Evil' })
    const groups = [group(8), group(8, ['Ok'], 'm2')]
    const answers = { ...HIT, MemberBeheads: [true] }
    const { game, events } = perform(aiming({ groups }, { edit }), shoot(), answers, using)
    expect(events[0]).toMatchObject({ damage: 3, killed: false })
    expect(typesOf(events)).toEqual(['ShotHit', 'FoeBeheaded', 'XpGained', 'Noticed'])
    expect(floorOf(game).monsters[0]?.groups.map(({ monsterId }) => monsterId)).toEqual(['m2'])
  })
  test('全滅させると、階から除き、いたマスに宝箱を残す', () => {
    const { game, events } = finish(aiming({ groups: [group(1)] }))
    expect(floorOf(game).monsters).toEqual([])
    expect(floorOf(game).chests).toMatchObject([{ x: 5, y: 2, opened: false }])
    expect(typesOf(events)).toEqual(['ShotHit', 'XpGained', 'ChestLeft'])
    expect(game.mode).toBe('Exploration')
  })
  test('REQ-89: 強い徘徊者なら、段階を2つ深くした宝箱を残す', () => {
    const goldOf = (strongWanderer: boolean) => {
      const game = structuredClone(aiming({ groups: [group(1)] }))
      game.scenario?.letterMap.forEach((row) => Object.assign(row, { strongWanderer }))
      return floorOf(finish(game).game).chests.map(({ gold }) => gold)
    }
    // 地下1階は 2d5 × 10、2段深いと 6d5 × 10
    expect(goldOf(false)).toEqual([20])
    expect(goldOf(true)).toEqual([60])
  })
  test('REQ-143: ボスのいる組なら、目的を果たす', () => {
    const edit = ({ save }: Parts) => {
      if (save.scenario) save.scenario.goal.boss = { monsterId: 'm1', defeated: false }
    }
    const boss = { boss: true, letter: 'R', groups: [group(1)] }
    const { game, events } = finish(aiming(boss, { edit }))
    expect(game.scenario).toMatchObject({ status: 'GoalMet', goal: { boss: { defeated: true } } })
    expect(typesOf(events)).toContain('GoalFulfilled')
  })
})

describe('REQ-63, 69, 70, 259, 260: 投擲', () => {
  const holdingOne = (id: string, change: Partial<Character> = {}, quantity = 1) => ({
    edit: ({ first }: Parts) =>
      Object.assign(first, HERO, { inventory: [item(1700, id, quantity, true)] }, change),
  })
  const throwing = (id: string, change: Partial<Character> = {}, quantity = 1) =>
    aiming({}, holdingOne(id, change, quantity))
  const inventoryOf = (game: Game) => find(game, 1).inventory

  test('短刀は、当たると消える。戦闘には入らず、turn が 1 進む', () => {
    const game = throwing('dagger')
    const { game: after, events } = perform(game, shoot(), HIT, using)
    expect(events[0]).toMatchObject({ type: 'ShotHit', thrown: 'dagger' })
    expect(inventoryOf(after)).toEqual([])
    expect(itemsOn(after)).toEqual([])
    expect(after).toMatchObject({ mode: 'Exploration', combat: null, turn: game.turn + 1 })
  })
  test('短刀は、外れると相手のマスに落ちる', () => {
    const { game, events } = perform(throwing('dagger'), shoot(), MISS, using)
    expect(events).toEqual([
      { type: 'ShotMissed', character: 1, thrown: 'dagger', seen: true },
      { type: 'WeaponSpent', character: 1, definitionId: 'dagger' },
    ])
    expect(inventoryOf(game)).toEqual([])
    expect(itemsOn(game)).toEqual([{ x: 5, y: 2, definitionId: 'dagger', quantity: 1 }])
  })
  test('ダーツは、束から1本だけ減り、残りは装備したまま', () => {
    const { game, events } = perform(throwing('dart', {}, 3), shoot(), MISS, using)
    expect(typesOf(events)).toEqual(['ShotMissed'])
    expect(inventoryOf(game)).toMatchObject([{ item: { definitionId: 'dart', quantity: 2 }, equipped: true }])
    expect(itemsOn(game)).toEqual([{ x: 5, y: 2, definitionId: 'dart', quantity: 1 }])
  })
  test('投げるのは装備しているダーツで、装備していない束は減らない', () => {
    const inventory = [item(1701, 'dart', 20), item(1700, 'dart', 1, true)]
    const { game } = perform(throwing('dart', { inventory }), shoot(), HIT, using)
    expect(inventoryOf(game)).toEqual([item(1701, 'dart', 20)])
    // 残った束は、装備し直すまで投げられない
    expectRejected(throwing('dart', { inventory: inventory.slice(0, 1) }), shoot(), 'NoLauncher')
  })
  test.each<[string, Partial<Character>]>([
    ['shuriken', { class: 'Ninja', alignment: 'Evil' }],
    ['dagger-plus-2', {}],
    ['dagger-of-speed', { class: 'Mage' }],
    ['thieves-dagger', { class: 'Thief' }],
  ])('%s は、当たっても外れても手元に戻る。打つのは1回だけ', (id, change) => {
    const game = throwing(id, change)
    for (const answers of [HIT, MISS]) {
      const result = perform(game, shoot(), answers, using)
      expect(inventoryOf(result.game)).toEqual(inventoryOf(game))
      expect(itemsOn(result.game)).toEqual([])
      expect(result.asked.filter(([kind]) => kind === 'MemberHits')).toHaveLength(1)
    }
  })
  test('射程は投擲のもので、弓より短い', () => {
    const { throwing: reach } = rules.range
    const at = (distance: number) => aiming({}, { distance, ...holdingOne('dagger') })
    expect(typesOf(perform(at(reach), shoot(), HIT, using).events)).toContain('ShotHit')
    const { game, events } = perform(at(reach + 1), shoot(), {}, using)
    expect(events).toEqual([
      { type: 'ShotMissed', character: 1, thrown: 'dagger', seen: false },
      { type: 'WeaponSpent', character: 1, definitionId: 'dagger' },
    ])
    expect(itemsOn(game)).toEqual([{ x: 1 + reach, y: 2, definitionId: 'dagger', quantity: 1 }])
  })
  test.each<[Character['class'], number]>([
    // 1d4 の 4 が、眠っている相手に2倍で 8。それに 120%、100%、80%、50% を掛け、四捨五入する
    ['Ninja', 10],
    ['Thief', 8],
    ['Fighter', 6],
    ['Mage', 4],
  ])('%s のダメージは %i', (job, damage) => {
    const change = { class: job, attributes: { ...HERO.attributes, strength: 10 } } as Partial<Character>
    const game = aiming({ groups: [group(30, ['Asleep'])] }, holdingOne('dagger', change))
    const answers = { ...HIT, MemberDamage: [4], ...(job === 'Ninja' && { MemberBeheads: [false] }) }
    expect(perform(game, shoot(), answers, using).events[0]).toMatchObject({ damage })
  })
  test('装備していない短刀、属性の合わない手裏剣、投げられない武器は投げられない', () => {
    expectRejected(throwing('dagger', { inventory: [item(1700, 'dagger')] }), shoot(), 'NoLauncher')
    expectRejected(throwing('shuriken', { class: 'Ninja', alignment: 'Good' }), shoot(), 'NoLauncher')
    expectRejected(throwing('long-sword'), shoot(), 'NoLauncher')
  })
  test('MASOPIC の効果は、投げると消える', () => {
    const base = holdingOne('dagger-plus-2')
    const edit = (parts: Parts) => {
      base.edit(parts)
      parts.save.party.activeEffects = [
        { spell: 'masopic', duration: 'WholeExpedition', remainingTurns: null },
      ]
    }
    const { game } = perform(aiming({}, { edit }), shoot(), MISS, using)
    expect(game.party.activeEffects).toEqual([])
  })
})

describe('REQ-72: 撃てない', () => {
  const holding = (change: Partial<Character>) =>
    aiming({}, { edit: ({ first }) => Object.assign(first, change) })
  test('弓か石弓を装備していない', () => {
    expectRejected(holding({ inventory: [item(1701, 'arrow', 3)] }), shoot(), 'NoLauncher')
    expectRejected(
      holding({ inventory: [item(1700, 'long-bow'), item(1701, 'arrow', 3)] }),
      shoot(),
      'NoLauncher',
    )
  })
  test('弾がないか、合わない', () => {
    expectRejected(holding(armed(0)), shoot(), 'NoAmmo')
    expectRejected(holding(armed(3, 'long-bow', 'bolt')), shoot(), 'NoAmmo')
  })
  test('行動可能でない者と、パーティにいない者には頼めない', () => {
    const game = aiming(
      {},
      {
        edit: ({ save, first }) => {
          addMember(save, { status: 'Paralyzed' })
          save.roster.push({ ...structuredClone(first), id: 3, name: '留守番', inventory: [] })
        },
      },
    )
    expectRejected(game, shoot('Right', 2), 'NotOk')
    expectRejected(game, shoot('Right', 3), 'NotInParty')
  })
  test('行動可能な者がいなければ拒否する', () => {
    expectRejected(holding({ status: 'Paralyzed' }), shoot(), 'NoAbleMember')
  })
  test('移動画面の入力待ちでなければ拒否する', () => {
    for (const mode of MODES.filter((m) => m !== 'Exploration'))
      expectRejected(gameIn(mode), shoot(), 'WrongMode')
    expectRejected(withPhase(aiming(), { kind: 'MonsterPhase' }), shoot(), 'Busy')
  })
})

test('REQ-77: 撃たれた相手は、続くモンスターの行動で近づいてくる', () => {
  const { game } = perform(aiming(), shoot(), HIT, using)
  const { dice } = queuedDice({})
  const after = advance(game, { dice, rules, tables: using, createDungeon: noDungeon }).game
  expect(floorOf(after).monsters[0]).toMatchObject({ x: 4, mode: 'Hostile' })
})
