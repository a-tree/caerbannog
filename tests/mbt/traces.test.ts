import { describe, expect, test } from 'vitest'
import { createSession, type Ports, type SessionResult } from '../../src/application/session.ts'
import { createDice, type Dice, type Question } from '../../src/domain/dice.ts'
import type { Game } from '../../src/domain/game.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { forget } from '../../src/domain/pursuit.ts'
import { fromSaveData, toSaveData } from '../../src/domain/save.ts'
import {
  advance,
  execute,
  type Accepted,
  type Command,
  type Context,
  type Rejected,
} from '../../src/domain/turn.ts'
import type { Tables } from '../../src/domain/tables.ts'
import type { Dungeon, Position, SaveData } from '../../src/generated/save-data.ts'
import { parseSaveFile } from '../../src/infrastructure/save-file.ts'
import {
  freeze,
  noDice,
  noDungeon,
  queuedDice,
  rules,
  scriptedDice,
  tables as realTables,
} from '../domain/games.ts'
import { ableMembers } from '../../src/domain/party.ts'
import { STEPS, type Direction } from '../../src/domain/cells.ts'
import { readTraces, toGame, withWalls, type ModelState } from './model.ts'

// モデルの1ステップごとに、直前の状態を実装に移して同じ操作をし、結果を比べる。
// ステップごとに移すので、まだ作っていない操作がトレースの途中にあっても、残りを確かめられる

/** モデルの目印と弾は、どちらも1個 1 のお金。弾は T-06（Issue #9）ができるまでの仮の行 */
const tables: Tables = freeze({
  ...realTables,
  items: {
    items: realTables.items.items.flatMap((row) =>
      row.id === 'marker'
        ? [
            { ...row, price: 1 },
            { ...row, id: 'ammo', price: 1, maxStack: 99 },
          ]
        : [],
    ),
  },
})

/** 比べる結果。game は、操作の後の状態 */
interface Step {
  result: SessionResult | Accepted | Rejected
  game: Game
}
type Run = (before: ModelState, after: ModelState) => Step | Promise<Step>

/** モデルの、退魔の効くモンスター（docs/models/quint/spec.qnt の UNDEAD） */
const UNDEAD = 3

const context: Context = { dice: noDice, rules, tables, createDungeon: noDungeon }
/** モデルでは、どのモンスターも友好的になりうる */
const friendlyTables: Tables = {
  ...tables,
  monsters: {
    ...tables.monsters,
    monsters: tables.monsters.monsters.map((row) => ({ ...row, canBeFriendly: true })),
  },
}
/** モデルは、クラスの条件（能力値と属性）を扱わない。条件は tests/domain で確かめる */
const anyClass: Tables = {
  ...tables,
  classRequirements: {
    ...tables.classRequirements,
    classes: tables.classRequirements.classes.map((row) => ({
      ...row,
      minimum: { strength: 0, iq: 0, piety: 0, vitality: 0, agility: 0, luck: 0 },
      alignments: ['Good', 'Neutral', 'Evil'],
    })),
  },
}

/** ファイルを1つ持ち、before の状態から始まる Session を使う */
async function withSession(
  before: ModelState,
  act: (
    session: ReturnType<typeof createSession>,
    files: { text: string },
  ) => SessionResult | Promise<SessionResult>,
  overrides: Partial<Ports> = {},
): Promise<Step> {
  const files = { text: '' }
  const ports: Ports = {
    newRngState: () => [1, 2, 3, 4],
    download: (save) => (files.text = JSON.stringify(save)),
    parse: parseSaveFile,
    ...overrides,
  }
  const session = createSession(ports, { rules, tables }, toGame(before.game))
  const result = await act(session, files)
  const { game } = session.getState()
  if (!game) throw new Error('ゲームがなくなった')
  return { result, game }
}
const fileOf = (text: string) => new File([text], 'save.json')
const savedFile = (state: ModelState) => fileOf(JSON.stringify(toSaveData(toGame(state.saved))))

