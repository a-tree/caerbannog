import { describe, expect, test } from 'vitest'
import { strengthAt } from '../../src/domain/strength.ts'
import { commissionOf } from './commissions.ts'
import { askedFor, FIGHT, fighting, group, perform, round, withFoe } from './fights.ts'
import { rules } from './games.ts'

// REQ-293: 階ごとの強さ。敵の出現階、宝箱の段階、床の品、逃走の難しさが、全てこの値で決まる

const within = (shallowest: number, deepest: number, capsStrength = false) =>
  commissionOf('herbs', { strengthRange: { shallowest, deepest }, capsStrength })
const perFloor = (floorCount: number, commission: ReturnType<typeof within> | null, deeper = 0) =>
  Array.from({ length: floorCount }, (_, i) => strengthAt({ floorCount, commission }, i + 1, deeper))

describe('REQ-293: 強さの範囲を、階数に合わせて伸縮する', () => {
  test.each([
    [10, 1, 10, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    [5, 1, 10, [1, 3, 6, 8, 10]],
    [4, 7, 10, [7, 8, 9, 10]],
    [3, 4, 6, [4, 5, 6]],
    [2, 2, 3, [2, 3]],
    // 範囲が階数より狭ければ、同じ強さの階が続く
    [4, 5, 6, [5, 5, 6, 6]],
  ])('%i 階で %i〜%i なら、最上階が最も浅い値、最下階が最も深い値', (floors, from, to, expected) => {
    expect(perFloor(floors, within(from, to))).toEqual(expected)
  })
  test('1階だけなら、最も浅い値', () => {
    expect(perFloor(1, within(2, 5))).toEqual([2])
  })
  test('ギルドができる前に始めて、依頼の中身が決まっていなければ、範囲は全体', () => {
    expect(perFloor(5, null)).toEqual([1, 3, 6, 8, 10])
  })
})

describe('REQ-293: 深い編成と報酬を、範囲の上限で止める', () => {
  test('止める依頼なら、範囲の最も深い値まで', () => {
    expect(perFloor(3, within(4, 6, true), 2)).toEqual([6, 6, 6])
    expect(perFloor(1, within(1, 2, true), 3)).toEqual([2])
  })
  test('止めない依頼なら、範囲を超えるが、10 までで止まる', () => {
    expect(perFloor(3, within(4, 6), 2)).toEqual([6, 7, 8])
    expect(perFloor(2, within(8, 9), 3)).toEqual([10, 10])
    expect(perFloor(5, null, 2)).toEqual([3, 5, 8, 10, 10])
  })
})

describe('REQ-31, 87, 89, 293: 戦闘の報酬と逃走も、依頼の強さの範囲で決まる', () => {
  const PLAIN = withFoe({})
  /** 地下1階での戦闘。範囲の最も浅い値が、その階の強さになる */
  const facing = (shallowest: number, deepest: number, caps: boolean, mark: 'strong' | 'mimic' | null) => {
    const game = fighting([{}], { groups: [group(1, ['Asleep'])], using: PLAIN })
    const { scenario, dungeon } = game
    if (!scenario || !dungeon) throw new Error('シナリオがない')
    const commission = commissionOf(scenario.goal.definitionId, {
      ...{ strengthRange: { shallowest, deepest }, capsStrength: caps, floorCount: scenario.floorCount },
    })
    const letterMap = scenario.letterMap.map((row) => ({ ...row, strongWanderer: mark === 'strong' }))
    const floors = dungeon.floors.map((floor) => ({
      ...floor,
      monsters: floor.monsters.map((party) =>
        mark === 'mimic' ? { ...party, mimic: true as const, letter: 'c' } : party,
      ),
    }))
    return { ...game, scenario: { ...scenario, commission, letterMap }, dungeon: { ...dungeon, floors } }
  }
  /** 報酬の宝箱の段階ごとに、お金のダイスの数が違う。数が合わなければ、perform が失敗する */
  const wins = (game: ReturnType<typeof facing>, count: number, items: number) => {
    const reward = { ChestGold: Array<number>(count).fill(1), ChestGoldMultiplier: [1] }
    const kill = { MemberInitiative: [0], MemberHits: [true], MemberDamage: [2, 2] }
    const rest = { ChestTrapKind: [0], ChestHasItem: Array<boolean>(items).fill(false) }
    const { game: after } = perform(game, round(FIGHT), { ...kill, ...reward, ...rest }, PLAIN)
    return after.dungeon?.floors[0]?.chests[0]?.gold
  }
  const itemsIn = (tier: number) => PLAIN.treasures.chests[tier - 1]?.items.length ?? 0
  test('普通の組の報酬は、階の強さの段階になる', () => {
    expect(wins(facing(5, 9, false, null), 10, itemsIn(5))).toBe(100)
  })
  test.each(['strong', 'mimic'] as const)('%s の深い報酬は、小さな依頼なら上限で止まる', (mark) => {
    expect(wins(facing(1, 1, true, mark), 2, itemsIn(1))).toBe(20)
    expect(wins(facing(1, 1, false, mark), 6, itemsIn(3))).toBe(60)
  })
  test('逃げられる確率は、階の強さだけ下がる', () => {
    const chance = (shallowest: number) => {
      const answers = { FleeSucceeds: [true], FleeCell: [0] }
      const { asked } = perform(facing(shallowest, 9, false, null), { type: 'Flee' }, answers, PLAIN)
      return askedFor(asked, 'FleeSucceeds')[0] ?? 0
    }
    expect(chance(1) - chance(5)).toBeCloseTo((4 * rules.combat.fleePercentPerFloor) / 100)
  })
})
