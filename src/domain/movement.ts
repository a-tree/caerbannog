import type { Position } from '../generated/save-data.ts'
import { mapAreas } from './areas.ts'
import { arrive, landingAt, travel, type Arrival } from './arrival.ts'
import {
  canStep,
  elevatorsAt,
  floorAt,
  isSameCell,
  monsterAt,
  placeOf,
  STEPS,
  withFloor,
  type Cell,
  type Direction,
  type DungeonView,
} from './cells.ts'
import { achieveHere, isAchieved, openDoor } from './conditions.ts'
import type { DeepReadonly, Game } from './game.ts'
import { decideFriendly } from './monsters.ts'
import { hasAbleMember, release } from './party.ts'
import { pickUp, takeItems } from './pickup.ts'
import { accept, reject, type Accepted, type Context, type GameEvent, type Rejected } from './result.ts'
import type { Tables } from './tables.ts'
import { vacanciesAt } from './vacancy.ts'
import { recordSeen, visibleMonsters } from './vision.ts'

// ダンジョンに入る、歩く、階を移る。着いたマスで起きることは arrival.ts。
// モンスターのいるマスへ入ろうとしたときは、先に combat.ts の meet で調べる

export type MovementCommand =
  /** pickUp は、m の移動なら false（REQ-38） */
  | { readonly type: 'Move'; readonly direction: Direction; readonly pickUp: boolean }
  | { readonly type: 'PickUp' }
  | { readonly type: 'UseStairs'; readonly direction: 'Up' | 'Down' }
  /** depth は行き先の階 */
  | { readonly type: 'RideElevator'; readonly depth: number }

// --- 入る ----------------------------------------------------------------------

/** 呼ぶ側が、街の入力待ちであることを確かめておく。着いたマスでは、罠もイベントも起きず、拾わない（REQ-166, 173） */
export function enterDungeon(game: Game, context: Context): Accepted | Rejected {
  if (!hasAbleMember(game)) return reject('NoAbleMember')
  // 報酬を受け取るまで、次の依頼も受けられない（REQ-17）
  if (game.scenario?.status === 'Completed') return reject('NotReported')
  if (game.scenario?.status !== 'Active') return reject('NoActiveCommission')
  if (!game.dungeon) throw new Error('進行中のシナリオの形状がない')
  const position = landingAt(game.dungeon, game.dungeon.entrance)
  const entered: Game = {
    ...game,
    dungeon: decideFriendly(game.dungeon, game, context),
    mode: 'Exploration',
    party: { ...game.party, position },
  }
  // 着いたのがエレベーターなら、条件が揃っていれば達成になる（REQ-167）
  const { game: arrived, events } = achieveHere(entered)
  return accept(recordSeen(arrived, context.tables), events)
}

// --- 歩く ----------------------------------------------------------------------

/** 呼ぶ側が、Exploration の入力待ちで、行動可能な者がいることを確かめておく。turn は呼ぶ側が進める */
export function executeMovement(game: Game, command: MovementCommand, context: Context): Arrival | Rejected {
  switch (command.type) {
    case 'Move':
      return move(game, command, context)
    case 'PickUp': {
      const result = pickUp(game, context)
      return result.type === 'Rejected' ? result : { ...result, next: 'Stay' }
    }
    case 'UseStairs':
      return takeStairs(game, command.direction, context)
    case 'RideElevator':
      return rideElevator(game, command.depth, context)
  }
}

function move(
  game: Game,
  { direction, pickUp: picksUp }: Extract<MovementCommand, { type: 'Move' }>,
  context: Context,
): Arrival | Rejected {
  const { position, floor } = placeOf(game)
  const { dx, dy } = STEPS[direction]
  const to = { depth: position.depth, x: position.x + dx, y: position.y + dy }
  if (!canStep(floor, position, to)) return reject('Blocked')
  if (monsterAt(floor, to)) return reject('Blocked')
  const opened = openDoor(game, to)
  if (opened.type === 'Rejected') return opened
  // 通れる方向のときだけ、turn を使う（REQ-40）。扉の条件は、入れないので達成しない
  if (game.party.heldTurns !== undefined) return struggle(game, game.party.heldTurns)

  const walked = walkTo(opened.game, to, picksUp, context)
  return { ...walked, events: [...opened.events, ...walked.events] }
}

function walkTo(game: Game, position: Position, picksUp: boolean, context: Context): Arrival {
  const moved = { ...game, party: { ...game.party, position } }
  const taken = picksUp ? takeItems(moved, context) : accept(moved)
  const arrived = arrive(taken.game, context)
  return { ...arrived, events: [...taken.events, ...arrived.events] }
}