/** action 名と実装の操作の対応。ここにないものは PLANNED に、作る Issue の番号を書く */
const ACTIONS: Record<string, Run> = {
  addToParty: ({ game }, after) =>
    run(toGame(game), { type: 'AddToParty', character: only(without(after.game.party, game.party)) }),
  removeFromParty: ({ game }, after) =>
    run(toGame(game), { type: 'RemoveFromParty', character: only(without(game.party, after.game.party)) }),
  changeClass: ({ game }, after) => {
    const [character, changed] = only(
      [...after.game.roster].filter(([id, c]) => c.class.tag !== game.roster.get(id)?.class.tag),
    )
    const { dice } = queuedDice({ ClassChangeYears: [1] })
    const command: Command = { type: 'ChangeClass', character, class: changed.class.tag }
    return run(toGame(game), command, { ...context, dice, tables: anyClass })
  },
  buyItem: ({ game }, after) => {
    const [character, bought] = only(
      [...after.game.roster].filter(([id, c]) => c.gold !== game.roster.get(id)?.gold),
    )
    const definitionId = bought.markers === game.roster.get(character)?.markers ? 'ammo' : 'marker'
    return run(toGame(game), { type: 'BuyItem', character, definitionId, quantity: 1 })
  },
  // トレースには誰を選んだかが残らないので、治療できない者を選ぶ
  rejectHealAtTemple: ({ game }) => {
    const [target] = [...game.roster].find(([, c]) => ['Ok', 'Asleep', 'Lost'].includes(c.status.tag)) ?? []
    const [payer] = game.party
    if (target === undefined || payer === undefined) throw new Error('治療できない者か、払う者がいない')
    return run(toGame(game), { type: 'HealAtTemple', target, payer })
  },
  // 生成の中身は tests/domain/scenario.test.ts で確かめる。形状はモデルのものを使う
  startScenario: ({ game }, after) => {
    const { dungeon } = toGame(after.game)
    const using = { ...context, tables: realTables, dice: createDice([1, 2, 3, 4]) }
    return run(
      toGame(game),
      { type: 'StartScenario' },
      { ...using, createDungeon: () => structuredClone(dungeon) as Dungeon },
    )
  },
  abandonScenario: ({ game }) => run(toGame(game), { type: 'AbandonScenario', confirmed: true }),
  rejectAbandonScenario: (before, after) =>
    run(toGame(before.game), {
      type: 'AbandonScenario',
      confirmed: reasonOf(after) !== 'NeedsConfirmation',
    }),
  // 友好的かどうかの抽選は、モデルの結果に合わせる（REQ-131）
  enterDungeon: ({ game }, after) => {
    const friends = (toGame(after.game).dungeon?.floors ?? []).flatMap(({ monsters }) =>
      monsters.filter(({ friendly }) => friendly).map(({ id }) => id),
    )
    const dice = scriptedDice(
      (question) => 'monsterParty' in question && friends.includes(question.monsterParty),
    )
    return run(toGame(game), { type: 'EnterDungeon' }, { ...context, tables: friendlyTables, dice })
  },
  // モデルのドアは地図にないので、必ず通れない、地図の外へ動く
  rejectMove: ({ game }) => {
    const direction = game.position.y === 0 ? 'Up' : 'Down'
    return run(toGame(game), { type: 'Move', direction, pickUp: true })
  },
  // トレースには上り階段しか出てこない。下り階段、追跡、着く先のモンスターは tests/domain/arrival.test.ts で確かめる
  useStairs: ({ game }, after) => {
    const { dungeon } = toGame(after.game)
    const direction = game.position.x === 0 ? 'Up' : 'Down'
    return run(
      toGame(game),
      { type: 'UseStairs', direction },
      {
        ...context,
        createDungeon: () => structuredClone(dungeon) as Dungeon,
      },
    )
  },
  // 枠に空きがあるので、自動で登録する
  registerWarp: ({ game }) => {
    const result = advance(toGame(game), context)
    return { result, game: result.game }
  },
  // 抽選の答えは、モデルの選んだものに合わせる
  monsterTurn: ({ game }, { picks }) => {
    const context = { ...answering(picks), rules, tables, createDungeon: noDungeon }
    const result = advance(withWalls(toGame(game)), context)
    return { result, game: result.game }
  },
  // モデルは、HP が必ず 1 回復する
  rest: ({ game }) => run(toGame(game), { type: 'Rest' }, { ...context, dice: scriptedDice(() => true) }),
  enterCamp: ({ game }) => run(toGame(game), { type: 'EnterCamp' }),
  rejectEnterCamp: ({ game }) => run(toGame(game), { type: 'EnterCamp' }),
  leaveCamp: ({ game }) => run(toGame(game), { type: 'LeaveCamp' }),
  // 処理の途中には、どの操作も効かない（REQ-07）
  // 抽選（正体の見破り）は、必ず外れる
  moveIntoMonster: ({ game }, after) => {
    const id = only(after.game.combat.participants)
    const met = run(toGame(game), { type: 'Move', direction: towards(game, id), pickUp: true }, unlucky)
    return met.game.phase.kind === 'FriendlyChoice' ? run(met.game, { type: 'FightFriendly' }, unlucky) : met
  },
  passFriendly: ({ game }, after) => {
    const { x, y } = after.game.position
    const [id] = only([...game.monsters].filter(([, m]) => isAt(m.position, { ...game.position, x, y })))
    const met = run(toGame(game), { type: 'Move', direction: towards(game, id), pickUp: after.picks.pickUp })
    return run(met.game, { type: 'PassFriendly' })
  },
  resolveRound: fight,
  rejectBusyInput: ({ game }) => run(toGame(game), { type: 'Wait' }),
  rejectWrongMode: ({ game }) =>
    run(toGame(game), { type: game.mode.tag === 'Exploration' ? 'LeaveCamp' : 'Wait' }),
  saveGame: (before, after) =>
    withSession(before, (session, files) => {
      const result = session.save()
      expect(fromSaveData(JSON.parse(files.text) as SaveData)).toEqual(toGame(after.saved))
      return result
    }),
  rejectSaveGame: (before) => withSession(before, (session) => session.save()),
  downloadInterrupted: (before) =>
    withSession(before, (session) => session.save(), {
      download: () => {
        throw new Error('中断')
      },
    }),
  loadGame: (before) =>
    withSession(before, (session) => session.load(savedFile(before), { confirmed: true })),
  rejectLoadGame: (before, after) =>
    withSession(before, (session) =>
      reasonOf(after) === 'BrokenFile'
        ? session.load(fileOf('{'), { confirmed: true })
        : session.load(savedFile(before), { confirmed: false }),
    ),
  newGame: (before) => withSession(before, (session) => session.newGame({ confirmed: true })),
  rejectNewGame: (before) => withSession(before, (session) => session.newGame({ confirmed: false })),
}

