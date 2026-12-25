import { mapAreas } from './areas.ts'
import {
  canStep,
  doorAt,
  isSameCell,
  monsterAt,
  placeOf,
  STEPS,
  withFloor,
  type Cell,
  type FloorView,
} from './cells.ts'
import type { Game } from './game.ts'
import {
  canSee,
  changeMonsters,
  forget,
  giveUp,
  hasMember,
  isAwake,
  pursue,
  wake,
  type MonstersView,
} from './pursuit.ts'
import type { Context } from './result.ts'
import { rowOf, type Tables } from './tables.ts'

// 1ターンごとのモンスターの行動（REQ-74〜80, 164, 172）。順序は docs/adr/0002-game-state-transitions.md。
// 接触して戦闘に入ること（REQ-82）は Issue #10、退魔（REQ-149）は Issue #9 で足す

/** MASOPIC の効きにくい種類（REQ-80）。ほかに、ボスと透明な者 */
const KEEN_KINDS: ReadonlySet<string> = new Set(['Demon', 'Dragon'])

/** 今いる階のモンスターパーティを、並び順に1組ずつ行動させる */
export function actMonsters(game: Game, context: Context): Game {
  const { dungeon, floor } = placeOf(game)
  if (floor.monsters.length === 0) return game
  const areas = mapAreas(dungeon)
  const areaOf = (cell: Cell) => areas.at({ depth: floor.depth, ...cell })
  /** 区画の最後の空きマスに入らないか（REQ-164）。ドアなど、1マスだけの場所は数えない */
  const leavesRoom = (current: FloorView, from: Cell, to: Cell): boolean => {
    const area = areaOf(to)
    if (area === undefined || area === areaOf(from) || areas.kindOf[area] !== 'Area') return true
    const isVacant = (cell: Cell) => areaOf(cell) === area && !monsterAt(current, cell)
    return (
      current.terrain.flatMap((row, y) => Array.from(row, (_, x) => ({ x, y }))).filter(isVacant).length > 1
    )
  }
  const fighting = new Set(game.combat?.participants)
  let current = floor
  // 変わるのは自分だけなので、番が来るまで、初めと同じままでいる
  for (const before of floor.monsters) {
    const after = actOne(game, current, before, fighting.has(before.id), leavesRoom, context)
    current = { ...current, monsters: current.monsters.map((party) => (party === before ? after : party)) }
  }
  return { ...game, dungeon: withFloor(dungeon, current) }
}

type LeavesRoom = (floor: FloorView, from: Cell, to: Cell) => boolean

function actOne(
  game: Game,
  floor: FloorView,
  before: MonstersView,
  isFighting: boolean,
  leavesRoom: LeavesRoom,
  context: Context,
): MonstersView {
  const { dazed } = before
  const rested = { ...stir(before, context), dazed: false }
  // 目覚めた者は、次の turn から行動する（REQ-172）
  if (isFighting || dazed || before.mode === 'IdleAsleep' || !hasMember(before, isAwake)) return rested

  const { position } = placeOf(game)
  const isFree = (to: Cell) =>
    !isSameCell(to, position) &&
    !monsterAt(floor, to) &&
    canPass(floor, rested, to) &&
    leavesRoom(floor, rested, to)
  const canMove = hasMember(before, ({ status }) => status === 'Ok')
  const moved = canMove
    ? move(rested, floor, position, isFree, context)
    : { party: rested, approaches: false }
  return look(before, moved, canSee(floor, moved.party, position, context.rules), game, context)
}

/** 眠っている者の目覚め（REQ-172） */
function stir(party: MonstersView, { dice, rules: { wakePercent } }: Context): MonstersView {
  const question = { kind: 'MonsterWakes', monsterParty: party.id } as const
  if (party.mode === 'IdleAsleep') {
    if (!dice.chance(question, wakePercent.idleParty / 100)) return party
    return { ...changeMonsters(party, wake), mode: 'IdleWandering' }
  }
  if (!hasMember(party, (member) => !isAwake(member))) return party
  return changeMonsters(party, (member) =>
    !isAwake(member) && dice.chance(question, wakePercent.individual / 100) ? wake(member) : member,
  )
}

// --- 動く ----------------------------------------------------------------------

interface Moved {
  readonly party: MonstersView
  /** 最後に見た場所へ、1歩近づいたか */
  readonly approaches: boolean
}

function move(
  before: MonstersView,
  floor: FloorView,
  position: Cell,
  isFree: (to: Cell) => boolean,
  { dice, rules }: Context,
): Moved {
  const sees = before.mode === 'Hostile' && canSee(floor, before, position, rules)
  // 動いて見えなくなっても、ここで見た場所へ向かえるように、先に覚える
  const party = sees ? pursue(before, position) : before
  const { lastSeen } = party
  const route = lastSeen && findRoute(floor, party, lastSeen, isFree)
  if (route && (sees || route.leads)) {
    const moved = { ...party, ...route.next }
    const { approaches } = route
    return { party: isSameCell(moved, lastSeen) ? forget(moved) : moved, approaches }
  }
  if (sees) return { party, approaches: false }
  // 徘徊する。最後に見た場所に、着いたか、もう着けないなら、忘れる（REQ-77）
  const question = { kind: 'Wander', monsterParty: party.id } as const
  const { dx, dy } = dice.pick(question, Object.values(STEPS))
  const to = { x: party.x + dx, y: party.y + dy }
  return { party: { ...forget(party), ...(isFree(to) && to) }, approaches: false }
}

