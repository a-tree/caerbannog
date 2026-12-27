import { describe, expect, test } from 'vitest'
import type { Game } from '../../src/domain/game.ts'
import { advance, type Command, type GameEvent } from '../../src/domain/turn.ts'
import type { Character, MonsterParty } from '../../src/generated/save-data.ts'
import { addMember, noDungeon, queuedDice, rules, tables } from './games.ts'
import { accepted } from './operate.ts'
import { floorOf, monster, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

// 祈り（REQ-147）: PRIEST がいると、休憩した turn だけ、気づかれる距離が縮む

const REST: Command = { type: 'Rest' }
const WAIT: Command = { type: 'Wait' }
const SEARCH: Command = { type: 'Search' }
const FAR = rules.sight.distance
const NEAR = Math.floor((FAR * tables.priesthood.prayer.noticeDistancePercent) / 100)
/** `Wander` の答え。壁の方向を選んで、とどまらせる */
const STAY = 1

/** パーティは (3, 1) にいる。上は壁 */
const HALL = ['------------------', '|<>@.............|', '------------------']
const PRIEST: Partial<Character> = { class: 'Priest' }
const FIGHTER: Partial<Character> = { class: 'Fighter' }

function facing(
  gap: number,
  members: readonly Partial<Character>[],
  change: Partial<MonsterParty> = {},
  edit: (parts: Parts) => void = () => undefined,
): Game {
  const { game } = walkIn(
    HALL,
    (parts) => {
      const [leader, ...others] = members
      Object.assign(parts.first, leader)
      others.forEach((other) => {
        addMember(parts.save, other)
      })
      parts.floor.monsters = [
        {
          ...{ ...monster(1600, 3 + gap, 1), mode: 'IdleWandering' },
          groups: [
            { monsterId: 'm1', identified: false, members: [{ hp: 3, status: 'Ok', silenced: false }] },
          ],
          ...change,
        },
      ]
      edit(parts)
    },
    { scenario: scenarioWithMonsters() },
  )
  return game
}
/** 操作の後にモンスターが行動したとき、パーティに気づくか */
function isNoticed(
  game: Game,
  command: Command,
  answers: Parameters<typeof queuedDice>[0] = {},
  events: GameEvent[] = [],
): boolean {
  const { dice } = queuedDice({ Wander: [STAY], MonsterNotices: [true], ...answers })
  const using = { dice, rules, tables, createDungeon: noDungeon }
  const after = advance(accepted(game, command, dice, {}, events), using).game
  return floorOf(after).monsters[0]?.mode === 'Hostile'
}

describe('REQ-147: 祈り', () => {
  test('PRIEST がいれば、休憩した turn に気づかれる距離が半分になる', () => {
    expect(NEAR).toBe(5)
    expect(isNoticed(facing(NEAR, [PRIEST]), REST)).toBe(true)
    expect(isNoticed(facing(NEAR + 1, [PRIEST]), REST)).toBe(false)
  })
  test('PRIEST がいなければ、変わらない', () => {
    expect(isNoticed(facing(FAR, [FIGHTER]), REST)).toBe(true)
    expect(isNoticed(facing(FAR + 1, [FIGHTER]), REST)).toBe(false)
  })
  test.each(['Bishop', 'Lord'] as const)('%s には、できない', (id) => {
    expect(isNoticed(facing(FAR, [{ class: id }]), REST)).toBe(true)
  })
  test('休憩でなく、待つか探す turn には、効かない', () => {
    expect(isNoticed(facing(FAR, [PRIEST]), WAIT)).toBe(true)
    expect(isNoticed(facing(FAR, [PRIEST]), SEARCH, {}, [{ type: 'NothingFound' }])).toBe(true)
  })
  test('休憩の次の turn に、休憩しなければ、もう効かない', () => {
    const { dice } = queuedDice({ Wander: [STAY] })
    const using = { dice, rules, tables, createDungeon: noDungeon }
    const rested = advance(accepted(facing(FAR, [PRIEST]), REST, dice), using).game
    expect(isNoticed(rested, WAIT)).toBe(true)
  })
  test.each(['Asleep', 'Paralyzed', 'Petrified'] as const)('%s の PRIEST には、できない', (status) => {
    const game = facing(FAR, [FIGHTER, { ...PRIEST, status }])
    expect(isNoticed(game, REST, { Wake: [false] })).toBe(true)
  })
  test('休憩した turn に目覚めた PRIEST の祈りは、効く', () => {
    const game = facing(FAR, [FIGHTER, { ...PRIEST, status: 'Asleep' }])
    expect(isNoticed(game, REST, { Wake: [true] })).toBe(false)
  })
  test('PRIEST が2人いても、重ならない', () => {
    expect(isNoticed(facing(NEAR, [PRIEST, PRIEST]), REST)).toBe(true)
  })
  test('すでに追っている相手には、効かない', () => {
    const game = facing(FAR, [PRIEST], { mode: 'Hostile' })
    const { dice } = queuedDice({})
    const using = { dice, rules, tables, createDungeon: noDungeon }
    const [foe] = floorOf(advance(accepted(game, REST, dice), using).game).monsters
    expect(foe).toMatchObject({ mode: 'Hostile', x: 3 + FAR - 1, lostSightTurns: 0 })
  })
  test('HP の回復は、速くならない', () => {
    const { dice, asked } = queuedDice({ RestHeals: [true] })
    const tired = facing(FAR, [{ ...PRIEST, hp: 1, maxHp: 50, level: 1 }])
    const after = accepted(tired, REST, dice)
    const vitality = tired.roster[0]?.attributes.vitality ?? 0
    expect(asked).toEqual([['RestHeals', vitality / rules.rest.vitalityDivisor]])
    expect(after.roster[0]?.hp).toBe(1 + rules.rest.amountBase)
  })
})