const unlucky: Context = { ...context, dice: scriptedDice(() => false) }
const isAt = (a: Position, b: Position) => a.depth === b.depth && a.x === b.x && a.y === b.y
/** モデルの、隣にいるモンスターの方向 */
function towards({ position, monsters }: ModelState['game'], id: number): Direction {
  const to = monsters.get(id)?.position
  const found = Object.entries(STEPS).find(
    ([, { dx, dy }]) => position.x + dx === to?.x && position.y + dy === to.y,
  )
  if (!found) throw new Error(`${id} が隣にいない`)
  return found[0] as Direction
}

const hpOf = ({ monsters }: ModelState['game'], id: number) => monsters.get(id)?.hp ?? 0
/** そのラウンドで倒された、モンスターパーティの番号 */
const struckIn = (before: ModelState['game'], after: ModelState) =>
  before.combat.participants.filter((id) => hpOf(after.game, id) < hpOf(before, id))
/** 敵から受けたダメージ。毒の分を除く */
const woundOf = (before: ModelState['game'], after: ModelState, id: number) => {
  const [old, now] = [before.roster.get(id), after.game.roster.get(id)]
  return old && now ? old.hp - now.hp - (old.poisoned && old.hp > 0 ? 1 : 0) : 0
}

/** モデルの1ラウンドは、味方1人の1打と、敵の1打だけ。ほかの者は、防御するか外す */
function fight({ game }: ModelState, after: ModelState): Step {
  const start = toGame(game)
  const [target] = struckIn(game, after)
  const victim = game.party.find((id) => woundOf(game, after, id) > 0)
  const actions = ableMembers(start).map(({ id }, i) => ({
    character: id,
    action:
      i === 0 && target !== undefined
        ? { type: 'Fight' as const, target: { monsterParty: 100 + target, group: 0 } }
        : { type: 'Defend' as const },
  }))
  const left = { MemberHits: 1, MonsterHits: victim === undefined ? 0 : 1 }
  const dice: Dice = {
    chance: ({ kind }) => (kind === 'MemberHits' || kind === 'MonsterHits') && left[kind]-- > 0,
    pick: (question, candidates) => {
      const chosen = candidates.find((id) => id === victim) ?? candidates[0]
      if (question.kind !== 'MonsterTarget' || chosen === undefined) throw new Error('想定していない抽選')
      return chosen
    },
    // 味方が先に行動し、ダメージは最小にする
    roll: ({ kind }, min, max) => (kind === 'MonsterInitiative' ? max : min),
  }
  const createDungeon = () => structuredClone(toGame(after.game).dungeon) as Dungeon
  return run(start, { type: 'ResolveRound', actions }, { ...context, dice, createDungeon })
}