/** 友好的なモンスターパーティを見逃し、位置を入れ替える（REQ-131） */
export function swapWith(game: Game, id: number, picksUp: boolean, context: Context): Arrival | Rejected {
  if (game.party.heldTurns !== undefined) return struggle(game, game.party.heldTurns)
  const { dungeon, position, floor } = placeOf(game)
  const other = floor.monsters.find((party) => party.id === id)
  if (!other) throw new Error(`入れ替わる相手の ${id} がいない`)
  const { x, y } = position
  const monsters = floor.monsters.map((party) => (party === other ? { ...party, x, y } : party))
  const swapped = withFloor(dungeon, { ...floor, monsters })
  if (vacanciesAt(mapAreas(swapped), floorAt(swapped, position.depth), position) === 0)
    return reject('NoRoom')
  return walkTo(
    { ...game, dungeon: swapped },
    { depth: position.depth, x: other.x, y: other.y },
    picksUp,
    context,
  )
}

/** トラバサミから抜け出そうとする（REQ-191） */
function struggle(game: Game, heldTurns: number): Arrival {
  const left = heldTurns - 1
  const result =
    left > 0
      ? accept({ ...game, party: { ...game.party, heldTurns: left } }, [{ type: 'StillHeld' }])
      : accept(release(game), [{ type: 'HoldEnded' }])
  return { ...result, next: 'Stay' }
}

// --- 階を移る ------------------------------------------------------------------

/** 条件は、階段のマスに着いたか、そこで品が揃ったときに達成になっている（REQ-167） */
function takeStairs(game: Game, direction: 'Up' | 'Down', context: Context): Arrival | Rejected {
  const { position, floor } = placeOf(game)
  const stairs = floor.stairs.find((s) => s.direction === direction && isSameCell(s, position))
  if (!stairs) return reject('NotOnStairs')
  if (!isAchieved(game, stairs.conditionId)) return reject('ConditionUnmet')
  // 地下1階の上り階段は、街へ出る（REQ-44）
  return stairs.to ? travel(game, stairs.to, context) : { ...accept(game), next: 'Town' }
}

function rideElevator(game: Game, depth: number, context: Context): Arrival | Rejected {
  const { dungeon, position } = placeOf(game)
  const elevators = elevatorsAt(dungeon, position)
  if (elevators.length === 0) return reject('NotOnElevator')
  const stop = elevators.flatMap(({ stops }) => stops).find((s) => s.position.depth === depth)
  if (!stop || depth === position.depth) return reject('NoSuchStop')
  return isAchieved(game, stop.conditionId) ? travel(game, stop.position, context) : reject('ConditionUnmet')
}

/** その方向の隣に、見えているモンスターがいるか。大文字の移動で、攻撃する前に止まるのに使う（REQ-36） */
export function facesMonster(game: Game, direction: Direction, tables: Tables): boolean {
  const { position, floor } = placeOf(game)
  const { dx, dy } = STEPS[direction]
  const monster = monsterAt(floor, { x: position.x + dx, y: position.y + dy })
  return monster !== undefined && visibleMonsters(game, tables).includes(monster.id)
}

