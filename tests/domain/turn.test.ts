import { describe, expect, test } from 'vitest'
import type { Party } from '../../src/generated/save-data.ts'
import { newGame, type Phase } from '../../src/domain/game.ts'
import { advance, canAdvance, execute, type Command } from '../../src/domain/turn.ts'
import { recordSeen } from '../../src/domain/vision.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import {
  addMember,
  data,
  freeze,
  gameIn as sampleIn,
  MODES,
  noDice,
  noDungeon,
  rules,
  scriptedDice,
  tables,
  withPhase,
} from './games.ts'

// 効果の期限（REQ-94）と、モンスターの行動（Issue #9）に左右されないよう、どちらもない状態で調べる
const gameIn: typeof sampleIn = (mode, edit) =>
  sampleIn(mode, (game) => {
    if (mode !== 'Combat') game.dungeon?.floors.forEach((floor) => (floor.monsters = []))
    game.party.activeEffects = []
    edit?.(game)
  })
const context = { dice: noDice, rules, tables, createDungeon: noDungeon }
const WAIT: Command = { type: 'Wait' }
const LEAVE: Command = { type: 'LeaveCamp' }

test('REQ-165, REQ-02: 新しいゲームは、名簿が空でシナリオのない Town から、turn 0 で始まる', () => {
  const game = newGame([1, 2, 3, 4], tables)
  expect(game).toMatchObject({
    mode: 'Town',
    phase: { kind: 'Input' },
    combat: null,
    turn: 0,
    roster: [],
    party: { members: [], position: null, activeEffects: [] },
    scenario: null,
    dungeon: null,
    rngState: [1, 2, 3, 4],
  })
  expect(findViolations(game, data)).toEqual([])
})

describe('REQ-05: ターンを使う行動', () => {
  test('turn が 1 進み、位置は変わらず、モンスターの行動を待つ', () => {
    const before = freeze(gameIn('Exploration'))
    const result = execute(before, WAIT, context)
    expect(result).toEqual({
      type: 'Accepted',
      events: [],
      game: { ...before, turn: before.turn + 1, phase: { kind: 'MonsterPhase' } },
    })
  })

  test('モンスターの行動が終わると入力待ちに戻る。turn はそれ以上進まない', () => {
    const before = freeze(withPhase(gameIn('Exploration'), { kind: 'MonsterPhase' }))
    expect(canAdvance(before, rules)).toBe(true)
    const { game } = advance(before, context)
    // 見えている所は、見た所として記録する（REQ-185）
    expect(game).toEqual(recordSeen({ ...before, phase: { kind: 'Input' } }, tables))
    expect(game.dungeon).not.toEqual(before.dungeon)
    expect(canAdvance(game, rules)).toBe(false)
  })

  test('休憩以外の行動で、続けて休憩した回数（REQ-47）が 0 に戻る', () => {
    const result = execute(
      gameIn('Exploration', (g) => (g.consecutiveRests = 3)),
      WAIT,
      context,
    )
    expect(result).toMatchObject({ type: 'Accepted', game: { consecutiveRests: 0 } })
  })

  test('REQ-172: 眠っているパーティの者を、規則の確率で1人ずつ目覚めさせる', () => {
    const asked: unknown[] = []
    const dice = scriptedDice((question, probability) => {
      asked.push([question, probability])
      return question.kind === 'Wake' && question.character === 1
    })
    const before = freeze(
      withPhase(
        gameIn('Exploration', (g) => {
          addMember(g, { status: 'Asleep' })
          const first = g.roster[0]
          if (first) first.status = 'Asleep'
        }),
        { kind: 'MonsterPhase' },
      ),
    )
    const { game, events } = advance(before, { ...context, dice })
    const probability = rules.wakePercent.individual / 100
    expect(asked).toEqual([
      [{ kind: 'Wake', character: 1 }, probability],
      [{ kind: 'Wake', character: 2 }, probability],
    ])
    expect(game.roster.map((c) => c.status)).toEqual(['Ok', 'Asleep'])
    expect(events).toEqual([{ type: 'WokeUp', character: 1 }])
  })

  test('REQ-172: 眠り以外の状態は変わらない', () => {
    const before = withPhase(
      gameIn('Exploration', (g) => {
        addMember(g, { status: 'Paralyzed' })
      }),
      { kind: 'MonsterPhase' },
    )
    // noDice なので、抽選が起きただけで失敗する
    expect(advance(before, context).game.roster).toEqual(before.roster)
  })
})