/** まだ作っていないもののある、resolveRound か。敵の毒や麻痺、隠れる（Issue #10）、呪文と効果の期限（Issue #11） */
function isUnfinishedRound({ game }: ModelState, after: ModelState): boolean {
  const next = after.game
  const hides = JSON.stringify(next.combat.hiddenCharacters) !== JSON.stringify(game.combat.hiddenCharacters)
  return (
    (next.mode.tag === 'Combat' && hides) ||
    game.activeEffects.some(({ duration }) => duration.tag === 'ShortTurns') ||
    game.party.some((id) => {
      const [old, now] = [game.roster.get(id), next.roster.get(id)]
      if (!old || !now) return true
      const changed = old.status.tag !== now.status.tag && now.status.tag !== 'Dead'
      return changed || old.mp !== now.mp || (!old.poisoned && now.poisoned)
    })
  )
}

/** モデルは、奇襲と、倒した分の合計を持たない。経験値は、増えたかどうかだけを比べる */
function simplifyCombat(game: Game, before: Game): Game {
  return {
    ...game,
    combat: game.combat && { ...game.combat, surprised: false, xp: 0 },
    roster: game.roster.map((c) => ({
      ...c,
      xp: c.xp > (before.roster.find(({ id }) => id === c.id)?.xp ?? 0) ? 1 : 0,
    })),
  }
}
/** モデルでは、勝つと先頭の者がお金を 1 得る。報酬は、まだ作っていない（Issue #10） */
function withoutReward(after: ModelState, before: ModelState): Game {
  const game = toGame(after.game)
  if (before.game.mode.tag !== 'Combat' || after.game.mode.tag !== 'Exploration') return game
  const [first] = game.party.members
  return { ...game, roster: game.roster.map((c) => (c.id === first ? { ...c, gold: c.gold - 1 } : c)) }
}

function answering({ wanders, sights, wakes, wakers }: ModelState['picks']): { dice: Dice } {
  const unexpected = (question: Question): never => {
    throw new Error(`想定していない抽選: ${JSON.stringify(question)}`)
  }
  const chance: Dice['chance'] = (question) => {
    if (question.kind === 'Identifies') return false
    if (question.kind === 'Wake') return wakers.includes(question.character)
    if (question.kind === 'MonsterWakes') return wakes.includes(question.monsterParty - 100)
    if (question.kind === 'MonsterNotices') return sights.includes(question.monsterParty - 100)
    return unexpected(question)
  }
  const pick: Dice['pick'] = (question, candidates) => {
    if (question.kind !== 'Wander') return unexpected(question)
    const [dx, dy] = wanders.get(question.monsterParty - 100) ?? []
    const index = Object.values(STEPS).findIndex((step) => step.dx === dx && step.dy === dy)
    return candidates[index] ?? unexpected(question)
  }
  return { dice: { chance, pick, roll: unexpected } }
}