/** その出来事で、大文字の移動を止めるか。REQ-36 の「罠やイベントが起きたとき」「仲間が死亡したとき」「効果が切れたとき」、拾った物のあるマス */
const STOPS_RUN: Record<GameEvent['type'], boolean> = {
  ItemPickedUp: true,
  ItemLeft: true,
  KeyItemFound: true,
  CollectionItemFound: true,
  ConditionAchieved: true,
  CurseDetected: true,
  TrapSprung: true,
  Hurt: true,
  ArrowMissed: true,
  Poisoned: true,
  FellAsleep: true,
  Paralyzed: true,
  Petrified: true,
  StillHeld: true,
  HoldEnded: true,
  OneTimeEventOccurred: true,
  RepeatableEventOccurred: true,
  WarpRegistered: true,
  GoalFulfilled: true,
  GoalIncomplete: true,
  ScenarioCompleted: true,
  AbrielUnlocked: true,
  Died: true,
  PartyWiped: true,
  Noticed: true,
  Summoned: true,
  GateClosed: true,
  SummonedFell: true,
  SummonedLeft: true,
  SummonedCast: true,
  SummonedBreathed: true,
  MonstersClashed: true,
  EffectEnded: true,
  WokeUp: false,
  VoiceReturned: false,
  RoundEnded: false,
  CombatStarted: true,
  Ambushed: true,
  // 移動中には起きない
  MemberAttacked: false,
  MonsterAttacked: false,
  TargetGone: false,
  Breathed: false,
  CalledHelp: false,
  FoeRanAway: false,
  GroupAdvanced: false,
  AttackWarded: false,
  LevelDrained: false,
  LifeDrained: false,
  Beheaded: false,
  FoeBeheaded: false,
  Hid: false,
  HideFailed: false,
  TargetLost: false,
  HiderSpotted: false,
  Backstabbed: false,
  Covered: false,
  Dispelled: false,
  SpellCast: false,
  FoeSpellCast: false,
  SpellInaudible: false,
  SpellMissed: false,
  AlreadyAsleep: false,
  Lulled: false,
  FoesRecovered: false,
  BarrierRaised: false,
  FoesFizzled: false,
  ScreenHeld: false,
  SpellFizzled: false,
  BarrierGone: false,
  FoeDistracted: false,
  FoeOutOfPower: false,
  FoesFreed: false,
  PartyCharmed: false,
  AllyGone: false,
  ItemUsed: false,
  ItemBroke: false,
  BecameNinja: false,
  MaxHpGained: false,
  FoesHurt: false,
  FoesAfflicted: false,
  FoesExposed: false,
  MembersAcChanged: false,
  Hastened: false,
  Quickened: false,
  Sharpened: false,
  SharpenedBefore: false,
  Healed: false,
  Cured: false,
  Revived: false,
  RevivalFailed: false,
  LevelSpent: false,
  WishUnspoken: false,
  FoesStripped: false,
  FoesFelled: false,
  FoesHushed: false,
  ArmorPerfected: false,
  DemonJoined: false,
  BossArmored: false,
  BossHealed: false,
  MinionsRose: false,
  GrewYounger: false,
  Unbound: false,
  SpellLasts: false,
  MarkerPlaced: false,
  FloorMapped: false,
  Relocated: false,
  SpellHurt: false,
  Silenced: false,
  HeartStopped: false,
  SpellFailed: false,
  Reinforced: false,
  Fled: false,
  FleeFailed: false,
  CombatWon: false,
  AllFoesFled: false,
  ChestLeft: false,
  XpGained: false,
  HiddenDoorFound: false,
  TrapFound: false,
  NothingFound: false,
  DoorUnlocked: false,
  UnlockFailed: false,
  TrapDisarmed: false,
  DisarmFailed: false,
  ChestInspected: false,
  InspectFailed: false,
  MimicRevealed: false,
  GoldFound: false,
  ChestEmpty: false,
  WeaponWielded: false,
  CursedItemEquipped: false,
  LeveledUp: false,
  ShotHit: false,
  ShotMissed: false,
  WeaponSpent: false,
  WeaponCoated: false,
  FoePoisoned: false,
  FoesSuccumbed: false,
  SpellLearned: false,
  AttributeChanged: false,
  DiedOfOldAge: false,
}

/** 大文字の移動を、この1歩で止めるか（REQ-36）。before は歩く前、after は次の入力を待つ状態 */
export function stopsRun(
  before: Game,
  { game: after, events }: Pick<Accepted, 'game' | 'events'>,
  tables: Tables,
): boolean {
  const { position } = after.party
  if (after.mode !== 'Exploration' || after.phase.kind !== 'Input' || !position) return true
  if (events.some(({ type }) => STOPS_RUN[type]) || (after.dungeon && hasLandmark(after.dungeon, position))) {
    return true
  }
  const known = visibleMonsters(before, tables)
  return visibleMonsters(after, tables).some((id) => !known.includes(id))
}

/** そのマスに、足を止める物があるか（REQ-36）。見つけていない罠は、教えないように数えない */
function hasLandmark(dungeon: DungeonView, position: DeepReadonly<Position>): boolean {
  const floor = floorAt(dungeon, position.depth)
  const things: readonly Cell[] = [
    ...floor.doors,
    ...floor.stairs,
    ...floor.items,
    ...floor.keyItems,
    ...floor.collectionItems,
    ...floor.oneTimeEvents,
    ...floor.repeatableEvents,
    ...floor.chests.filter(({ opened }) => !opened),
    ...floor.traps.filter(({ state }) => state === 'Discovered'),
    ...dungeon.markers.filter(({ depth }) => depth === position.depth),
  ]
  return things.some((thing) => isSameCell(thing, position)) || elevatorsAt(dungeon, position).length > 0
}
