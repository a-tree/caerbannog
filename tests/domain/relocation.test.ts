import { describe, expect, test } from 'vitest'
import type { CombatAction } from '../../src/domain/combat.ts'
import type { Game } from '../../src/domain/game.ts'
import { cast } from '../../src/domain/spells.ts'
import { advance, type Command } from '../../src/domain/turn.ts'
import type { Character, Dungeon, Position } from '../../src/generated/save-data.ts'
import { lock, putKeyItem } from './dungeons.ts'
import { DEFEND, fighting, FIGHT, FOE, foesOf, group, perform, round, seen, withFoe } from './fights.ts'
import { addMember, noDice, noDungeon, queuedDice, rules } from './games.ts'
import { accepted, expectRejected, find } from './operate.ts'
import { floorOf, monster, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// 呪文でパーティを移す LOKTOFEIT と、戦闘中の MALOR（Issue #97）

const points = (left: number) => Array.from({ length: 7 }, () => left)
const CASTER: Partial<Character> = {
  ...{ class: 'Bishop', knownSpells: ['malor', 'loktofeit'] },
  ...{ mp: { Mage: points(2), Priest: points(2) }, maxMp: { Mage: points(2), Priest: points(2) } },
}
const spot = (x: number, y: number): Position => ({ depth: 1, x, y })
const told = (spell: string) => ({ type: 'SpellCast', character: 1, spell }) as const
const TO_EXIT = { type: 'Relocated', to: 'ReturnPoint' } as const
const AWAY = { type: 'Relocated', to: 'RandomCell' } as const
const RETURN: Command = { type: 'CastInCamp', character: 1, spell: 'loktofeit' }

/** 1人目が LOKTOFEIT を覚えている、キャンプ */
const camp = (
  rows: readonly string[],
  edit: (parts: Parts) => void = () => undefined,
  scenario = scenarioWithMonsters({ c1: ['k1'] }),
): Game =>
  walkIn(
    rows,
    (parts) => {
      Object.assign(parts.first, { hp: 9, maxHp: 9 }, CASTER)
      if (scenario.conditions.length > 0) putKeyItem(parts.dungeon, parts.at('<'), 'k1')
      edit(parts)
    },
    { scenario, mode: 'Camp' },
  ).game
const remade = (game: Game) => ({ createDungeon: () => structuredClone(game.dungeon) as Dungeon })
const PLAIN = scenarioWithMonsters()

describe('REQ-98: キャンプの LOKTOFEIT', () => {
  const ROOM = ['---------', '|<..@..>|', '|.......|', '---------']
  test('上り階段へ移り、キャンプを出る。MP が1減り、turn は進まず、モンスターも動かない', () => {
    const before = camp(ROOM, ({ floor }) => (floor.monsters = [monster(1600, 6, 2)]), PLAIN)
    const after = accepted(before, RETURN, noDice, {}, [told('loktofeit'), TO_EXIT])
    expect(after).toMatchObject({ mode: 'Exploration', phase: { kind: 'Input' }, turn: before.turn })
    expect(after.party.position).toEqual(spot(1, 1))
    expect(find(after, 1)).toEqual({
      ...find(before, 1),
      mp: { Mage: points(2), Priest: [2, 2, 2, 2, 2, 1, 2] },
    })
    expect(floorOf(after).monsters).toEqual(floorOf(before).monsters)
  })
  test('街へのワープ地点が近ければ、そのまま街に戻る。お金と持ち物は変わらない', () => {
    const before = camp(['---------', '|<...@W>|', '|.......|', '---------'], undefined, PLAIN)
    const after = accepted(before, RETURN, noDice, remade(before), [told('loktofeit'), TO_EXIT])
    expect(after).toMatchObject({ mode: 'Town', turn: before.turn })
    const { gold, inventory } = find(before, 1)
    expect(find(after, 1)).toMatchObject({ gold, inventory })
  })
  test('REQ-158: 街へのワープ地点にモンスターがいても、街に戻る', () => {
    const rows = ['---------', '|<...@W>|', '|.......|', '---------']
    const before = camp(rows, ({ floor }) => (floor.monsters = [monster(1600, 6, 1)]), PLAIN)
    expect(accepted(before, RETURN, noDice, remade(before), [told('loktofeit'), TO_EXIT]).mode).toBe('Town')
  })
  test('同じ近さなら、左を選ぶ', () => {
    const before = camp(['---------', '|<..@..W|', '|......>|', '---------'], undefined, PLAIN)
    const after = accepted(before, RETURN, noDice, {}, [told('loktofeit'), TO_EXIT])
    expect(after.party.position).toEqual(spot(1, 1))
  })
  test('左右も同じなら、上を選ぶ', () => {
    const before = camp(['-------', '|..<..|', '|..@..|', '|>.W..|', '-------'], undefined, PLAIN)
    const after = accepted(before, RETURN, noDice, {}, [told('loktofeit'), TO_EXIT])
    expect(after.party.position).toEqual(spot(3, 1))
  })
  test('REQ-173: 着いたマスの品は拾わない', () => {
    const item = { id: 1500, definitionId: 'dagger', quantity: 1, curseKnown: false }
    const before = camp(ROOM, ({ floor }) => (floor.items = [{ x: 1, y: 1, item }]), PLAIN)
    const after = accepted(before, RETURN, noDice, {}, [told('loktofeit'), TO_EXIT])
    expect(floorOf(after).items).toEqual(floorOf(before).items)
  })
  test('REQ-158: 上り階段にモンスターがいれば、最も近い空きマスに着く', () => {
    const before = camp(ROOM, ({ floor }) => (floor.monsters = [monster(1600, 1, 1)]), PLAIN)
    const after = accepted(before, RETURN, noDice, {}, [told('loktofeit'), TO_EXIT])
    expect(after.party.position).toEqual(spot(1, 2))
  })
  test('REQ-166: 着いたマスの罠が作動する。全滅したら街に戻り、先に死亡していた者は死亡したまま', () => {
    const before = camp(
      ROOM,
      ({ floor, first, save }) => {
        first.hp = 1
        addMember(save, { hp: 0, status: 'Dead' })
        floor.monsters = [monster(1600, 1, 1)]
        floor.traps = [{ x: 1, y: 2, trapType: 'arrow', state: 'Hidden', dropsTo: null }]
      },
      PLAIN,
    )
    const { dice } = queuedDice({ TrapTarget: [0], TrapHits: [true], TrapDamage: [1] })
    const after = accepted(before, RETURN, dice, remade(before), [
      ...[told('loktofeit'), TO_EXIT, { type: 'TrapSprung', trapType: 'arrow' } as const],
      { type: 'Hurt', damages: [{ character: 1, amount: 1 }] },
      ...[{ type: 'Died', character: 1 } as const, { type: 'PartyWiped' } as const],
    ])
    expect(after).toMatchObject({ mode: 'Town', turn: before.turn })
    expect([find(after, 1).status, find(after, 2).status]).toEqual(['Ok', 'Dead'])
  })
  test('REQ-139: 着いたマスでワープ先を登録するとき、答えた後もモンスターの番にならない', () => {
    const scenario = {
      ...PLAIN,
      warpDestinations: [{ id: 'w1', definitionId: 'moon-altar', registered: false }],
    }
    const before = camp(
      ROOM,
      ({ floor, dungeon }) => {
        floor.monsters = [monster(1600, 1, 1)]
        dungeon.warpPoints = [{ warpDestinationId: 'w1', position: spot(5, 2) }]
        floor.repeatableEvents.push({
          ...{
            x: 1,
            y: 2,
            definitionId: 'warp-registration',
            effect: 'WarpRegistration',
            warpDestinationId: 'w1',
          },
        })
      },
      scenario,
    )
    const after = accepted(before, RETURN, noDice, {}, [
      ...[told('loktofeit'), TO_EXIT],
      { type: 'RepeatableEventOccurred', definitionId: 'warp-registration' },
    ])
    expect(after.phase).toEqual({ kind: 'WarpChoice', warp: 'w1', monstersNext: false })
  })

  /** 右の部屋の上り階段のほうが近いが、ドアも階段も条件が要る */
  const locked = (isHeld: boolean) =>
    camp(['-------------', '|<>...@|.<..|', '|......+....|', '-------------'], ({ dungeon, scenario }) => {
      lock(dungeon, spot(7, 2), 'c1')
      lock(dungeon, spot(9, 1), 'c1')
      if (!isHeld) return
      dungeon.floors.forEach((floor) => (floor.keyItems = []))
      scenario.keyItems.forEach((item) => (item.state = 'Held'))
    })
  test('REQ-163: 生きて街に戻れない帰還手段は選ばない', () => {
    const after = accepted(locked(false), RETURN, noDice, {}, [told('loktofeit'), TO_EXIT])
    expect(after.party.position).toEqual(spot(1, 1))
  })
  test('REQ-163, 167: 条件を満たせるなら選び、着いた階段の条件は達成になる', () => {
    const after = accepted(locked(true), RETURN, noDice, {}, [
      ...[told('loktofeit'), TO_EXIT],
      { type: 'ConditionAchieved', condition: 'c1' },
    ])
    expect(after.party.position).toEqual(spot(9, 1))
  })
  test('REQ-101: 唱えられなければ拒否する。MALOR は、キャンプではまだ使えない', () => {
    const silenced = camp(ROOM, ({ first }) => (first.silenced = true), PLAIN)
    expectRejected(silenced, RETURN, 'Silenced')
    expectRejected(camp(ROOM, undefined, PLAIN), { ...RETURN, spell: 'malor' }, 'NotUsableHere')
  })
})

describe('戦闘から抜ける', () => {
  const MALOR: CombatAction = { type: 'Cast', spell: 'malor' }
  const LOKTOFEIT: CombatAction = { type: 'Cast', spell: 'loktofeit' }
  const using = withFoe({})
  const battle = (members: readonly Partial<Character>[], foes = [group(8)], state = {}) =>
    fighting(members, { groups: foes, using, state })
  /** 番号の順に、味方が行動する。敵は最後 */
  const inOrder = (...rolls: number[]) => ({
    ...{ MemberInitiative: rolls, MonsterInitiative: [9], MonsterTarget: [0] },
  })
  /** 続く MonsterTurn の前まで進める */
  const run = (game: Game, actions: CombatAction[], answers: Parameters<typeof perform>[2]) =>
    perform(game, round(...actions), answers, using)

  test('REQ-138, 160: MALOR は戦闘を終え、同じ階の別の空きマスへ移る。残りの者も敵も行動しない', () => {
    const before = battle([CASTER, {}])
    const { game, events, asked } = run(before, [MALOR, FIGHT], {
      ...inOrder(0, 8),
      TeleportCell: [0],
    })
    expect(events).toEqual([told('malor'), AWAY])
    expect(game).toMatchObject({
      ...{ mode: 'Exploration', combat: null, phase: { kind: 'MonsterPhase' }, turn: before.turn + 1 },
      party: { position: spot(1, 1) },
    })
    expect(find(game, 1).mp.Mage).toEqual([2, 2, 2, 2, 2, 2, 1])
    // 相手は残り、1ターン止まってから追ってくる（REQ-214）
    expect(floorOf(game).monsters).toEqual([
      expect.objectContaining({ id: FOE, mode: 'Hostile', dazed: true }),
    ])
    // 18 マスから、今いるマスと敵のマスを除く
    expect(asked).toContainEqual(['TeleportCell', 16])
  })
  test.each<[string, Command, Parameters<typeof perform>[2]]>([
    ['MALOR', round(MALOR), { ...inOrder(0), TeleportCell: [0] }],
    ['LOKTOFEIT', round(LOKTOFEIT), inOrder(0)],
    ['逃走', { type: 'Flee' }, { FleeSucceeds: [true], FleeCell: [0] }],
    [
      '逃走の失敗',
      { type: 'Flee' },
      {
        ...{ FleeSucceeds: [false], MonsterTarget: [0], MonsterInitiative: [2], MonsterHits: [false] },
        ...seen(),
      },
    ],
  ])('REQ-94: 続く効果は、%s でも1だけ減る', (_name, command, answers) => {
    const game = battle([CASTER])
    const effect = { spell: 'milwa', duration: 'LongTurns' as const, remainingTurns: 2 }
    const lit = { ...game, party: { ...game.party, activeEffects: [effect] } }
    const after = perform(lit, command, answers, using).game
    expect(after.party.activeEffects).toEqual([{ ...effect, remainingTurns: 1 }])
  })
  test('REQ-214: 敵の隣に着いても、続く MonsterTurn では襲われない。その次からは襲われる', () => {
    const next = (game: Game, answers: Parameters<typeof queuedDice>[0] = {}) =>
      advance(game, { dice: queuedDice(answers).dice, rules, tables: using, createDungeon: noDungeon }).game
    // 候補の4つ目は、敵のいる (4,2) の上
    const escaped = run(battle([CASTER]), [MALOR], { ...inOrder(0), TeleportCell: [3] }).game
    expect(escaped.party.position).toEqual(spot(4, 1))
    const spared = next(escaped)
    expect(spared).toMatchObject({ mode: 'Exploration', phase: { kind: 'Input' } })
    expect(floorOf(spared).monsters).toMatchObject([{ id: FOE, x: 4, y: 2, dazed: false }])
    const attacked = next({ ...spared, phase: { kind: 'MonsterPhase' } }, seen(1))
    expect(attacked).toMatchObject({ mode: 'Combat', combat: { participants: [FOE] } })
  })
  test('REQ-98: LOKTOFEIT は、上り階段へ移る', () => {
    const { game, events } = run(battle([CASTER]), [LOKTOFEIT], inOrder(0))
    expect(events).toEqual([told('loktofeit'), TO_EXIT])
    expect(game).toMatchObject({ mode: 'Exploration', combat: null, party: { position: spot(1, 1) } })
  })
  test('REQ-170: 倒した分の経験値を得る。報酬は残らない。倒したグループは消え、残った敵は HP を引き継ぐ', () => {
    const before = battle([CASTER, {}], [group(1), group(8, ['Ok'], 'm2')])
    const { game, events } = run(before, [LOKTOFEIT, FIGHT], {
      ...{ MemberInitiative: [8, 0], MonsterInitiative: [9, 9], MonsterTarget: [0, 0] },
      ...{ MemberHits: [true], MemberDamage: [2, 2] },
    })
    const share = Math.floor((using.monsters.monsters.find(({ id }) => id === 'm1')?.xp ?? 0) / 2)
    expect(events.slice(1)).toEqual([told('loktofeit'), TO_EXIT, { type: 'XpGained', amount: share }])
    expect(floorOf(game).chests).toEqual([])
    expect(foesOf(game)).toEqual([group(8, ['Ok'], 'm2')])
  })
  test('REQ-171: 同じグループの倒した者も消える。残りが全員眠っていれば、IdleAsleep に戻る', () => {
    // 並び順の2人目は、2体目を狙う
    const before = battle([CASTER, {}], [group(1, ['Asleep', 'Ok'])])
    const { game } = run(before, [LOKTOFEIT, FIGHT], {
      ...{ MemberInitiative: [8, 0], MonsterInitiative: [9], MonsterTarget: [0] },
      ...{ MemberHits: [true], MemberDamage: [2, 2] },
    })
    expect(floorOf(game).monsters).toMatchObject([{ id: FOE, mode: 'IdleAsleep' }])
    expect(foesOf(game)).toEqual([group(1, ['Asleep'])])
  })
  test('REQ-159: 友好的だった相手は、友好的な徘徊に戻る', () => {
    const before = battle([CASTER], [group(8)], { wasFriendly: [FOE] })
    const { game } = run(before, [LOKTOFEIT], inOrder(0))
    expect(floorOf(game).monsters).toMatchObject([{ id: FOE, mode: 'IdleWandering', friendly: true }])
  })
  test('REQ-98: 街へのワープ地点に着けば、turn が1進んで街に戻る', () => {
    const before = battle([CASTER])
    const dungeon = structuredClone(before.dungeon) as Dungeon
    dungeon.floors[0]?.repeatableEvents.push({
      ...{ x: 3, y: 3, definitionId: 'town-warp', effect: 'TownWarp', warpDestinationId: null },
    })
    const { game, events } = run({ ...before, dungeon }, [LOKTOFEIT], inOrder(0))
    expect(events).toEqual([told('loktofeit'), TO_EXIT])
    expect(game).toMatchObject({ mode: 'Town', combat: null, turn: before.turn + 1 })
  })
  test('もう敵が全て倒れていれば、唱えずに勝つ。MP は減らない', () => {
    const before = battle([CASTER, {}], [group(1)])
    const { game, events } = run(before, [MALOR, FIGHT], {
      ...{ MemberInitiative: [8, 0], MonsterInitiative: [9], MonsterTarget: [0] },
      ...{ MemberHits: [true], MemberDamage: [2, 2] },
      ...rewardless,
    })
    expect(events).toContainEqual({ type: 'CombatWon' })
    expect(find(game, 1).mp.Mage).toEqual(points(2))
  })
  test('飛べるマスがなければ、MP だけが減り、戦闘が続く', () => {
    const before = battle([CASTER])
    const crowded = everywhere(before)
    const { game, events } = run(crowded, [MALOR], { ...inOrder(0), MonsterHits: [false], ...seen(1) })
    expect(events.slice(0, 2)).toEqual([told('malor'), { type: 'SpellFailed' }])
    expect(game.mode).toBe('Combat')
    expect(find(game, 1).mp.Mage[6]).toBe(1)
  })
  test('REQ-110, 166: 着いたマスの罠で全滅しても、ラウンドの初めに死亡していた者は死亡したまま', () => {
    const before = battle([{ ...CASTER, hp: 1 }, {}])
    const game: Game = {
      ...withTrap(before),
      roster: before.roster.map((c) => (c.id === 2 ? { ...c, hp: 0, status: 'Dead' } : c)),
    }
    const { game: after, events } = run(game, [MALOR], {
      ...inOrder(0),
      ...{ TeleportCell: [0], TrapTarget: [0], TrapHits: [true], TrapDamage: [1] },
    })
    expect(events.map(({ type }) => type)).toContain('PartyWiped')
    expect(after).toMatchObject({ mode: 'Town', turn: before.turn + 1 })
    expect([find(after, 1).status, find(after, 2).status]).toEqual(['Ok', 'Dead'])
  })
  test('REQ-110: 同じラウンドで、抜ける前に死亡した者は、着いたマスの罠で全滅すれば HP 1 で戻る', () => {
    const before = battle([{ ...CASTER, hp: 1 }, { hp: 1 }])
    const { game: after } = run(withTrap(before), [MALOR, DEFEND], {
      ...{ MemberInitiative: [8], MonsterInitiative: [2], MonsterTarget: [1] },
      ...{ MonsterHits: [true], MonsterDamage: [4] },
      ...{ TeleportCell: [0], TrapTarget: [0], TrapHits: [true], TrapDamage: [1] },
    })
    expect(after.mode).toBe('Town')
    expect([1, 2].map((id) => find(after, id))).toMatchObject([
      { status: 'Ok', hp: 1 },
      { status: 'Ok', hp: 1 },
    ])
  })
  test('順番の前に黙らされたら、MP だけが減り、抜けられない', () => {
    const before = battle([CASTER])
    const member = find(before, 1)
    const silenced: Game = { ...before, roster: [{ ...member, silenced: true }] }
    const order = { type: 'Cast', spell: 'malor' } as const
    const context = { dice: noDice, rules, tables: using }
    const result = cast(silenced, 1, 0, order, { ...context, createDungeon: noDungeon })
    expect(result).toMatchObject({ type: 'Accepted', events: [told('malor'), { type: 'SpellInaudible' }] })
    expect(result.type === 'Accepted' && find(result.game, 1).mp.Mage[6]).toBe(1)
  })
  test('REQ-101: 沈黙していれば、唱える指示を選べない', () => {
    const before = battle([CASTER, {}])
    expectRejected(
      { ...before, roster: before.roster.map((c) => ({ ...c, silenced: true })) },
      round(MALOR, DEFEND),
      'Silenced',
    )
  })
  test('REQ-102, 212: 転移の兜でも抜けられ、兜になる。装備したまま残る。奇襲したラウンドにも使える', () => {
    const helmet = { id: 1700, definitionId: 'diadem-of-malor', quantity: 1, curseKnown: false }
    const before = battle([{ inventory: [{ item: helmet, equipped: true }] }], [group(8)], {
      surprised: true,
    })
    const { game, events } = perform(
      before,
      round({ type: 'Use', item: 1700 }),
      { MemberInitiative: [0], ItemBreaks: [true], TeleportCell: [0] },
      using,
    )
    expect(events.map(({ type }) => type)).toEqual(['ItemUsed', 'ItemBroke', 'Relocated'])
    expect(game.mode).toBe('Exploration')
    expect(find(game, 1).inventory).toEqual([{ item: { ...helmet, definitionId: 'helm' }, equipped: true }])
  })

  /** お金だけの宝箱 */
  const rewardless = {
    ...{ ChestTrapKind: [0], ChestGold: [2, 3], ChestGoldMultiplier: [1], ChestHasItem: [false] },
  }
  /** (1,1)〜(3,1) をモンスターでふさぎ、先頭の候補になる (4,1) に罠を置く */
  function withTrap(game: Game): Game {
    const dungeon = structuredClone(game.dungeon) as Dungeon
    dungeon.floors[0]?.traps.push({ x: 4, y: 1, trapType: 'arrow', state: 'Hidden', dropsTo: null })
    dungeon.floors[0]?.monsters.push(...[1, 2, 3].map((x) => monster(1700 + x, x, 1)))
    return { ...game, dungeon }
  }
  /** 空いているマスの全てに、眠っているモンスターを置く */
  function everywhere(game: Game): Game {
    const dungeon = structuredClone(game.dungeon) as Dungeon
    const [floor] = dungeon.floors
    const { position } = game.party
    if (!floor || !position) throw new Error('見本がおかしい')
    const cells = floor.terrain.flatMap((row, y) =>
      Array.from(row).flatMap((cell, x) => (cell === '.' ? [{ x, y }] : [])),
    )
    const isTaken = ({ x, y }: { x: number; y: number }) =>
      (x === position.x && y === position.y) || floor.monsters.some((m) => m.x === x && m.y === y)
    floor.monsters.push(
      ...cells.filter((cell) => !isTaken(cell)).map(({ x, y }, i) => monster(1800 + i, x, y)),
    )
    return { ...game, dungeon }
  }
})