/**
 * 実装とモデルの違いのため、比べられない monsterTurn か。違いは次のとおり
 * - 退魔（Issue #9）は、まだ作っていない
 * - モデルのドアは、マスを占めない。実装では、隣の部屋まで1ターン多くかかる
 * - 見失った相手は、モデルでは今の居場所へ、実装では最後に見た場所へ向かう（ADR 0002）
 */
function isIncomparable({ game }: ModelState, { game: next, picks }: ModelState): boolean {
  const sideOf = (x: number) => (x === 0 ? 'Left' : 'Right')
  const hasPriest = game.party.some((id) => {
    const member = game.roster.get(id)
    return (
      member?.class.tag === 'Priest' && [member.status.tag, next.roster.get(id)?.status.tag].includes('Ok')
    )
  })
  return [...game.monsters].some(([id, { position, mode, asleep }]) => {
    if (position.depth !== game.position.depth || asleep) return false
    if (id === UNDEAD && hasPriest) return true
    const side = sideOf(position.x)
    if (mode.tag === 'Hostile') return side !== sideOf(game.position.x)
    return sideOf(position.x + (picks.wanders.get(id)?.[0] ?? 0)) !== side
  })
}

/** まだ実装していない操作と、それを作る Issue */
const PLANNED: Record<number, string[]> = {
  8: ['move', 'restAndAmbush'],
  9: ['castSpellInField', 'rangedAttack'],
  11: [
    ...['castBuffInCamp', 'castHealInCamp', 'castLoktofeitInCamp', 'castMalorInCombat', 'placeMarker'],
    'rejectCastLoktofeit',
  ],
}

const without = (all: readonly number[], removed: readonly number[]) =>
  all.filter((id) => !removed.includes(id))
/** ちょうど1つの要素 */
function only<T>(values: readonly T[]): T {
  const [value] = values
  if (value === undefined || values.length !== 1) throw new Error(`1つでない: ${values.length}`)
  return value
}

/** モデルの転職は、クラスだけを変える。転職した者の、そのほかに変わる項目は比べない（tests/domain で確かめる） */
function ignoreClassChange(expected: Game, actual: Game, before: Game): Game {
  const keep = (c: Game['roster'][number]) => {
    if (before.roster.some((old) => old.id === c.id && old.class === c.class)) return c
    const { level, xp, attributes, age, knownSpells, mp, maxMp } = only(
      actual.roster.filter(({ id }) => id === c.id),
    )
    return { ...c, level, xp, attributes, age, knownSpells, mp, maxMp }
  }
  return { ...expected, roster: expected.roster.map(keep) }
}

/** モデルは、見た所の記録、最後に見た場所、続けて休憩した回数を持たない */
function forgetUnmodeled(game: Game): Game {
  const floors = game.dungeon?.floors.map((floor) => ({
    ...floor,
    explored: floor.explored.map((row) => '0'.repeat(row.length)),
    monsters: floor.monsters.map(forget),
  }))
  return { ...game, consecutiveRests: 0, dungeon: game.dungeon && { ...game.dungeon, floors: floors ?? [] } }
}

/** モデルは品の番号と枠を持たず、数だけを数える */
function countItems(game: Game) {
  const count = (c: Game['roster'][number], id: string) =>
    c.inventory.reduce((sum, { item }) => sum + (item.definitionId === id ? item.quantity : 0), 0)
  const roster = game.roster.map((c) => ({
    ...c,
    inventory: { marker: count(c, 'marker'), ammo: count(c, 'ammo') },
  }))
  return { ...game, nextId: 0, roster }
}

function run(game: Game, command: Command, using = context): Step {
  const result = execute(game, command, using)
  return { result, game: result.type === 'Accepted' ? result.game : game }
}
const reasonOf = ({ result }: ModelState) =>
  result.tag === 'Rejected' ? (result.value as { tag: string }).tag : undefined

