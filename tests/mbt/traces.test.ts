import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { createSession, type Ports, type SessionResult } from '../../src/application/session.ts'
import { createDice, type Dice, type Question } from '../../src/domain/dice.ts'
import type { Game } from '../../src/domain/game.ts'
import { findViolations } from '../../src/domain/invariants.ts'
import { calm } from '../../src/domain/pursuit.ts'
import { DEFAULT_SETTINGS, fromSaveData, toSaveData } from '../../src/domain/save.ts'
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
import { ableMembers, membersInOrder } from '../../src/domain/party.ts'
import { STEPS, type Direction } from '../../src/domain/cells.ts'
import { bySpell, readTraces, toGame, withWalls, type ModelState } from './model.ts'

// モデルの1ステップごとに、直前の状態を実装に移して同じ操作をし、結果を比べる。
// ステップごとに移すので、まだ作っていない操作がトレースの途中にあっても、残りを確かめられる

/** モデルの、退魔の効くモンスター（docs/models/quint/spec.qnt の UNDEAD）。どの PRIEST よりも弱い */
const UNDEAD = 'm3'

/** モデルの目印と弾は、どちらも1個 1 のお金。弾は、矢と太矢を区別しない仮の行 */
const tables: Tables = freeze({
  ...realTables,
  monsters: {
    ...realTables.monsters,
    monsters: realTables.monsters.monsters.map((row) =>
      row.id === UNDEAD ? { ...row, kind: 'Undead' as const, hp: { ...row.hp, count: 0 } } : row,
    ),
  },
  items: {
    items: realTables.items.items.flatMap((row) =>
      row.id === 'marker'
        ? [
            { ...row, price: 1 },
            { ...row, id: 'ammo', price: 1, maxStack: 99 },
          ]
        : row.id === 'long-bow'
          ? [{ ...row, ammo: 'ammo', stock: 0 }]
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
const savedFile = (state: ModelState) =>
  fileOf(JSON.stringify(toSaveData(toGame(state.saved), DEFAULT_SETTINGS)))

/** モデルの、パーティの人数の上限（spec.qnt の MAX_PARTY） */
const MAX_PARTY = 2

const ACCEPT: Command = { type: 'AcceptCommission', commission: 'captive-princess' }
const REPORT: Command = { type: 'ReportCommission', receiver: null }
/** 依頼の一覧を作り直す操作。一覧と報告の数は、モデルにない（guild.qnt にある）ので、比べる前に元に戻す */
function redrawn(before: Game, command: Command): Step {
  const { result, game } = run(before, command, {
    ...context,
    tables: realTables,
    dice: createDice([1, 2, 3, 4]),
  })
  const { commissionBoard, guildTrust } = before
  return { result, game: { ...game, commissionBoard, guildTrust } }
}

/** action 名と実装の操作の対応。ここにないものは PLANNED に、作る Issue の番号を書く */
const ACTIONS: Record<string, Run> = {
  addToParty: ({ game }, after) =>
    run(toGame(game), { type: 'AddToParty', character: only(without(after.game.party, game.party)) }),
  // トレースには誰を選んだかが残らないので、同じ理由で拒否される者を選ぶ。パーティの上限は、モデルの方が少ない
  rejectAddToParty: ({ game }, after) => {
    const isMember = reasonOf(after) === 'AlreadyInParty'
    const character = [...game.roster.keys()].find((id) => game.party.includes(id) === isMember)
    if (character === undefined) throw new Error('加えられない者がいない')
    const full = { ...rules, limits: { ...rules.limits, party: MAX_PARTY } }
    return run(toGame(game), { type: 'AddToParty', character }, { ...context, rules: full })
  },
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
    if (target === undefined) throw new Error('治療できない者がいない')
    // 払う者より先に、治療できるかを見る
    const [payer = 0] = game.party
    return run(toGame(game), { type: 'HealAtTemple', target, payer })
  },
  // 生成の中身は tests/domain/scenario.test.ts で確かめる。形状はモデルのものを使う
  acceptCommission: ({ game }, after) => {
    const { dungeon } = toGame(after.game)
    const using = { ...context, tables: realTables, dice: createDice([1, 2, 3, 4]) }
    return run(toGame(game), ACCEPT, { ...using, createDungeon: () => structuredClone(dungeon) as Dungeon })
  },
  rejectAcceptCommission: ({ game }) => run(toGame(game), ACCEPT),
  // 報酬と一覧の作り直しは tests/domain/guild.test.ts で確かめる
  reportCommission: ({ game }) => redrawn(toGame(game), REPORT),
  rejectReportCommission: ({ game }) => run(toGame(game), REPORT),
  abandonCommission: ({ game }) => redrawn(toGame(game), { type: 'AbandonCommission', confirmed: true }),
  rejectAbandonCommission: (before, after) =>
    run(toGame(before.game), {
      type: 'AbandonCommission',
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
  // トレースに、罠か、床の弾か、キーアイテムのマスへ歩く場合はない。罠と、拾うこと、m で拾わないことは、tests/domain で確かめる
  move: ({ game }, after) => {
    const { dir } = after.picks
    // 拾うかを定数で渡す分岐では、picks に残らない
    const pickUp = after.lastAction !== 'MoveNoPickUp'
    const [direction] = only(Object.entries(STEPS).filter(([, { dx, dy }]) => dx === dir[0] && dy === dir[1]))
    const using = { ...context, createDungeon: homecomingShape(after) }
    return run(toGame(game), { type: 'Move', direction: direction as Direction, pickUp }, using)
  },
  pickUpItem: ({ game }) => run(toGame(game), { type: 'PickUp' }),
  rejectPickUp: ({ game }) => run(toGame(game), { type: 'PickUp' }),
  // モデルは、HP が必ず 1 回復する
  rest: ({ game }) => run(toGame(game), { type: 'Rest' }, { ...context, dice: scriptedDice(() => true) }),
  // 仕切りの向こうの Hostile には、見られていない
  enterCamp: ({ game }) => run(withWalls(toGame(game)), { type: 'EnterCamp' }),
  rejectEnterCamp: ({ game }) => run(withWalls(toGame(game)), { type: 'EnterCamp' }),
  leaveCamp: ({ game }) => run(toGame(game), { type: 'LeaveCamp' }),
  // モデルの回復は、HP が 1 増える
  castHealInCamp: ({ game }, after) => {
    const [character] = only([...after.game.roster].filter(([id, c]) => c.mp !== game.roster.get(id)?.mp))
    const [healed] = [...after.game.roster].find(([id, c]) => c.hp !== game.roster.get(id)?.hp) ?? []
    const before = toGame(game)
    // 誰の HP も変わらなければ、相手の HP は上限だった
    const ally = healed ?? membersInOrder(before).find(({ hp, maxHp }) => hp === maxHp)?.id
    if (ally === undefined) throw new Error('回復の相手が分からない')
    const roster = before.roster.map((c) => ({ ...c, knownSpells: ['dios'] }))
    const { dice } = queuedDice({ SpellAmount: [1] })
    const step = run(
      { ...before, roster },
      { type: 'CastInCamp', character, spell: 'dios', ally },
      { ...context, dice },
    )
    return { ...step, game: { ...step.game, roster: step.game.roster.map(forgetSpells(before)) } }
  },
  // トレースにあるのは、当たって全滅する場合と、外れる場合だけ。残りが追ってくる場合は tests/domain/shooting.test.ts で確かめる。
  // モデルは弓を持たないので、撃つ者に持たせておき、比べる前に外す
  rangedAttack: ({ game }, after) => {
    const { c, target, hit } = after.picks
    if (c === undefined) throw new Error('撃つ者が分からない')
    const direction = directionTo(game, target)
    const before = toGame(game)
    const bow = { id: 900, definitionId: 'long-bow', quantity: 1, curseKnown: false }
    const armed: Game = {
      ...before,
      roster: before.roster.map((m) =>
        m.id === c ? { ...m, inventory: [...m.inventory, { item: bow, equipped: true }] } : m,
      ),
    }
    const dice: Dice = {
      // モデルは、報酬の宝箱の中身を持たない
      ...roundDice(game, after),
      chance: ({ kind }) => kind === 'MemberHits' && hit,
    }
    const step = run(armed, { type: 'Shoot', character: c, direction }, { ...context, dice })
    const roster = step.game.roster.map((m) => ({
      ...m,
      inventory: m.inventory.filter(({ item }) => item.id !== bow.id),
    }))
    return { ...step, game: { ...step.game, roster } }
  },
  // モデルの組は1つの塊なので、全員が眠るか、誰も眠らないかで比べる
  castSpellInField: ({ game }, after) => {
    const { c, target, sleep } = after.picks
    if (c === undefined) throw new Error('唱える者が分からない')
    const before = toGame(game)
    const roster = before.roster.map((m) => ({ ...m, knownSpells: ['katino'] }))
    const direction = directionTo(game, target)
    const dice = scriptedDice(({ kind }) => kind === 'FoeWithstands' && sleep?.tag !== 'AllAsleep')
    const command: Command = { type: 'CastInField', character: c, spell: 'katino', direction }
    const step = run({ ...before, roster }, command, { ...context, dice, tables: sleepy })
    return { ...step, game: { ...step.game, roster: step.game.roster.map(forgetSpells(before)) } }
  },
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
  castBuffInCamp: ({ game }, after) => {
    const { c: character, spell } = after.picks
    if (character === undefined || spell === undefined) throw new Error('唱える者か、呪文が分からない')
    const before = toGame(game)
    const roster = before.roster.map((c) => ({ ...c, knownSpells: [spell] }))
    const step = run({ ...before, roster }, { type: 'CastInCamp', character, spell }, firstLevel)
    return { ...step, game: { ...step.game, roster: step.game.roster.map(forgetSpells(before)) } }
  },
  placeMarker: ({ game }, after) => {
    const [character] = only(
      [...after.game.roster].filter(([id, c]) => c.markers !== game.roster.get(id)?.markers),
    )
    const before = toGame(game)
    const { inventory } = only(before.roster.filter(({ id }) => id === character))
    const entry = inventory.find(({ item }) => item.definitionId === 'marker')
    if (!entry) throw new Error('目印を持っていない')
    return run(before, { type: 'PlaceMarker', character, item: entry.item.id })
  },
  castLoktofeitInCamp: ({ game }, after) =>
    castKnowing('loktofeit', game, after, (character) => ({
      ...{ type: 'CastInCamp', character, spell: 'loktofeit' },
    })),
  rejectCastLoktofeit: ({ game }, { picks: { c } }) => {
    if (c === undefined) throw new Error('唱える者が分からない')
    const before = toGame(game)
    const isPriest = game.roster.get(c)?.class.tag === 'Priest'
    const start = {
      ...before,
      roster: before.roster.map((m) => ({ ...m, knownSpells: isPriest ? ['loktofeit'] : [] })),
    }
    const { result } = run(start, { type: 'CastInCamp', character: c, spell: 'loktofeit' }, firstLevel)
    return { result: asModelReason(result), game: before }
  },
  castMalorInCombat: ({ game }, after) => castInRound('malor', game, after),
  castLoktofeitInCombat: ({ game }, after) => castInRound('loktofeit', game, after),
  flee: ({ game }, after) => {
    const { dest } = after.picks
    if (!dest) throw new Error('逃げた先が分からない')
    const dice: Dice = {
      ...noDice,
      chance: ({ kind }) => kind === 'FleeSucceeds',
      pick: (_, candidates) => {
        const cell = candidates.find((c) => JSON.stringify(c) === JSON.stringify({ x: dest.x, y: dest.y }))
        if (cell === undefined) throw new Error(`逃げた先が、候補にない: ${JSON.stringify(candidates)}`)
        return cell
      },
    }
    return run(toGame(game), { type: 'Flee' }, { ...context, dice, createDungeon: shapeOf(after) })
  },
  // モデルでは拒否（NoFleeCell）だが、実装では受理して、逃げられなかったことを知らせる
  fleeFails: ({ game }, after) =>
    run(
      toGame(game),
      { type: 'Flee' },
      { ...context, dice: roundDice(game, after), createDungeon: shapeOf(after) },
    ),
  // 加われる組がいくつかあれば、実装は並び順の先の組にする。モデルの選んだ組を先頭に置く
  joinCombat: ({ game }, after) => {
    const before = toGame(game)
    const first = (monsters: Dungeon['floors'][number]['monsters']) =>
      monsters.toSorted((a, b) => Number(b.id === 100 + after.picks.m) - Number(a.id === 100 + after.picks.m))
    const dungeon = before.dungeon && {
      ...before.dungeon,
      floors: before.dungeon.floors.map((floor) => ({
        ...floor,
        monsters: first([...floor.monsters] as never),
      })),
    }
    const result = advance({ ...before, dungeon }, smallLimit)
    return { result, game: result.game }
  },
  reinforcementWaits: ({ game }) => {
    const result = advance(toGame(game), smallLimit)
    return { result, game: result.game }
  },
  // 処理の途中には、どの操作も効かない（REQ-07）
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

/** モデルの WrongClass は、実装では、その呪文を覚えていないことにあたる。MP が足りない理由は、名前が違う */
function asModelReason(result: Step['result']) {
  if (result.type !== 'Rejected') return result
  const reasons: Partial<Record<string, string>> = { SpellUnknown: 'WrongClass', NoPoints: 'NoMp' }
  return { ...result, reason: (reasons[result.reason] ?? result.reason) as typeof result.reason }
}

/** モデルの宿は1部屋だけで、お金 1 で HP と MP が上限になる */
const modelInn: Tables = {
  ...tables,
  townServices: {
    ...tables.townServices,
    rooms: tables.townServices.rooms.map((row) => ({ ...row, cost: 1, hp: 99, ageWeeks: 0 })),
  },
}
/** 出てくることの少ない操作。トレースに出てきたときだけ比べる。出てこなくても、tests/domain などで確かめてある */
const RARE: Record<string, Run> = {
  // MP の上限は、モデルでは決まった数、実装では能力値から決まるので、比べない
  restAtInn: ({ game }, after) => {
    const [character] = only([...after.game.roster].filter(([id, c]) => c.gold !== game.roster.get(id)?.gold))
    const command: Command = { type: 'RestAtInn', character, room: 'stables', weeks: 1 }
    const step = run(toGame(game), command, { ...context, tables: modelInn })
    const expected = toGame(after.game).roster
    const roster = step.game.roster.map((c) => {
      const { mp, maxMp } = only(expected.filter(({ id }) => id === c.id))
      return c.id === character ? { ...c, mp, maxMp } : c
    })
    return { ...step, game: { ...step.game, roster } }
  },
  rejectUseStairs: ({ game }, after) => {
    const { x } = game.position
    // 条件を満たさずに拒否されるのは、下り階段だけ。ほかは、その階段の上にいない
    const isDown = reasonOf(after) === 'ConditionUnmet' || x === 0
    return run(toGame(game), { type: 'UseStairs', direction: isDown ? 'Down' : 'Up' })
  },
  rejectCastSpell: ({ game }, { picks: { c } }) => {
    if (c === undefined) throw new Error('唱える者が分からない')
    const before = toGame(game)
    const isMage = game.roster.get(c)?.class.tag === 'Mage'
    const start = {
      ...before,
      roster: before.roster.map((m) => ({ ...m, knownSpells: isMage ? ['katino'] : [] })),
    }
    const command: Command = { type: 'CastInField', character: c, spell: 'katino', direction: 'Up' }
    const { result } = run(start, command, firstLevel)
    return { result: asModelReason(result), game: before }
  },
  cancelEffect: ({ game }, after) => {
    const [before, left] = [toGame(game), toGame(after.game).party.activeEffects]
    const { spell } = only(
      before.party.activeEffects.filter((effect) => !left.some((e) => e.spell === effect.spell)),
    )
    return run(before, { type: 'CancelEffect', spell })
  },
  removeMarker: ({ game }, after) => {
    const [before, left] = [toGame(game), toGame(after.game).dungeon?.markers ?? []]
    const position = only((before.dungeon?.markers ?? []).filter((a) => !left.some((b) => isAt(a, b))))
    return run(before, { type: 'RemoveWarp', target: { kind: 'Marker', position } })
  },
  removeWarp: ({ game }, after) => {
    const before = toGame(game)
    const registeredIn = (g: Game) =>
      (g.scenario?.warpDestinations ?? []).filter(({ registered }) => registered).map(({ id }) => id)
    const left = registeredIn(toGame(after.game))
    const id = only(registeredIn(before).filter((warp) => !left.includes(warp)))
    return run(before, { type: 'RemoveWarp', target: { kind: 'Warp', id } })
  },
}

/** モデルは呪文のレベルを区別しないので、どの呪文もレベル1の MP で唱える。短ターンは、spec.qnt の SHORT_TURNS に合わせる */
const firstLevel: Context = {
  ...context,
  rules: { ...rules, duration: { ...rules.duration, shortTurns: 2 } },
  tables: {
    ...tables,
    spellLearning: {
      ...tables.spellLearning,
      spells: tables.spellLearning.spells.map((row) => ({ ...row, level: 1 })),
    },
  },
}
/** 1つの呪文だけを全員に覚えさせて唱える */
function castKnowing(
  spell: string,
  game: ModelState['game'],
  after: ModelState,
  commandOf: (character: number, start: Game) => Command,
): Step {
  const { c: character, dest } = after.picks
  if (character === undefined) throw new Error('唱える者が分からない')
  const before = toGame(game)
  const start = { ...before, roster: before.roster.map((c) => ({ ...c, knownSpells: [spell] })) }
  const dice: Dice = {
    chance: ({ kind }) => {
      if (kind === 'MonsterHits') return false
      throw new Error(`想定していない抽選: ${kind}`)
    },
    pick: ({ kind }, candidates) => {
      const cell = candidates.find((c) => JSON.stringify(c) === JSON.stringify(dest))
      const chosen = kind === 'TeleportCell' ? cell : candidates[0]
      if (chosen === undefined) throw new Error(`着いた先が、候補にない: ${JSON.stringify(candidates)}`)
      return chosen
    },
    roll: ({ kind }, min, max) => (kind === 'MonsterInitiative' ? max : min),
  }
  const step = run(start, commandOf(character, start), { ...firstLevel, dice, createDungeon: shapeOf(after) })
  return { ...step, game: { ...step.game, roster: step.game.roster.map(forgetSpells(before)) } }
}

/** 戦闘で唱える。ほかの者は防御する。敵より先に唱える */
const castInRound = (spell: string, game: ModelState['game'], after: ModelState): Step =>
  castKnowing(spell, game, after, (character, start) => ({
    type: 'ResolveRound',
    actions: ableMembers(start).map(({ id }) => ({
      character: id,
      action: id === character ? { type: 'Cast', spell } : { type: 'Defend' },
    })),
  }))

/** 比べる前に、覚えている呪文を元に戻す。モデルは、覚えている呪文を区別しない */
const forgetSpells = (before: Game) => (c: Game['roster'][number]) => ({
  ...c,
  knownSpells: before.roster.find(({ id }) => id === c.id)?.knownSpells ?? [],
})

/** モデルの、敵のグループの上限（spec.qnt の MAX_ENEMY_GROUPS） */
const smallLimit: Context = { ...context, rules: { ...rules, limits: { ...rules.limits, enemyGroups: 2 } } }
const unlucky: Context = { ...context, dice: scriptedDice(() => false) }
const isAt = (a: Position, b: Position) => a.depth === b.depth && a.x === b.x && a.y === b.y
/** どのモンスターも眠る */
const sleepy: Tables = {
  ...tables,
  monsters: {
    ...tables.monsters,
    monsters: tables.monsters.monsters.map((row) => ({ ...row, sleepable: true })),
  },
}
/** モデルの、離れているかもしれないモンスターの方向 */
function directionTo({ position, monsters }: ModelState['game'], id: number | undefined): Direction {
  const to = id === undefined ? undefined : monsters.get(id)?.position
  if (!to) throw new Error('相手が分からない')
  const [dx, dy] = [Math.sign(to.x - position.x), Math.sign(to.y - position.y)]
  const found = Object.entries(STEPS).find(([, step]) => step.dx === dx && step.dy === dy)
  if (!found) throw new Error(`${id ?? ''} と同じ所にいる`)
  return found[0] as Direction
}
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
  if (!old || !now) return 0
  // 全滅すると、街で HP が 1 に戻る
  const hp = after.game.mode.tag === 'Town' ? 0 : now.hp
  return old.hp - hp - (old.poisoned && old.hp > 0 ? 1 : 0)
}

const shapeOf = (after: ModelState) => () => structuredClone(toGame(after.game).dungeon) as Dungeon

/** 街に戻るときだけ、形状を作り直せる。ほかで作り直したら、誤りとして見つける */
const homecomingShape = (after: ModelState) => (after.game.mode.tag === 'Town' ? shapeOf(after) : noDungeon)

/** モデルの結果に合わせる抽選。当たるのは、味方の1打と敵の1打だけで、ダメージは最小 */
function roundDice(game: ModelState['game'], after: ModelState): Dice {
  const victim = game.party.find((id) => woundOf(game, after, id) > 0)
  const left = { MemberHits: 1, MonsterHits: victim === undefined ? 0 : 1 }
  const { enemyFirst } = after.picks
  return {
    chance: ({ kind }) => (kind === 'MemberHits' || kind === 'MonsterHits') && left[kind]-- > 0,
    pick: (question, candidates) => {
      const chosen = candidates.find((id) => id === victim) ?? candidates[0]
      // 報酬の宝箱は、罠も品もないものにする
      if (question.kind === 'ChestTrapKind' && chosen !== undefined) return chosen
      if (question.kind !== 'MonsterTarget' || chosen === undefined) throw new Error('想定していない抽選')
      return chosen
    },
    roll: ({ kind }, min, max) => {
      if (kind === 'MonsterInitiative') return enemyFirst ? min : max
      return kind === 'MemberInitiative' && enemyFirst ? max : min
    },
  }
}

/**
 * モデルの KATINO は組の全体に、実装の戦闘中の KATINO は1つのグループに効くので、1グループの組だけを比べる。
 * トレースには、効いた場合しかない。効かない場合は tests/domain で確かめる
 */
function castKatinoInRound(game: ModelState['game'], after: ModelState): Step {
  const { c: character, target, works } = after.picks
  if (hpOf(game, target) > 1) throw new Error('KATINO の相手が2グループ以上で、モデルと実装の決まりが違う')
  const before = toGame(game)
  const start = { ...before, roster: before.roster.map((c) => ({ ...c, knownSpells: ['katino'] })) }
  const dice = roundDice(game, after)
  const using = {
    ...firstLevel,
    tables: { ...firstLevel.tables, monsters: sleepy.monsters },
    createDungeon: homecomingShape(after),
    dice: {
      ...dice,
      chance: (q: Question, p: number) => (q.kind === 'FoeWithstands' ? !works : dice.chance(q, p)),
    },
  }
  const actions = ableMembers(start).map(({ id }) => ({
    character: id,
    action:
      id === character
        ? { type: 'Cast' as const, spell: 'katino', target: { monsterParty: 100 + target, group: 0 } }
        : { type: 'Defend' as const },
  }))
  const step = run(start, { type: 'ResolveRound', actions }, using)
  return { ...step, game: { ...step.game, roster: step.game.roster.map(forgetSpells(before)) } }
}

/** モデルの1ラウンドは、味方1人の1打と、敵の1打だけ。ほかの者は防御する */
function fight({ game }: ModelState, after: ModelState): Step {
  const { tactic } = after.picks
  if (tactic === 'CastKatino') return castKatinoInRound(game, after)
  if (tactic?.startsWith('Cast')) throw new Error(`比べ方を決めていない呪文: ${tactic}`)
  const start = toGame(game)
  const [target] = struckIn(game, after)
  const actions = ableMembers(start).map(({ id }) => ({
    character: id,
    action:
      id === (after.picks.c ?? game.party[0]) && target !== undefined
        ? { type: 'Fight' as const, target: { monsterParty: 100 + target, group: 0 } }
        : { type: 'Defend' as const },
  }))
  const using = { ...context, dice: roundDice(game, after), createDungeon: shapeOf(after) }
  return run(start, { type: 'ResolveRound', actions }, using)
}

/**
 * 比べられないラウンドか。
 * 隠れることは、モデルでは見つからず、隠れていても狙われるので、tests/domain で確かめる。
 * 毒・麻痺・石化は、モデルではダメージなしで起きるが、実装ではダメージを受けたときだけなので、tests/domain で確かめる
 */
function isIncomparableRound({ game }: ModelState, { game: next }: ModelState): boolean {
  const hides = [...game.combat.hiddenCharacters, ...next.combat.hiddenCharacters].length > 0
  return (
    hides ||
    game.party.some((id) => {
      const [old, now] = [game.roster.get(id), next.roster.get(id)]
      if (!old || !now) return true
      const isStricken = ['Asleep', 'Paralyzed', 'Petrified'].includes(now.status.tag)
      const changed = old.status.tag !== now.status.tag
      return (changed && isStricken) || (!old.poisoned && now.poisoned)
    })
  )
}

/** モデルの部屋の仕切りは、toGame の地図にない。仕切りをまたぐと、隣かどうかが変わる */
function hasFoeBeyondWall({ game }: ModelState, { picks: { dest } }: ModelState): boolean {
  const isLeft = ({ x }: { x: number }) => x === 0
  const { position } = game
  return (
    (dest !== undefined && isLeft(dest) !== isLeft(position)) ||
    [...game.monsters.values()].some(
      (m) => m.position.depth === position.depth && m.hp > 0 && isLeft(m.position) !== isLeft(position),
    )
  )
}

/**
 * 街と移動画面の操作が、比べられないか。tests/domain で確かめる
 * - 宿屋は、HP が上限の者なら、実装ではお金がかからない（REQ-15）
 * - モデルは、8方向の線の上にいない相手や、ほかの組の向こうの相手も狙える。実装では、手前の組に当たる
 * - モデルの罠は、toGame の地図にない。歩いて、罠で毒か麻痺を受ける場合
 * - 射撃が当たって相手が残る場合、モデルでは経験値が入らず、実装では倒した分が入る
 */
const PLAIN_ACTIONS: Record<string, (before: ModelState, after: ModelState) => boolean> = {
  restAtInn: ({ game }, after) => {
    const guest = [...after.game.roster].find(([id, c]) => c.gold !== game.roster.get(id)?.gold)
    return guest !== undefined && guest[1].hp === game.roster.get(guest[0])?.hp
  },
  rangedAttack: ({ game }, after) =>
    isOffLine(game, after.picks.target) || (after.picks.hit && hpOf(after.game, after.picks.target) > 0),
  castSpellInField: ({ game }, { picks: { target } }) => isOffLine(game, target),
  move: hasTrapAilment,
}
function hasTrapAilment({ game }: ModelState, { game: next }: ModelState): boolean {
  return game.party.some((id) => {
    const [old, now] = [game.roster.get(id), next.roster.get(id)]
    return (now?.poisoned && !old?.poisoned) || (now?.status.tag === 'Paralyzed' && old?.status.tag === 'Ok')
  })
}
function isOffLine({ position, monsters }: ModelState['game'], id: number): boolean {
  const to = monsters.get(id)?.position
  if (!to) return true
  const [dx, dy] = [to.x - position.x, to.y - position.y]
  const gap = Math.max(Math.abs(dx), Math.abs(dy))
  if (dx !== 0 && dy !== 0 && Math.abs(dx) !== Math.abs(dy)) return true
  return [...monsters].some(
    ([other, { position: p, hp }]) =>
      other !== id &&
      hp > 0 &&
      Array.from({ length: gap - 1 }, (_, i) => i + 1).some((n) =>
        isAt(p, { ...position, x: position.x + Math.sign(dx) * n, y: position.y + Math.sign(dy) * n }),
      ),
  )
}

/** 戦闘の操作と、比べられない場合。ほかの操作とは、比べ方が違う */
const COMBAT_ACTIONS: Record<string, (before: ModelState, after: ModelState) => boolean> = {
  moveIntoMonster: () => false,
  resolveRound: isIncomparableRound,
  fleeFails: isIncomparableRound,
  flee: hasFoeBeyondWall,
  castMalorInCombat: () => false,
  castLoktofeitInCombat: () => false,
  joinCombat: hasFoeBeyondWall,
  reinforcementWaits: hasFoeBeyondWall,
}

/**
 * モデルは、奇襲と、倒した分の合計、宝箱を持たない。勝つと、モデルでは先頭の者がお金を 1 得て、実装では
 * 宝箱が残るか、お金を分ける（Issue #74）。報酬は tests/domain で確かめるので、増えたお金は比べない。経験値は、増えたかどうかだけを比べる。
 * 参加者と組の並び順は、意味を持たない
 */
function simplifyCombat(game: Game, before: Game, isWon: boolean): Game {
  const byId = (a: { id: number }, b: { id: number }) => a.id - b.id
  const { dungeon, combat } = game
  return {
    ...game,
    dungeon: dungeon && {
      ...dungeon,
      floors: dungeon.floors.map((floor) => ({
        ...floor,
        monsters: floor.monsters.toSorted(byId),
        ...(isWon && { chests: [] }),
      })),
    },
    combat: combat && {
      ...combat,
      participants: combat.participants.toSorted((a, b) => a - b),
      surprised: false,
      xp: 0,
      line: combat.line.toSorted((a, b) => a.monsterParty - b.monsterParty || a.group - b.group),
      beaten: [],
      fallen: [],
      poisonedElsewhere: [],
    },
    roster: game.roster.map((c) => {
      const old = before.roster.find(({ id }) => id === c.id)
      return {
        ...c,
        xp: c.xp > (old?.xp ?? 0) ? 1 : 0,
        gold: isWon ? Math.min(c.gold, old?.gold ?? 0) : c.gold,
      }
    }),
  }
}

/** イベントA が起きたか。モデルでは、先頭の者がお金も得る。実装では品だけ（REQ-104）なので、お金は比べない */
const hasNewEvent = (before: ModelState, after: ModelState): boolean =>
  after.game.scenario.occurredEvents.length > before.game.scenario.occurredEvents.length
/** 増えたお金を比べない */
const ignoreGains = (game: Game, before: Game): Game => ({
  ...game,
  roster: game.roster.map((c) => ({
    ...c,
    gold: Math.min(c.gold, before.roster.find(({ id }) => id === c.id)?.gold ?? 0),
  })),
})

/** お金と、未開封の宝箱の数。勝つと、必ずどちらかが増える（REQ-89） */
const wealthOf = ({ roster, dungeon }: Game): number =>
  roster.reduce((sum, { gold }) => sum + gold, 0) +
  (dungeon?.floors ?? []).flatMap(({ chests }) => chests.filter(({ opened }) => !opened)).length

function answering({ wanders, sights, wakes, wakers }: ModelState['picks']): { dice: Dice } {
  const unexpected = (question: Question): never => {
    throw new Error(`想定していない抽選: ${JSON.stringify(question)}`)
  }
  const chance: Dice['chance'] = (question) => {
    if (question.kind === 'Identifies' || question.kind === 'GroupAdvances') return false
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

/** モデルのボスの番号 */
const BOSS = 4
/**
 * 実装とモデルの違いのため、比べられない monsterTurn か。違いは次のとおり
 * - モデルのドアは、マスを占めない。実装では、隣の部屋まで1ターン多くかかる
 * - 見失った相手は、モデルでは今の居場所へ、実装では最後に見た場所へ向かう（ADR 0002）
 * - 気づいていないボスは、モデルでは徘徊し、実装では目的の場所で待つ（REQ-243）
 * - ほかの組にふさがれた相手は、モデルではその場で待ち、実装では同じ近さのマスへ回り込む
 */
function isIncomparable({ game }: ModelState, { picks }: ModelState): boolean {
  const gapOf = (a: Position, b: Position) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))
  /** 近づくマスに、ほかの組がいる */
  const isBlocked = (position: Position) => {
    const gap = gapOf(position, game.position)
    return [...game.monsters.values()].some(
      (other) =>
        other.position.depth === position.depth &&
        gap > 1 &&
        gapOf(other.position, position) === 1 &&
        gapOf(other.position, game.position) < gap,
    )
  }
  const sideOf = (x: number) => (x === 0 ? 'Left' : 'Right')
  return [...game.monsters].some(([id, { position, mode, asleep, dazed }]) => {
    if (position.depth !== game.position.depth || asleep) return false
    const side = sideOf(position.x)
    if (mode.tag === 'Hostile') {
      return (!dazed && isBlocked(position)) || side !== sideOf(game.position.x)
    }
    if (id === BOSS) return true
    return sideOf(position.x + (picks.wanders.get(id)?.[0] ?? 0)) !== side
  })
}

/** まだ実装していない操作と、それを作る Issue */
const PLANNED: Record<number, string[]> = {}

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

/** モデルは、見た所の記録、最後に見た場所、怒り（REQ-241）、休憩で進んだ turn か、称号（REQ-256）を持たない */
function forgetUnmodeled(game: Game): Game {
  const floors = game.dungeon?.floors.map((floor) => ({
    ...floor,
    explored: floor.explored.map((row) => '0'.repeat(row.length)),
    monsters: floor.monsters.map(calm),
  }))
  const phase: Game['phase'] = game.phase.kind === 'MonsterPhase' ? { kind: 'MonsterPhase' } : game.phase
  const roster = game.roster.map((c) => ({ ...c, honored: false }))
  const party = { ...game.party, activeEffects: game.party.activeEffects.toSorted(bySpell) }
  return { ...game, phase, party, roster, dungeon: game.dungeon && { ...game.dungeon, floors: floors ?? [] } }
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

/** 床の品の番号と並び順は比べない */
const forgetItemIds = <T extends Pick<Game, 'dungeon'>>(game: T) => ({
  ...game,
  dungeon: game.dungeon && {
    ...game.dungeon,
    floors: game.dungeon.floors.map((floor) => ({
      ...floor,
      items: floor.items
        .map(({ x, y, item }) => ({ x, y, ...item, id: 0 }))
        .toSorted((a, b) => a.y - b.y || a.x - b.x),
    })),
  },
})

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
  const known = new Set([
    ...[...Object.keys(ACTIONS), ...Object.keys(RARE)],
    ...[...Object.values(PLANNED).flat(), ...MERGED],
  ])
  expect(steps.map(({ after }) => after.action).filter((action) => !known.has(action))).toEqual([])
  expect(
    Object.values(PLANNED)
      .flat()
      .filter((action) => action in ACTIONS),
  ).toEqual([])
})

/**
 * モデルでは独立した段階だが、実装では monsterTurn の続きとして一度に行う操作（REQ-278）。
 * 続く monsterTurn とともに比べず、tests/domain/campRaid.test.ts で確かめる
 */
const MERGED = ['ambushRound']

/** モデルにあるが、トレースに出てこない操作。tests/domain などの、ふつうのテストで確かめる */
const UNTRACED = [
  ...['rejectBuyItem', 'rejectRestAtInn', 'rejectEnterDungeon'],
  ...['healAtTemple', 'rejectPassFriendly', 'rejectWithoutAble'],
  ...['registerWarpOverMarker', 'registerWarpOverWarp', 'declineWarp'],
  ...['roundWithoutCommand', 'rejectTactic'],
  'rejectRangedAttack',
  ...['rejectPlaceMarker', 'rejectRemoveWarp'],
  ...['castMalorInCamp', 'rejectCastMalor'],
  // モデルではキャンプで、実装では戦闘中だけ唱える
  ...['castAbriel', 'rejectCastAbriel'],
]
/** 操作でない action。ほかの action を組み合わせるものと、開始の状態 */
const isHelper = (action: string) =>
  /(Step|^step)$|^init|^start(With|From)$/.test(action) ||
  ['commit', 'done', 'reject', 'monstersAct'].includes(action)

test('モデルの全ての操作が、比べているか、作る Issue か、トレースに出ないことが分かっている', () => {
  const source = readFileSync('docs/models/quint/spec.qnt', 'utf8')
  const all = [...source.matchAll(/^ {2}action (\w+)/gm)].flatMap(([, name]) => name ?? [])
  const known = new Set([
    ...[...Object.keys(ACTIONS), ...Object.values(PLANNED).flat()],
    ...[...Object.keys(RARE), ...UNTRACED, ...MERGED],
  ])
  expect(all.length).toBeGreaterThan(50)
  expect(all.filter((action) => !isHelper(action) && !known.has(action))).toEqual([])
  const traced = new Set(steps.map(({ after }) => after.action))
  expect(UNTRACED.filter((action) => traced.has(action))).toEqual([])
})

test('モデルが通る全ての状態を、不変条件の検査が正しいと認める', () => {
  const wrong = steps.flatMap(({ name, after }) =>
    findViolations(toGame(after.game), { rules, tables }).map((violation) => ({ name, ...violation })),
  )
  expect(wrong).toEqual([])
})

describe('モデルと同じ結果になる', () => {
  const covered = steps.flatMap((step) => {
    const act = ACTIONS[step.after.action] ?? RARE[step.after.action]
    if (PLAIN_ACTIONS[step.after.action]?.(step.before, step.after)) return []
    if (step.after.game.phase.tag === 'AmbushPhase') return []
    if (step.after.action === 'monsterTurn' && isIncomparable(step.before, step.after)) return []
    if (COMBAT_ACTIONS[step.after.action]?.(step.before, step.after)) return []
    return act ? [{ ...step, act }] : []
  })
  test('実装済みの操作は、どれもトレースに1回は出てくる', () => {
    const seen = new Set(covered.map(({ after }) => after.action))
    expect(Object.keys(ACTIONS).filter((action) => !seen.has(action))).toEqual([])
  })

  test('戦闘の、主な結果のどれも比べている', () => {
    const rounds = covered.filter(({ after }) => ['resolveRound', 'fleeFails'].includes(after.action))
    const count = (matches: (before: ModelState['game'], after: ModelState) => boolean) =>
      rounds.filter(({ before, after }) => matches(before.game, after)).length
    const isWounded = (before: ModelState['game'], after: ModelState) =>
      before.party.some((id) => woundOf(before, after, id) > 0)
    expect({
      strikes: count((before, after) => struckIn(before, after).length > 0),
      wounds: count(isWounded),
      victories: count((_, { game }) => game.mode.tag === 'Exploration'),
      wipes: count((_, { game }) => game.mode.tag === 'Town'),
      crowds: count(({ combat }) => combat.participants.length > 1),
      katinos: count((_, { picks }) => picks.tactic === 'CastKatino'),
    }).toEqual({
      strikes: expect.toSatisfy((n: number) => n >= 20) as number,
      wounds: expect.toSatisfy((n: number) => n >= 10) as number,
      victories: expect.toSatisfy((n: number) => n >= 5) as number,
      wipes: expect.toSatisfy((n: number) => n >= 5) as number,
      crowds: expect.toSatisfy((n: number) => n >= 5) as number,
      katinos: expect.toSatisfy((n: number) => n >= 1) as number,
    })
  })
  test('monsterTurn を、十分な回数だけ比べている', () => {
    const turns = covered.filter(({ after }) => after.action === 'monsterTurn')
    expect(turns.length).toBeGreaterThanOrEqual(40)
    // キャンプ中（REQ-277）
    expect(turns.filter(({ before }) => before.game.mode.tag === 'Camp').length).toBeGreaterThanOrEqual(5)
  })

  test.each(covered)('$name', async ({ before, after, act }) => {
    const { result, game } = await act(before, after)
    // 逃げられないことと、増援を待たせることは、実装では拒否にしない
    const isAccepted = after.action === 'fleeFails' || after.action === 'reinforcementWaits'
    const reason = isAccepted ? undefined : reasonOf(after)
    expect(result).toMatchObject(reason ? { type: 'Rejected', reason } : { type: 'Accepted' })
    if (after.action === 'newGame') {
      // モデルは名簿の人数を変えられないので、作りたての3人がいる。実装の名簿は空（REQ-165）
      expect(game).toMatchObject({ mode: 'Town', turn: after.game.turn, scenario: null, roster: [] })
      expect(after.game).toMatchObject({
        mode: { tag: 'Town' },
        party: [],
        scenario: { status: { tag: 'NoScenario' } },
      })
    } else if (after.action === 'acceptCommission') {
      // モデルの依頼の中身は、決まった品とイベントだけを持つ
      const expected = toGame(after.game)
      expect(game.scenario?.status).toBe(expected.scenario?.status)
      expect({ ...forgetUnmodeled(game), scenario: null }).toEqual({ ...expected, scenario: null })
    } else if (['monsterTurn', 'enterCamp', 'rejectEnterCamp'].includes(after.action)) {
      expect(forgetUnmodeled(game)).toEqual(forgetUnmodeled(withWalls(toGame(after.game))))
    } else if (after.action in COMBAT_ACTIONS) {
      const old = toGame(before.game)
      const isWon = after.action === 'resolveRound' && after.game.mode.tag === 'Exploration'
      const getsGold = isWon || hasNewEvent(before, after)
      expect(simplifyCombat(forgetUnmodeled(game), old, getsGold)).toEqual(
        simplifyCombat(toGame(after.game), old, getsGold),
      )
      if (isWon) expect(wealthOf(game)).toBeGreaterThan(wealthOf(old))
    } else if (after.action === 'changeClass') {
      expect(game).toEqual(ignoreClassChange(toGame(after.game), game, toGame(before.game)))
    } else if (after.action === 'rangedAttack') {
      const old = toGame(before.game)
      const monstersIn = ({ dungeon }: Game) =>
        dungeon?.floors.flatMap(({ monsters }) => monsters).length ?? 0
      const isWon = monstersIn(game) < monstersIn(old)
      const comparable = (g: Game) => countItems(simplifyCombat(forgetUnmodeled(g), old, isWon))
      expect(forgetItemIds(comparable(game))).toEqual(forgetItemIds(comparable(toGame(after.game))))
      if (isWon) expect(wealthOf(game)).toBeGreaterThan(wealthOf(old))
    } else if (['move', 'pickUpItem', 'passFriendly'].includes(after.action)) {
      const old = toGame(before.game)
      // モデルの罠は、toGame の地図にない。罠の傷を負った場合は、HP だけを比べない
      const isHurt = before.game.party.some((id) => woundOf(before.game, after, id) > 0)
      const unhurt = (g: Game) => (isHurt ? { ...g, roster: g.roster.map((c) => ({ ...c, hp: 0 })) } : g)
      const gained = (g: Game) => unhurt(hasNewEvent(before, after) ? ignoreGains(g, old) : g)
      const comparable = (g: Game) => forgetItemIds(countItems(gained(forgetUnmodeled(g))))
      expect(comparable(game)).toEqual(comparable(toGame(after.game)))
    } else if (['buyItem', 'placeMarker'].includes(after.action)) {
      expect(countItems(game)).toEqual(countItems(toGame(after.game)))
    } else {
      const old = toGame(before.game)
      const comparable = (g: Game) => (hasNewEvent(before, after) ? ignoreGains(g, old) : g)
      expect(comparable(forgetUnmodeled(game))).toEqual(comparable(toGame(after.game)))
    }
  })
})
