import { mapAreas } from './areas.ts'
import { isSameCell, monsterAt, placeOf, STEPS, withFloor, type Cell, type FloorView } from './cells.ts'
import type { Game } from './game.ts'
import { ableMembers } from './party.ts'
import {
  canSee,
  changeMonsters,
  fadeHindrance,
  fizzleFor,
  forget,
  giveUp,
  hasMember,
  isAwake,
  pursue,
  wake,
  weakenFor,
  type MonstersView,
  type MonsterView,
} from './pursuit.ts'
import { canEngage, startCombat } from './engagement.ts'
import { unfreezeGroup } from './recovery.ts'
import { isRepelled } from './repel.ts'
import { accept, type Accepted, type Context, type GameEvent } from './result.ts'
import { around, canPass, keyOf, stepsTo } from './route.ts'
import { rowOf, type Tables } from './tables.ts'
import { vacanciesAt } from './vacancy.ts'
import { distance, visibleMonsters } from './vision.ts'

// 1ターンごとのモンスターの行動（REQ-74〜80, 164, 172）。順序は docs/adr/0002-game-state-transitions.md。
// 退魔（REQ-149）の相手の見分け方は repel.ts

/** MASOPIC の効きにくい種類（REQ-80）。ほかに、ボスと透明な者 */
const KEEN_KINDS: ReadonlySet<string> = new Set(['Demon', 'Dragon'])

/**
 * 今いる階のモンスターパーティを、並び順に1組ずつ行動させる。戦闘が始まっても、残りの組は行動を続ける。
 * rested は、休憩で進んだ turn か
 */
export function actMonsters(game: Game, rested: boolean, context: Context): Accepted {
  const { dungeon, floor } = placeOf(game)
  if (floor.monsters.length === 0) return accept(game)
  const areas = mapAreas(dungeon)
  const noticeDistance = noticeDistanceOf(game, rested, context)
  const areaOf = (cell: Cell) => areas.at({ depth: floor.depth, ...cell })
  /** 区画の最後の空きマスに入らないか（REQ-164） */
  const leavesRoom = (current: FloorView, from: Cell, to: Cell): boolean =>
    areaOf(to) === areaOf(from) || (vacanciesAt(areas, current, to) ?? 2) > 1
  let current = game
  const events: GameEvent[] = []
  for (const { id } of floor.monsters) {
    const place = placeOf(current)
    const before = place.floor.monsters.find((party) => party.id === id)
    if (!before) continue
    const after = actOne(current, place.floor, before, { leavesRoom, noticeDistance }, context)
    const monsters = place.floor.monsters.map((party) => (party === before ? after.party : party))
    current = { ...current, dungeon: withFloor(place.dungeon, { ...place.floor, monsters }) }
    if (hasRecovered(before, after.party) && visibleMonsters(current, context.tables).includes(id))
      events.push({ type: 'FoesRecovered' })
    if (!after.attacks) continue
    const started = startCombat(current, id, false, context)
    current = started.game
    events.push(...started.events)
  }
  return accept(current, events)
}

/** どの組にも共通の、この turn の決まり */
interface Limits {
  readonly leavesRoom: (floor: FloorView, from: Cell, to: Cell) => boolean
  /** パーティに気づく距離 */
  readonly noticeDistance: number
}

interface Acted {
  readonly party: MonstersView
  /** パーティのマスへ入ろうとしたか（REQ-82） */
  readonly attacks: boolean
}

