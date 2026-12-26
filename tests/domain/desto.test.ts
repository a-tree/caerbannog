import { describe, expect, test } from 'vitest'
import type { Direction } from '../../src/domain/cells.ts'
import type { Command, GameEvent } from '../../src/domain/turn.ts'
import type { Character } from '../../src/generated/save-data.ts'
import { lock, scenarioWith } from './dungeons.ts'
import { gameIn, MODES, noDice, rules } from './games.ts'
import { accepted, expectRejected, find } from './operate.ts'
import { floorOf, monster, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// REQ-59, 60, 64, 71, 93, 101: 施錠ドアを DESTO で開ける。抽選はない（noDice）

const cast = (direction: Direction = 'Right', character = 1): Command => ({
  ...{ type: 'CastInField', character, spell: 'desto', direction },
})
const points = () => ({ Mage: [0, 2, 0, 0, 0, 0, 0], Priest: [0, 0, 0, 0, 0, 0, 0] })
const CASTER: Partial<Character> = {
  ...{ class: 'Mage', level: 1, status: 'Ok', silenced: false, poisoned: false },
  ...{ knownSpells: ['desto'], mp: points(), maxMp: points() },
}
/** 全てのドアに鍵がかかっている */
const locked = (rows: readonly string[], edit?: (parts: Parts) => void, scenario = scenarioWith({})) =>
  walkIn(
    rows,
    (parts) => {
      Object.assign(parts.first, CASTER)
      parts.floor.doors.forEach((door) => (door.locked = true))
      parts.save.consecutiveRests = 2
      edit?.(parts)
    },
    { scenario },
  ).game
const NEAR = ['--------', '|<>@+..|', '|...|..|', '--------']
const told: GameEvent = { type: 'SpellCast', character: 1, spell: 'desto' }
const OPENED: GameEvent[] = [told, { type: 'DoorUnlocked', character: 1 }]
const MISSED: GameEvent[] = [told, { type: 'SpellMissed' }]
const locks = (game: Parameters<typeof floorOf>[0]) => floorOf(game).doors.map((door) => door.locked)

describe('REQ-59, 93: DESTO で開ける', () => {
  test('必ず開く。LV2 の MP が1減り、turn が1進む。まだ動かない', () => {
    const game = locked(NEAR)
    const after = accepted(game, cast(), noDice, {}, OPENED)
    expect(floorOf(after).doors).toEqual(floorOf(game).doors.map((door) => ({ ...door, locked: false })))
    expect(find(after, 1).mp).toEqual({ ...points(), Mage: [0, 1, 0, 0, 0, 0, 0] })
    expect(after).toMatchObject({ turn: game.turn + 1, phase: { kind: 'MonsterPhase' }, consecutiveRests: 0 })
    expect(after.party.position).toEqual(game.party.position)
  })
  test('REQ-167: 通行条件の付いたドアも開く。条件は、通るまで達成にならない', () => {
    const game = locked(
      NEAR,
      ({ dungeon, scenario, at }) => {
        lock(dungeon, at('+'), 'c1')
        scenario.keyItems.forEach((k) => (k.state = 'Held'))
      },
      scenarioWith({ c1: ['k1'] }),
    )
    expect(accepted(game, cast(), noDice, {}, OPENED).scenario).toEqual(game.scenario)
  })
  test('REQ-130: 攻撃ではないので、MASOPIC の効果は消えない', () => {
    const game = locked(NEAR, ({ save }) => {
      save.party.activeEffects = [{ spell: 'masopic', duration: 'WholeExpedition', remainingTurns: null }]
    })
    expect(accepted(game, cast(), noDice, {}, OPENED).party.activeEffects).toEqual(game.party.activeEffects)
  })
})

describe('REQ-71: 離れたドア', () => {
  const reach = rules.range.spellBase
  const row = (gap: number) => {
    const floor = '.'.repeat(gap - 1)
    const wall = '-'.repeat(gap + 7)
    return [wall, `|<>@${floor}+..|`, `|...${floor}|..|`, wall]
  }
  test.each([
    [reach, true],
    [reach + 1, false],
  ])('レベル1で %i マス先のドアが開くかは %s。届かなくても MP は減る', (gap, opens) => {
    const after = accepted(locked(row(gap)), cast(), noDice, {}, opens ? OPENED : MISSED)
    expect(locks(after)).toEqual([!opens])
    expect(find(after, 1).mp.Mage[1]).toBe(1)
  })
  test('間にいるモンスターには遮られず、起こしもしない', () => {
    const game = locked(
      row(3),
      ({ floor, at }) => {
        floor.monsters = [monster(100, at('@').x + 1, 1)]
      },
      scenarioWithMonsters(),
    )
    const after = accepted(game, cast(), noDice, {}, OPENED)
    expect(locks(after)).toEqual([false])
    expect(floorOf(after).monsters).toEqual(floorOf(game).monsters)
  })
  test('最初のドアだけを開ける。鍵のかかっていないドアにも遮られる', () => {
    const rows = ['-----------', '|<>@+.+...|', '|...|.|...|', '-----------']
    expect(locks(accepted(locked(rows), cast(), noDice, {}, OPENED))).toEqual([false, true])
    const half = locked(rows, ({ floor }) => {
      floor.doors.forEach((door) => (door.locked = door.x === 6))
    })
    expect(locks(accepted(half, cast(), noDice, {}, MISSED))).toEqual([false, true])
  })
})

describe('REQ-60: 開かない', () => {
  test('見つけていない隠しドアは、壁と区別が付かない', () => {
    const game = locked(NEAR, ({ floor }) => {
      floor.doors.forEach((door) => (door.hidden = true))
    })
    expect(locks(accepted(game, cast(), noDice, {}, MISSED))).toEqual([true])
  })
  test('罠には効かない', () => {
    const game = locked(NEAR, ({ floor, at }) => {
      floor.traps = [{ x: at('@').x, y: 2, trapType: 'bear-trap', state: 'Discovered', dropsTo: null }]
    })
    expect(floorOf(accepted(game, cast('Down'), noDice, {}, MISSED)).traps).toEqual(floorOf(game).traps)
  })
  test.each([
    ['覚えていない', { knownSpells: [] }, 'SpellUnknown'],
    ['MP がない', { mp: { ...points(), Mage: [2, 0, 2, 2, 2, 2, 2] } }, 'NoPoints'],
    ['沈黙している', { silenced: true }, 'Silenced'],
  ] as const)('REQ-101: %s なら拒否し、MP は減らない', (_label, change, reason) => {
    const game = locked(NEAR, ({ first }) => {
      Object.assign(first, structuredClone(change))
    })
    expectRejected(game, cast(), reason)
  })
  test.each(MODES.filter((mode) => mode !== 'Exploration'))('REQ-06: %s では唱えられない', (mode) => {
    expectRejected(gameIn(mode), cast(), 'WrongMode')
  })
  test('REQ-101: キャンプの呪文としては唱えられない', () => {
    const game = gameIn('Camp', (save) => {
      Object.assign(save.roster[0] ?? {}, CASTER)
    })
    expectRejected(game, { type: 'CastInCamp', character: 1, spell: 'desto' }, 'NotUsableHere')
  })
})