const steps = readTraces().flatMap(({ file, states }) =>
  states.slice(1).map((after, i) => {
    const before = states[i]
    if (!before) throw new Error('直前の状態がない')
    return { name: `${file} ${i + 1}: ${after.action}`, before, after }
  }),
)

test('トレースの全ての操作が、実装済みか、作る Issue が決まっている', () => {
  const known = new Set(['init', 'initNearBoss', ...Object.keys(ACTIONS), ...Object.values(PLANNED).flat()])
  expect(steps.map(({ after }) => after.action).filter((action) => !known.has(action))).toEqual([])
  expect(
    Object.values(PLANNED)
      .flat()
      .filter((action) => action in ACTIONS),
  ).toEqual([])
})

test('モデルが通る全ての状態を、不変条件の検査が正しいと認める', () => {
  const wrong = steps.flatMap(({ name, after }) =>
    findViolations(toGame(after.game), { rules, tables }).map((violation) => ({ name, ...violation })),
  )
  expect(wrong).toEqual([])
})

describe('モデルと同じ結果になる', () => {
  const covered = steps.flatMap((step) => {
    const act = ACTIONS[step.after.action]
    if (step.after.action === 'monsterTurn' && isIncomparable(step.before, step.after)) return []
    if (step.after.action === 'resolveRound' && isUnfinishedRound(step.before, step.after)) return []
    return act ? [{ ...step, act }] : []
  })
  test('実装済みの操作は、どれもトレースに1回は出てくる', () => {
    const seen = new Set(covered.map(({ after }) => after.action))
    expect(Object.keys(ACTIONS).filter((action) => !seen.has(action))).toEqual([])
  })

  // 退魔（#9）を作ったら、isIncomparable の対応する条件を外す
  test('戦闘のラウンドを、十分な回数だけ比べている', () => {
    expect(covered.filter(({ after }) => after.action === 'resolveRound').length).toBeGreaterThanOrEqual(14)
  })
  test('monsterTurn を、十分な回数だけ比べている', () => {
    expect(covered.filter(({ after }) => after.action === 'monsterTurn').length).toBeGreaterThanOrEqual(40)
  })

  test.each(covered)('$name', async ({ before, after, act }) => {
    const { result, game } = await act(before, after)
    const reason = reasonOf(after)
    expect(result).toMatchObject(reason ? { type: 'Rejected', reason } : { type: 'Accepted' })
    if (after.action === 'newGame') {
      // モデルは名簿の人数を変えられないので、作りたての3人がいる。実装の名簿は空（REQ-165）
      expect(game).toMatchObject({ mode: 'Town', turn: after.game.turn, scenario: null, roster: [] })
      expect(after.game).toMatchObject({
        mode: { tag: 'Town' },
        party: [],
        scenario: { status: { tag: 'NoScenario' } },
      })
    } else if (after.action === 'startScenario') {
      // モデルのシナリオは、決まった品とイベントだけを持つ
      const expected = toGame(after.game)
      expect(game.scenario?.status).toBe(expected.scenario?.status)
      expect({ ...forgetUnmodeled(game), scenario: null }).toEqual({ ...expected, scenario: null })
    } else if (after.action === 'monsterTurn') {
      expect(forgetUnmodeled(game)).toEqual(forgetUnmodeled(withWalls(toGame(after.game))))
    } else if (after.action === 'resolveRound' || after.action === 'moveIntoMonster') {
      const old = toGame(before.game)
      expect(simplifyCombat(forgetUnmodeled(game), old)).toEqual(
        simplifyCombat(withoutReward(after, before), old),
      )
    } else if (after.action === 'changeClass') {
      expect(game).toEqual(ignoreClassChange(toGame(after.game), game, toGame(before.game)))
    } else if (after.action === 'buyItem') {
      expect(countItems(game)).toEqual(countItems(toGame(after.game)))
    } else {
      expect(forgetUnmodeled(game)).toEqual(toGame(after.game))
    }
  })
})
