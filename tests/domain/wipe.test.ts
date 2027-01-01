import { describe, expect, test } from 'vitest'
import type { Command } from '../../src/domain/turn.ts'
import type { Dungeon, Character } from '../../src/generated/save-data.ts'
import { giveCommission } from './commissions.ts'
import { addMember, noDice, queuedDice, rules } from './games.ts'
import { accepted, find } from './operate.ts'
import { walkIn, type Parts } from './walks.ts'

// 毒（REQ-174）と、戦闘以外での全滅（REQ-108, 110）。処理の順は docs/models/quint/spec.qnt の settle と同じ

const WAIT: Command = { type: 'Wait' }
const REST: Command = { type: 'Rest' }
const RIGHT: Command = { type: 'Move', direction: 'Right', pickUp: true }
const HALL = ['------', '|<@.>|', '------']
const damage = rules.combat.poisonDamage

/** 1人目を書き換え、2人目を加えたゲーム。remade は、街に戻ったときに作り直される形状 */
function party(first: Partial<Character>, second?: Partial<Character>, edit?: (parts: Parts) => void) {
  const { game } = walkIn(HALL, (parts) => {
    Object.assign(parts.first, first)
    if (second) addMember(parts.save, second)
    edit?.(parts)
  })
  const remade = structuredClone(game.dungeon) as Dungeon
  return { game, using: { createDungeon: () => remade } }
}
const wiped = { type: 'PartyWiped' } as const
const died = (character: number) => ({ type: 'Died', character }) as const

describe('REQ-174: 毒', () => {
  test('turn が進むたびに、毒を受けている者だけの HP が減る', () => {
    const { game } = party({ hp: 5, maxHp: 9, poisoned: true }, { hp: 5, maxHp: 9 })
    const after = accepted(game, WAIT)
    expect(find(after, 1)).toEqual({ ...find(game, 1), hp: 5 - damage })
    expect(find(after, 2)).toEqual(find(game, 2))
    expect(after).toMatchObject({ turn: game.turn + 1, phase: { kind: 'MonsterPhase' } })
  })
  test('HP がなくなると死亡し、ほかに戦える者がいれば冒険は続く', () => {
    const { game } = party({ hp: damage, poisoned: true }, { hp: 5, maxHp: 9 })
    const after = accepted(game, WAIT, noDice, {}, [died(1)])
    expect(find(after, 1)).toMatchObject({ hp: 0, status: 'Dead' })
    expect(after.mode).toBe('Exploration')
  })
  test.each(['Dead', 'Ashes', 'Lost'] as const)('%s の者は、毒が残っていても変わらない', (status) => {
    const { game } = party({ hp: 5, maxHp: 9 }, { hp: 0, status, poisoned: true })
    expect(find(accepted(game, WAIT), 2)).toEqual(find(game, 2))
  })
  test('名簿にいても、パーティの外の者の HP は変わらない', () => {
    const { game } = party({ hp: 5, maxHp: 9, poisoned: true }, { hp: 5, maxHp: 9 }, ({ save }) => {
      save.party.members = [1]
    })
    expect(find(accepted(game, WAIT), 2)).toEqual(find(game, 2))
  })
  test('休憩では、回復した後に毒のダメージを受ける', () => {
    const { game } = party({ hp: damage, maxHp: 9, poisoned: true }, { hp: 9, maxHp: 9 })
    const { dice } = queuedDice({ RestHeals: [true] })
    const healed = rules.rest.amountBase + Math.floor(find(game, 1).level / rules.rest.levelDivisor)
    expect(find(accepted(game, REST, dice), 1)).toMatchObject({ hp: healed, status: 'Ok' })
  })
})

