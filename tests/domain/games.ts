import type { GameEvent } from '../../src/domain/turn.ts'
import rulesJson from '../../src/data/rules.json' with { type: 'json' }
import races from '../../src/data/t01-races.json' with { type: 'json' }
import classRequirements from '../../src/data/t02-class-requirements.json' with { type: 'json' }
import classAbilities from '../../src/data/t03-class-abilities.json' with { type: 'json' }
import experience from '../../src/data/t04-experience.json' with { type: 'json' }
import items from '../../src/data/t05-items.json' with { type: 'json' }
import spellLearning from '../../src/data/t07-spell-learning.json' with { type: 'json' }
import spells from '../../src/data/t08-spells.json' with { type: 'json' }
import monsters from '../../src/data/t09-monsters.json' with { type: 'json' }
import traps from '../../src/data/t10-traps.json' with { type: 'json' }
import townServices from '../../src/data/t11-town-services.json' with { type: 'json' }
import combatTable from '../../src/data/t12-combat.json' with { type: 'json' }
import treasures from '../../src/data/t13-treasures.json' with { type: 'json' }
import exploration from '../../src/data/t15-exploration.json' with { type: 'json' }
import priesthood from '../../src/data/t16-priesthood.json' with { type: 'json' }
import type { Dice, Question } from '../../src/domain/dice.ts'
import type { CombatState, Game, GameMode, Phase } from '../../src/domain/game.ts'
import type { Tables } from '../../src/domain/tables.ts'
import type { Character, SaveData } from '../../src/generated/save-data.ts'
import type { Races } from '../../src/generated/t01-races.ts'
import type { ClassRequirements } from '../../src/generated/t02-class-requirements.ts'
import type { ClassAbilities } from '../../src/generated/t03-class-abilities.ts'
import type { Experience } from '../../src/generated/t04-experience.ts'
import type { Items } from '../../src/generated/t05-items.ts'
import type { SpellLearning } from '../../src/generated/t07-spell-learning.ts'
import type { Spells } from '../../src/generated/t08-spells.ts'
import type { Monsters } from '../../src/generated/t09-monsters.ts'
import type { Traps } from '../../src/generated/t10-traps.ts'
import type { TownServices } from '../../src/generated/t11-town-services.ts'
import type { Combat } from '../../src/generated/t12-combat.ts'
import type { Treasures } from '../../src/generated/t13-treasures.ts'
import type { Exploration } from '../../src/generated/t15-exploration.ts'
import type { Priesthood } from '../../src/generated/t16-priesthood.ts'
import { withTestMonsters } from './bestiary.ts'
import { testParts } from './parts.ts'
import { character, sampleSave } from '../schema/sample.ts'

// 全てのテストで共有するので、書き換えたら例外にする
export const rules = freeze(rulesJson)
export const tables: Tables = freeze({
  races: races as Races,
  classRequirements: classRequirements as ClassRequirements,
  classAbilities: classAbilities as ClassAbilities,
  experience: experience as Experience,
  items: items as Items,
  spellLearning: spellLearning as SpellLearning,
  spells: spells as Spells,
  monsters: withTestMonsters(monsters as Monsters),
  traps: traps as Traps,
  townServices: townServices as TownServices,
  combat: combatTable as Combat,
  treasures: treasures as Treasures,
  scenarioParts: testParts,
  exploration: exploration as Exploration,
  priesthood: priesthood as Priesthood,
})
export const data = { rules, tables, createDungeon: noDungeon }

const combat: CombatState = {
  round: 1,
  participants: [101],
  line: [{ monsterParty: 101, group: 0 }],
  wasFriendly: [],
  summoned: [],
  hiddenCharacters: [],
  exposedCharacters: [],
  deadAtStart: [],
  effects: [],
  acChanges: [],
  hasted: [],
  quickened: [],
  sharpened: [],
  risen: [],
  decrees: [],
  barriers: { partyScreen: 0, partyFizzle: 0, foeScreen: 0 },
  drained: [],
  surprised: false,
  xp: 0,
  beaten: [],
  fallen: [],
  poisonedElsewhere: [],
  bossWishes: 0,
  immuneUntil: null,
}

