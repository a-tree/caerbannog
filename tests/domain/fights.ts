// 右隣の敵との戦闘を作り、1ラウンドずつ進める。戦闘のテストで使う
import { expect } from 'vitest'
import type { CombatAction } from '../../src/domain/combat.ts'
import type { CombatState, Game } from '../../src/domain/game.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import type { Tables } from '../../src/domain/tables.ts'
import { execute, type Command } from '../../src/domain/turn.ts'
import type { Character, MonsterParty } from '../../src/generated/save-data.ts'
import type { Monsters } from '../../src/generated/t09-monsters.ts'
import { character } from '../schema/sample.ts'
import { freeze, noDungeon, queuedDice, rules, tables, withParticipants, withoutBoundary } from './games.ts'
import { floorOf, scenarioWithMonsters, walkIn, type Parts } from './walks.ts'

export type Answers = Parameters<typeof queuedDice>[0]
export type Row = Monsters['monsters'][number]
export type Group = MonsterParty['groups'][number]
export type Status = Group['members'][number]['status']
export const FOE = 1600

/** m1 の性質を変えた表。レベル1、AC 10 から始める。m2 には特別な行動がない */
export const withFoe = (change: Partial<Row>): Tables => ({
  ...tables,
  monsters: {
    ...tables.monsters,
    monsters: tables.monsters.monsters.map((row) =>
      row.id === 'm1' ? { ...row, ac: 10, hp: { count: 1, sides: 8, bonus: 0 }, ...change } : row,
    ),
  },
})
export const FIRE = withFoe({ breath: 'Fire' })
export const CALLER = withFoe({ callsHelp: true })
export const COWARD = withFoe({ flees: true })
export const UNDEAD_COWARD = withFoe({ flees: true, kind: 'Undead' })

export const group = (hp: number, statuses: readonly Status[] = ['Ok'], monsterId = 'm1'): Group => ({
  ...{ monsterId, identified: true },
  members: statuses.map((status) => ({ hp, status, silenced: false })),
})
export const party = (x: number, y: number, id: number, groups: Group[]): MonsterParty => ({
  ...{ id, x, y, letter: 'a', mode: 'Hostile', friendly: false, boss: false },
  ...{ lostSightTurns: 0, dazed: false, groups },
})
export const HERO: Partial<Character> = {
  ...{ race: 'Elf', class: 'Fighter', alignment: 'Neutral', level: 1, xp: 0, hp: 50, maxHp: 50 },
  ...{ inventory: [], status: 'Ok', poisoned: false },
  attributes: { strength: 10, iq: 8, piety: 5, vitality: 10, agility: 10, luck: 10 },
}
export const holding = (definitionId: string, id = 1700): Partial<Character> => ({
  inventory: [{ item: { id, definitionId, quantity: 1, curseKnown: false }, equipped: false }],
})
export const seen = (count = 1): Answers => ({ Identifies: Array.from({ length: count }, () => false) })

/** events は、起きたことを比べやすいように、ラウンドの境目を除いたもの。境目も含む並びは told */
export function perform(game: Game, command: Command, answers: Answers, using: Tables) {
  const { dice, asked, unused } = queuedDice(answers)
  const data = { rules, tables: using }
  const context = { ...data, dice, createDungeon: () => game.dungeon ?? noDungeon() }
  const result = execute(freeze(game), command, context)
  if (result.type === 'Rejected') throw new Error(`拒否された: ${result.reason}`)
  if (result.game.mode !== 'Town') expect(findViolations(result.game, data)).toEqual([])
  expect(unused()).toBe(0)
  return { ...withoutBoundary(result), asked }
}

export interface Setting {
  readonly groups: Group[]
  readonly using: Tables
  /** 後から加わった、別の組 */
  readonly joined?: Group[]
  readonly state?: Partial<CombatState>
  readonly boss?: boolean
}
/** 並び順に 1, 2, … の者と、右隣の敵との戦闘 */
export function fighting(
  members: readonly Partial<Character>[],
  { groups, using, joined, state = {}, boss = false }: Setting,
): Game {
  const edit = ({ save, first, floor }: Parts) => {
    members.forEach((change, i) => {
      if (i === 0) Object.assign(first, HERO, change)
      else {
        save.roster.push({ ...character(i + 1, `${i + 1}人目`), ...HERO, ...change })
        save.party.members.push(i + 1)
      }
    })
    floor.monsters = [
      { ...party(4, 2, FOE, groups), boss, ...(boss && { letter: 'R' }) },
      ...(joined ? [party(4, 1, FOE + 1, joined)] : []),
    ]
    if (boss && save.scenario) save.scenario.goal.boss = { monsterId: 'm2', defeated: false }
  }
  const rows = ['--------', '|<>....|', '|..@...|', '|......|', '--------']
  const { game } = walkIn(rows, edit, { scenario: scenarioWithMonsters() })
  const able = game.roster.filter(({ status }) => status === 'Ok').length
  const met = perform(game, { type: 'Move', direction: 'Right', pickUp: true }, seen(able), using).game
  const begun = joined ? withParticipants(met, [FOE, FOE + 1]) : met
  if (!begun.combat) throw new Error('戦闘になっていない')
  return { ...begun, combat: { ...begun.combat, ...state } }
}
export const DEFEND: CombatAction = { type: 'Defend' }
export const FIGHT: CombatAction = { type: 'Fight', target: { monsterParty: FOE, group: 0 } }
export const DISPEL: CombatAction = { type: 'Dispel', target: { monsterParty: FOE, group: 0 } }
export const round = (...actions: CombatAction[]): Command => ({
  type: 'ResolveRound',
  actions: actions.map((action, i) => ({ character: i + 1, action })),
})
export const askedFor = (asked: readonly [string, ...number[]][], wanted: string) =>
  asked.filter(([kind]) => kind === wanted).map(([, value]) => value)
export const typesOf = (events: readonly { type: string }[]) => events.map(({ type }) => type)
export const foesOf = (game: Game) => floorOf(game).monsters[0]?.groups
export const hpsOf = (game: Game) => game.roster.map(({ hp }) => hp)
export const miss: Answers = { MonsterTarget: [0], MonsterInitiative: [9], MonsterHits: [false] }