describe('REQ-108, 110: 戦闘以外での全滅', () => {
  test('全員が HP 1 の Ok で街に戻り、お金は端数を切り捨てて半分になる。毒も治る', () => {
    const { game, using } = party(
      { hp: damage, poisoned: true, gold: 101 },
      { hp: 4, maxHp: 9, status: 'Paralyzed', gold: 7 },
    )
    const after = accepted(game, WAIT, noDice, using, [died(1), wiped])
    expect(after).toMatchObject({ mode: 'Town', phase: { kind: 'Input' }, turn: game.turn + 1 })
    expect(after.party.position).toBeNull()
    expect(find(after, 1)).toMatchObject({ hp: 1, status: 'Ok', poisoned: false, gold: 50 })
    expect(find(after, 2)).toMatchObject({ hp: 1, status: 'Ok', gold: 3 })
  })
  test('INV-20: 経験値と持ち物は変わらない。目的を果たしていなければ、シナリオの状態も変わらない', () => {
    const { game, using } = party({ hp: damage, poisoned: true, xp: 1234 })
    const after = accepted(game, WAIT, noDice, using, [died(1), wiped])
    expect(find(after, 1).xp).toBe(1234)
    expect(find(after, 1).inventory).toEqual(find(game, 1).inventory)
    expect(after.scenario).toEqual(game.scenario)
  })
  test.each(['Dead', 'Ashes', 'Lost'] as const)(
    'ターンの開始時に %s だった者は、状態を変えない。お金は半分になり、毒は治る',
    (status) => {
      const { game, using } = party(
        { hp: damage, poisoned: true },
        { hp: 0, status, poisoned: true, gold: 9 },
      )
      const after = accepted(game, WAIT, noDice, using, [died(1), wiped])
      expect(find(after, 2)).toMatchObject({ hp: 0, status, poisoned: false, gold: 4 })
    },
  )
  test('パーティの外の者は変わらない', () => {
    const { game, using } = party({ hp: damage, poisoned: true }, { hp: 3, gold: 9 }, ({ save }) => {
      save.party.members = [1]
    })
    const after = accepted(game, WAIT, noDice, using, [died(1), wiped])
    expect(find(after, 2)).toEqual(find(game, 2))
  })
  test('眠っている者が残っていれば、全滅ではない', () => {
    const { game } = party({ hp: damage, poisoned: true }, { hp: 5, maxHp: 9, status: 'Asleep' })
    expect(accepted(game, WAIT, noDice, {}, [died(1)]).mode).toBe('Exploration')
  })
  test('休憩の間に毒で全滅しても、同じ処理をする', () => {
    const { game, using } = party({ hp: damage, maxHp: 9, poisoned: true })
    const { dice } = queuedDice({ RestHeals: [false] })
    expect(accepted(game, REST, dice, using, [died(1), wiped]).mode).toBe('Town')
  })
  test('REQ-139: ワープ先を登録する場所で毒により全滅したら、登録しない', () => {
    const { game, using } = party(
      { hp: damage, poisoned: true },
      undefined,
      ({ dungeon, floor, scenario, at }) => {
        const position = at('.')
        const { x, y } = position
        scenario.warpDestinations = [{ id: 'w1', definitionId: 'moon-altar', registered: false }]
        dungeon.warpPoints = [{ warpDestinationId: 'w1', position }]
        floor.repeatableEvents.push({
          ...{ x, y, definitionId: 'warp-registration' },
          ...{ effect: 'WarpRegistration', warpDestinationId: 'w1' },
        })
      },
    )
    const after = accepted(game, RIGHT, noDice, using, [
      { type: 'RepeatableEventOccurred', definitionId: 'warp-registration' },
      died(1),
      wiped,
    ])
    expect(after).toMatchObject({ mode: 'Town', phase: { kind: 'Input' } })
    expect(after.scenario?.warpDestinations).toMatchObject([{ id: 'w1', registered: false }])
  })
  test('REQ-143, 141: 目的を果たした歩みで全滅しても、シナリオは達成になる', () => {
    const { game, using } = party({ hp: damage, poisoned: true }, undefined, ({ dungeon, at }) => {
      dungeon.goalAt = at('.')
    })
    const after = accepted(game, RIGHT, noDice, using, [
      { type: 'GoalFulfilled' },
      died(1),
      wiped,
      { type: 'ScenarioCompleted' },
      { type: 'AbrielUnlocked', character: 1 },
    ])
    expect(after).toMatchObject({ mode: 'Town', scenario: { status: 'Completed' } })
    // REQ-256: 全滅から戻った者は Ok なので、称号も付く
    expect(find(after, 1)).toMatchObject({ status: 'Ok', honored: true })
  })
  test('INV-20, 36: 全滅しても、受けている依頼、一覧、報告の数は変わらない', () => {
    const { game, using } = party({ hp: damage, poisoned: true, gold: 100 }, undefined, ({ save }) => {
      giveCommission(save)
    })
    const after = accepted(game, WAIT, noDice, using, [died(1), wiped])
    const { scenario, commissionBoard, guildTrust } = game
    expect(after).toMatchObject({ mode: 'Town', scenario, commissionBoard, guildTrust })
    expect(find(after, 1).gold).toBe(50)
  })
  test('上り階段で街に戻るターンには、毒のダメージを受けない', () => {
    const { game, using } = party({ hp: damage, poisoned: true }, undefined, ({ save, at }) => {
      save.party.position = at('<')
    })
    const after = accepted(game, { type: 'UseStairs', direction: 'Up' }, noDice, using)
    expect(find(after, 1)).toMatchObject({ hp: damage, status: 'Ok', poisoned: false })
  })
})