describe('REQ-94: 効果の期限', () => {
  const effect = (spell: string, duration: 'ShortTurns' | 'LongTurns', remainingTurns: number) => ({
    ...{ spell, duration, remainingTurns },
  })
  const lomilwa = { spell: 'lomilwa', duration: 'WholeExpedition' as const, remainingTurns: null }
  const wearing = (...effects: Party['activeEffects']) =>
    freeze(gameIn('Exploration', (g) => (g.party.activeEffects = effects)))

  test('ターンを使うたびに 1 減る。冒険の間の効果は変わらない', () => {
    const before = wearing(effect('sopic', 'ShortTurns', 2), effect('milwa', 'LongTurns', 9), lomilwa)
    const result = execute(before, WAIT, context)
    if (result.type !== 'Accepted') throw new Error(result.reason)
    expect(result.game.party.activeEffects).toEqual([
      effect('sopic', 'ShortTurns', 1),
      effect('milwa', 'LongTurns', 8),
      lomilwa,
    ])
    expect(result.events).toEqual([])
  })
  test('残りがなくなったら消えて、知らせる', () => {
    const before = wearing(effect('sopic', 'ShortTurns', 1), effect('milwa', 'LongTurns', 1), lomilwa)
    expect(execute(before, WAIT, context)).toMatchObject({
      game: { party: { activeEffects: [lomilwa] } },
      events: [
        { type: 'EffectEnded', spell: 'sopic' },
        { type: 'EffectEnded', spell: 'milwa' },
      ],
    })
  })
  test('休憩でも減る', () => {
    const before = wearing(effect('sopic', 'ShortTurns', 5))
    const dice = scriptedDice(() => false)
    expect(execute(before, { type: 'Rest' }, { ...context, dice })).toMatchObject({
      game: { party: { activeEffects: [{ remainingTurns: 4 }] } },
    })
  })
  test('キャンプに出入りしても減らず、拒否された操作でも減らない', () => {
    const before = wearing(effect('sopic', 'ShortTurns', 1))
    const camp = execute(before, { type: 'EnterCamp' }, context)
    if (camp.type !== 'Accepted') throw new Error(camp.reason)
    const left = execute(camp.game, LEAVE, context)
    expect(left).toMatchObject({ game: { party: before.party }, events: [] })
    expect(execute(before, LEAVE, context).type).toBe('Rejected')
  })
})

test('REQ-169: キャンプを出ると、位置も turn も変えずに Exploration に戻る', () => {
  const before = freeze(gameIn('Camp'))
  expect(execute(before, LEAVE, context)).toEqual({
    type: 'Accepted',
    events: [],
    // 見えている所は、見た所として記録する（REQ-185）
    game: recordSeen({ ...before, mode: 'Exploration' }, tables),
  })
})

describe('REQ-06: 使えない操作は、理由を返すだけ', () => {
  const allowed: [Command, string][] = [
    [WAIT, 'Exploration'],
    [LEAVE, 'Camp'],
  ]
  const cases = allowed.flatMap(([command, mode]) =>
    MODES.filter((m) => m !== mode).map((m) => [command.type, m, command] as const),
  )
  test.each(cases)('%s は %s で使えない', (_name, mode, command) => {
    expect(execute(freeze(gameIn(mode)), command, context)).toEqual({ type: 'Rejected', reason: 'WrongMode' })
  })

  test('REQ-168: 行動可能な者がいなければ、turn だけ進めることもできない', () => {
    const game = gameIn('Exploration', (g) => {
      const first = g.roster[0]
      if (first) first.status = 'Asleep'
    })
    expect(execute(game, WAIT, context)).toEqual({ type: 'Rejected', reason: 'NoAbleMember' })
  })
})

describe('REQ-07: 処理の途中の状態には、次の操作が効かない', () => {
  const phases: Phase[] = [
    { kind: 'MonsterPhase' },
    { kind: 'JoinPhase' },
    { kind: 'WarpChoice', warp: 'w1', monstersNext: true },
    { kind: 'FriendlyChoice', monsterParty: 101, pickUp: true },
    { kind: 'BonusAllocation', name: '勇者', race: 'Human', alignment: 'Good', bonus: 9 },
  ]
  test.each(phases)('$kind', (phase) => {
    const game = freeze(withPhase(gameIn('Exploration'), phase))
    expect(execute(game, WAIT, context)).toEqual({ type: 'Rejected', reason: 'Busy' })
  })

  test('選択待ちと入力待ちは、自動では進まない', () => {
    // ワープ先は、枠に空きがあれば選ばせずに登録する（REQ-139, 161）
    const full = gameIn('Exploration', ({ dungeon }) => {
      if (!dungeon) throw new Error('見本に形状がない')
      dungeon.markers = Array.from({ length: rules.limits.warpSlots }, (_, i) => ({
        ...{ depth: 1 + Math.floor(i / 6), x: 1 + (i % 6), y: 1 },
      }))
    })
    const waiting = phases.filter((phase) => !canAdvance(withPhase(full, phase), rules))
    expect(waiting.map((phase) => phase.kind)).toEqual(['WarpChoice', 'FriendlyChoice', 'BonusAllocation'])
    // 進めようとするのはプログラムの誤り
    expect(() => advance(gameIn('Exploration'), context)).toThrow()
  })
})