/** 見本のセーブデータから、指定した状態のゲームを作る。edit は元のデータを書き換える */
export function gameIn(mode: GameMode, edit: (save: SaveData['game']) => void = () => undefined): Game {
  const { game } = sampleSave()
  if (mode === 'Town') {
    game.party.position = null
    game.party.activeEffects = []
    if (game.dungeon) game.dungeon.markers = []
  }
  if (mode === 'Combat') {
    // 参加者は Hostile（INV-16）
    const foe = game.dungeon?.floors[0]?.monsters[0]
    if (foe) foe.mode = 'Hostile'
  }
  edit(game)
  const played: Game = { ...game, mode, phase: { kind: 'Input' }, combat: null }
  return mode === 'Combat' ? withParticipants({ ...played, combat }, combat.participants) : played
}

/** 参加者を入れ替える。グループは、加わった順に並べる */
export function withParticipants(game: Game, participants: readonly number[]): Game {
  if (!game.combat) throw new Error('戦闘中でない')
  const parties = game.dungeon?.floors.flatMap(({ monsters }) => monsters) ?? []
  const line = participants.flatMap((id) =>
    (parties.find((party) => party.id === id)?.groups ?? []).map((_, group) => ({ monsterParty: id, group })),
  )
  return { ...game, combat: { ...game.combat, participants, line } }
}

export const withPhase = (game: Game, phase: Phase): Game => ({ ...game, phase })

/** 2人目を加える。1人目は見本のまま */
export function addMember(save: SaveData['game'], change: Partial<Character>): void {
  save.roster.push({ ...character(2, '2人目'), ...change })
  save.party.members.push(2)
}

export const MODES: readonly GameMode[] = ['Town', 'Exploration', 'Camp', 'Combat']

/** 抽選ごとに答えを決める Dice。chance 以外は使われたら失敗する */
export function scriptedDice(answer: (question: Question, probability: number) => boolean): Dice {
  const unexpected = (question: Question): never => {
    throw new Error(`想定していない抽選: ${JSON.stringify(question)}`)
  }
  return { chance: answer, pick: unexpected, roll: unexpected }
}
export const noDice = scriptedDice((question) => {
  throw new Error(`想定していない抽選: ${JSON.stringify(question)}`)
})

/** 形状を作り直さないはずの操作に渡す */
export function noDungeon(): never {
  throw new Error('想定していない、形状の作り直し')
}

/** 中まで変更できない値にする。関数が引数を書き換えたら例外になる */
export function freeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value)
    Object.values(value).forEach(freeze)
  }
  return value
}

/** 抽選の種類ごとに、答えを出す順に並べておく Dice。asked に、聞かれた種類と範囲（か確率、候補の数）が残る */
export function queuedDice(answers: Partial<Record<Question['kind'], (boolean | number)[]>>) {
  const queues = new Map(Object.entries(answers).map(([kind, values]) => [kind, [...values]]))
  const asked: [Question['kind'], ...number[]][] = []
  const take = (question: Question, ...range: number[]) => {
    asked.push([question.kind, ...range])
    const answer = queues.get(question.kind)?.shift()
    if (answer === undefined) throw new Error(`想定していない抽選: ${JSON.stringify(question)}`)
    return answer
  }
  const dice: Dice = {
    chance: (question, probability) => {
      // 前進とボスの ABRIEL は、答えを用意したテストだけで調べる
      if (question.kind === 'GroupAdvances' && !answers.GroupAdvances) return false
      if (question.kind === 'BossWishes' && !answers.BossWishes) return false
      const answer = take(question, probability)
      if (typeof answer !== 'boolean') throw new Error(`${question.kind} の答えが真偽値でない`)
      return answer
    },
    // 答えは、候補の何番目か（0 から）
    pick: (question, candidates) => {
      const answer = take(question, candidates.length)
      const index = typeof answer === 'number' ? answer : -1
      if (!(index in candidates)) throw new Error(`${question.kind} の答え ${answer} が候補にない`)
      return candidates[index] as (typeof candidates)[number]
    },
    roll: (question, min, max) => {
      const answer = take(question, min, max)
      if (typeof answer !== 'number' || answer < min || answer > max) {
        throw new Error(`${question.kind} の答え ${answer} が ${min}〜${max} にない`)
      }
      return answer
    },
  }
  /** 使わなかった答えの数 */
  const unused = () => [...queues.values()].flat().length
  return { dice, asked, unused }
}

/** 起きたことだけを比べられるように、ラウンドの境目の知らせを除く。境目も含む並びは told に残す */
export function withoutBoundary<R extends { readonly events: readonly GameEvent[] }>(result: R) {
  const events = result.events.filter(({ type }) => type !== 'RoundEnded')
  return { ...result, events, told: result.events }
}