function actOne(
  game: Game,
  floor: FloorView,
  before: MonstersView,
  { leavesRoom, noticeDistance }: Limits,
  context: Context,
): Acted {
  const { dazed } = before
  const isFighting = game.combat?.participants.includes(before.id)
  const stirred = unfreeze(game, stir(isFighting ? before : recover(before), context), context)
  // 戦っている者の声は、ラウンドの終わりに判定してある（REQ-207）
  const ready = { ...(isFighting ? stirred : regainVoice(stirred, context)), dazed: false }
  // 目覚めた者は、次の turn から行動する（REQ-172）
  if (isFighting || dazed || before.mode === 'IdleAsleep' || !hasMember(before, isAwake)) {
    return { party: ready, attacks: false }
  }
  const { position } = placeOf(game)
  // キャンプ中でも襲う（REQ-278）
  if (game.mode !== 'Combat' && canEngage(game, before, context.tables))
    return { party: ready, attacks: true }
  const repelled = isRepelled(game, before, context.tables)
  // ボスは、目的の場所で待つ（REQ-243）
  const { goalAt } = placeOf(game).dungeon
  const home = before.boss && goalAt.depth === floor.depth ? goalAt : undefined
  const canMove = hasMember(before, ({ status }) => status === 'Ok')
  const steps = canMove ? stepsThisTurn(game, before, context) : 0
  // 遅い者が進まない turn も、向かっている途中なら、見失ったターンに数えない（REQ-78）
  const pauses = canMove && steps === 0 && !repelled && ready.lastSeen !== undefined
  let moved: Moved = { party: ready, approaches: pauses }
  for (let step = 0; step < steps; step++) {
    const { party } = moved
    const here = withParty(floor, party)
    // 速い者は、隣まで来た後の1歩で、パーティのマスへ入ろうとする
    if (step > 0 && game.mode !== 'Combat' && canEngage(game, party, context.tables))
      return { party, attacks: true }
    const isFree = (to: Cell) =>
      !isSameCell(to, position) &&
      !monsterAt(here, to) &&
      canPass(here, party, to) &&
      leavesRoom(here, party, to) &&
      !(repelled && isCloser(here, party, to, position))
    const next = move(party, here, position, { isFree, repelled, home }, context)
    moved = { party: next.party, approaches: moved.approaches || next.approaches }
  }
  const isNear = before.mode === 'Hostile' || distance(moved.party, position) <= noticeDistance
  const sees = isNear && canSee(floor, moved.party, position, context.rules)
  return { party: look(before, moved, sees, game, context), attacks: false }
}

/** 階にいる組を、動いた後の party に替える */
const withParty = (floor: FloorView, party: MonstersView): FloorView => ({
  ...floor,
  monsters: floor.monsters.map((other) => (other.id === party.id ? party : other)),
})

/**
 * この turn に動くマスの数（REQ-268）。組は、生きている者のうち最も遅い者に合わせる。
 * 端数は turn の番号で割り振るので、覚えておくものはない。組の ID を足して、動く turn を組ごとにずらす
 */
function stepsThisTurn(
  { turn }: Pick<Game, 'turn'>,
  { id, groups }: MonstersView,
  { rules, tables }: Pick<Context, 'rules' | 'tables'>,
): number {
  const percents = groups
    .filter(({ members }) => members.some(({ hp }) => hp > 0))
    .map(({ monsterId }) => rules.monster.speedPercent[rowOf(tables.monsters.monsters, monsterId).speed])
  const percent = Math.min(...percents)
  const walked = (turns: number) => Math.floor((turns * percent) / 100)
  return walked(turn + id + 1) - walked(turn + id)
}

const isAsleep = ({ status }: MonsterView): boolean => status === 'Asleep'

/** 眠っている者の目覚め（REQ-172） */
function stir(party: MonstersView, { dice, rules: { wakePercent } }: Context): MonstersView {
  const question = { kind: 'MonsterWakes', monsterParty: party.id } as const
  if (party.mode === 'IdleAsleep') {
    if (!dice.chance(question, wakePercent.idleParty / 100)) return party
    return { ...changeMonsters(party, wake), mode: 'IdleWandering' }
  }
  if (!hasMember(party, isAsleep)) return party
  return changeMonsters(party, (member) =>
    isAsleep(member) && dice.chance(question, wakePercent.individual / 100) ? wake(member) : member,
  )
}

/** 移動画面でかけた弱体化と妨害が、1ターン分だけ薄れる（REQ-209, 229） */
function recover(party: MonstersView): MonstersView {
  const isHindered = hasMember(party, ({ distracted, sapped }) => Boolean(distracted ?? sapped))
  if (!isHindered && !party.groups.some(({ weakened, fizzled }) => weakened ?? fizzled)) return party
  const groups = party.groups.map((group) => {
    const { weakened, fizzled } = group
    const stronger = weakened ? weakenFor(group, weakened.change, weakened.remainingTurns - 1) : group
    return fizzled ? fizzleFor(stronger, fizzled.strength, fizzled.remainingTurns - 1) : stronger
  })
  return changeMonsters({ ...party, groups }, fadeHindrance)
}