/** モンスターが、隣のマスへ通れるか。施錠か通行条件のあるドアは通れない */
function canPass(floor: FloorView, from: Cell, to: Cell): boolean {
  if (!canStep(floor, from, to)) return false
  const door = doorAt(floor, to)
  return !door || (!door.locked && door.conditionId === null)
}

interface Route {
  /** 次に動く隣のマス。ふさがれていれば undefined */
  readonly next: Cell | undefined
  /** target に着けるか。隣まで来て、そこに入れないなら false */
  readonly leads: boolean
  readonly approaches: boolean
}

/**
 * 歩いて target へ向かう道。なければ undefined。最短の道が複数あれば、まっすぐ向かう方を選ぶ。
 * ほかのモンスターにふさがれていたら、遠ざからない隣のマスへ回り込む
 */
function findRoute(
  floor: FloorView,
  from: Cell,
  target: Cell,
  isFree: (to: Cell) => boolean,
): Route | undefined {
  const steps = stepsTo(floor, target, from)
  const here = steps.get(keyOf(from))
  if (here === undefined || here === 0) return undefined
  const straight = ({ x, y }: Cell) => (x - target.x) ** 2 + (y - target.y) ** 2
  const nearest = (count: number) =>
    around(from)
      .filter((cell) => steps.get(keyOf(cell)) === count && isFree(cell))
      .sort((a, b) => straight(a) - straight(b))[0]
  const closer = nearest(here - 1)
  const approaches = closer !== undefined
  if (here === 1) return { next: closer, leads: approaches, approaches }
  return { next: closer ?? nearest(here), leads: true, approaches }
}

/** target まで歩くマスの数。from まで分かったら、それより遠くは調べない。ほかのモンスターは、いないものとする */
function stepsTo(floor: FloorView, target: Cell, from: Cell): ReadonlyMap<string, number> {
  const steps = new Map([[keyOf(target), 0]])
  let ring = [target]
  for (let count = 1; ring.length > 0 && !steps.has(keyOf(from)); count++) {
    const next: Cell[] = []
    for (const cell of ring) {
      for (const beside of around(cell)) {
        if (steps.has(keyOf(beside)) || !canPass(floor, cell, beside)) continue
        steps.set(keyOf(beside), count)
        next.push(beside)
      }
    }
    ring = next
  }
  return steps
}
const keyOf = ({ x, y }: Cell): string => `${x},${y}`
const around = ({ x, y }: Cell): Cell[] =>
  Object.values(STEPS).map(({ dx, dy }) => ({ x: x + dx, y: y + dy }))

// --- 見る ----------------------------------------------------------------------

/** 動いた後の、視認と見失い（REQ-75, 78〜80）。before は行動の前 */
function look(
  before: MonstersView,
  { party, approaches }: Moved,
  sees: boolean,
  game: Game,
  { dice, rules, tables }: Context,
): MonstersView {
  const { position } = placeOf(game)
  if (party.mode === 'Hostile') {
    if (sees) return pursue(party, position)
    // 最後に見た場所へ近づいている間は数えない。ふさがれている間は、いつまでも待たないように数える
    if (approaches) return party
    const lostSightTurns = party.lostSightTurns + 1
    return lostSightTurns >= rules.monster.lostSightTurns ? giveUp(party) : { ...party, lostSightTurns }
  }
  if (!sees || party.friendly) return party
  const percent = noticePercent(game, before, rules, tables)
  const notices =
    percent > 0 && dice.chance({ kind: 'MonsterNotices', monsterParty: party.id }, percent / 100)
  return notices ? pursue(party, position) : party
}

/** 気づく確率。SOPIC と MASOPIC で下がる */
function noticePercent(
  { party }: Game,
  monsters: MonstersView,
  { sight }: Context['rules'],
  tables: Tables,
): number {
  const has = (spell: string) => party.activeEffects.some((effect) => effect.spell === spell)
  const masopic = isKeen(monsters, tables) ? sight.masopicResistedPercent : 0
  return Math.min(
    sight.percent,
    has('sopic') ? sight.sopicPercent : sight.percent,
    has('masopic') ? masopic : sight.percent,
  )
}

/** MASOPIC が効きにくいか。ボスのいる組は常に、ほかは起きている者で決まる（REQ-80） */
const isKeen = ({ boss, groups }: MonstersView, { monsters }: Tables): boolean =>
  boss ||
  groups.some(({ monsterId, members }) => {
    const { invisible, kind } = rowOf(monsters.monsters, monsterId)
    return (invisible || KEEN_KINDS.has(kind)) && members.some(isAwake)
  })