const hasRecovered = (before: MonstersView, after: MonstersView): boolean =>
  before.groups.some(({ weakened, fizzled, members }, i) => {
    const group = after.groups[i]
    const isFreed = members.some(({ distracted, sapped }, j) => {
      const member = group?.members[j]
      return (distracted && !member?.distracted) || (sapped && !member?.sapped)
    })
    return isFreed || (weakened && !group?.weakened) || (fizzled && !group?.fizzled)
  })

/** 麻痺が、レベルに応じた確率で解ける。願いで行動不能にしたグループは、戦闘の間は解けない（REQ-234） */
function unfreeze({ combat }: Game, party: MonstersView, context: Context): MonstersView {
  if (!hasMember(party, ({ status }) => status === 'Paralyzed')) return party
  const isFelled = (index: number) =>
    combat?.line.some((e) => e.monsterParty === party.id && e.group === index && e.felled) ?? false
  return {
    ...party,
    groups: party.groups.map((group, i) => (isFelled(i) ? group : unfreezeGroup(group, party.id, context))),
  }
}

/** 沈黙している者の声が、確率で戻る（REQ-207） */
function regainVoice(party: MonstersView, { dice, rules: { wakePercent } }: Context): MonstersView {
  if (!hasMember(party, ({ silenced }) => silenced)) return party
  const question = { kind: 'VoiceReturnsToFoe', monsterParty: party.id } as const
  return changeMonsters(party, (member) =>
    member.silenced && dice.chance(question, wakePercent.voice / 100)
      ? { ...member, silenced: false }
      : member,
  )
}

// --- 動く ----------------------------------------------------------------------

interface Moved {
  readonly party: MonstersView
  /** 最後に見た場所へ、1歩近づいたか */
  readonly approaches: boolean
}

/** from より to の方が、target まで歩く道が短いか。道がなければ false */
function isCloser(floor: FloorView, from: Cell, to: Cell, target: Cell): boolean {
  const steps = stepsTo(floor, target, (_, found) => found.has(keyOf(from)))
  // from に着くまでに見つからないマスは、from より近くない
  return (steps.get(keyOf(to)) ?? Infinity) < (steps.get(keyOf(from)) ?? Infinity)
}

/** 動ける所。repelled なら、退魔でパーティに近づけない（REQ-149） */
interface Reach {
  readonly isFree: (to: Cell) => boolean
  readonly repelled: boolean
  /** ボスが待つマス。ボスでなければ undefined */
  readonly home: Cell | undefined
}

function move(
  before: MonstersView,
  floor: FloorView,
  position: Cell,
  { isFree, repelled, home }: Reach,
  { dice, rules }: Context,
): Moved {
  const sees = before.mode === 'Hostile' && canSee(floor, before, position, rules)
  // 動いて見えなくなっても、ここで見た場所へ向かえるように、先に覚える
  const party = sees ? pursue(before, position) : before
  // 近づけない者は、回り込もうとせずに待つ
  if (sees && repelled) return { party, approaches: false }
  const { lastSeen } = party
  const route = lastSeen && findRoute(floor, party, lastSeen, isFree)
  if (route && (sees || route.leads)) {
    const moved = { ...party, ...route.next }
    const { approaches } = route
    return { party: isSameCell(moved, lastSeen) ? forget(moved) : moved, approaches }
  }
  if (sees) return { party, approaches: false }
  if (party.boss && party.mode !== 'Hostile') {
    const next = home && findRoute(floor, party, home, isFree)?.next
    return { party: { ...party, ...next }, approaches: false }
  }
  // 徘徊する。最後に見た場所に、着いたか、もう着けないなら、忘れる（REQ-77）
  const question = { kind: 'Wander', monsterParty: party.id } as const
  const { dx, dy } = dice.pick(question, Object.values(STEPS))
  const to = { x: party.x + dx, y: party.y + dy }
  return { party: { ...forget(party), ...(isFree(to) && to) }, approaches: false }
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
  const steps = stepsTo(floor, target, (_, found) => found.has(keyOf(from)))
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

/** 気づく距離。休憩した turn は、祈りで縮む（REQ-147） */
function noticeDistanceOf(game: Game, rested: boolean, { rules: { sight }, tables }: Context): number {
  const { classes, noticeDistancePercent } = tables.priesthood.prayer
  const prays = rested && ableMembers(game).some((member) => classes.includes(member.class))
  return prays ? Math.floor((sight.distance * noticeDistancePercent) / 100) : sight.distance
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
