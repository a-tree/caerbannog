import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import type { GameEvent } from '../domain/turn.ts'
import { isResult, START, startsNextGroup, type Notice } from './combatNews.ts'
import { newsOf, repeatsHarmlessBreath } from './news.ts'

/**
 * 知らせを、どの行動と一緒に示すか。Own は、新しい行動か、ラウンドの終わりに起きたこと。
 * Lead は、直後の知らせと合わせて1つの行動になる。Outcome は、前の行動の結果。
 * Timed は、行動の間なら前の行動の結果で、ラウンドの終わりなら別に示す（毒での死亡、時間で解けた魅了など）
 */
type Role = 'Own' | 'Lead' | 'Outcome' | 'Timed'
const ROLES: Record<GameEvent['type'], Role> = {
  VoiceReturned: 'Own',
  MemberAttacked: 'Own',
  ShotHit: 'Own',
  ShotMissed: 'Own',
  WeaponSpent: 'Own',
  WeaponCoated: 'Outcome',
  FoePoisoned: 'Outcome',
  FoesSuccumbed: 'Own',
  MonsterAttacked: 'Own',
  TargetGone: 'Own',
  Breathed: 'Own',
  CalledHelp: 'Own',
  FoeRanAway: 'Own',
  GroupAdvanced: 'Own',
  AttackWarded: 'Own',
  FoeBeheaded: 'Outcome',
  Hid: 'Own',
  HideFailed: 'Own',
  TargetLost: 'Own',
  HiderSpotted: 'Own',
  Backstabbed: 'Lead',
  Covered: 'Lead',
  Dispelled: 'Own',
  SpellCast: 'Own',
  FoeSpellCast: 'Own',
  SpellInaudible: 'Outcome',
  SpellMissed: 'Own',
  AlreadyAsleep: 'Own',
  Lulled: 'Own',
  FoesRecovered: 'Own',
  BarrierRaised: 'Outcome',
  FoesFizzled: 'Outcome',
  ScreenHeld: 'Outcome',
  SpellFizzled: 'Outcome',
  BarrierGone: 'Timed',
  FoeDistracted: 'Own',
  FoeOutOfPower: 'Own',
  FoesFreed: 'Timed',
  PartyCharmed: 'Own',
  AllyGone: 'Own',
  ItemUsed: 'Own',
  ItemBroke: 'Outcome',
  BecameNinja: 'Outcome',
  MaxHpGained: 'Outcome',
  FoesHurt: 'Outcome',
  FoesAfflicted: 'Outcome',
  FoesExposed: 'Outcome',
  Summoned: 'Outcome',
  GateClosed: 'Own',
  SummonedFell: 'Own',
  SummonedLeft: 'Own',
  SummonedCast: 'Own',
  SummonedBreathed: 'Own',
  MonstersClashed: 'Own',
  MembersAcChanged: 'Outcome',
  Hastened: 'Outcome',
  Quickened: 'Outcome',
  Sharpened: 'Outcome',
  SharpenedBefore: 'Own',
  Healed: 'Outcome',
  Cured: 'Outcome',
  Revived: 'Outcome',
  RevivalFailed: 'Outcome',
  LevelSpent: 'Outcome',
  WishUnspoken: 'Own',
  FoesStripped: 'Outcome',
  FoesFelled: 'Outcome',
  FoesHushed: 'Outcome',
  ArmorPerfected: 'Outcome',
  DemonJoined: 'Outcome',
  BossArmored: 'Outcome',
  BossHealed: 'Outcome',
  MinionsRose: 'Outcome',
  GrewYounger: 'Outcome',
  Unbound: 'Outcome',
  SpellLasts: 'Outcome',
  MarkerPlaced: 'Own',
  EffectEnded: 'Own',
  FloorMapped: 'Own',
  Relocated: 'Own',
  SpellHurt: 'Outcome',
  Silenced: 'Outcome',
  HeartStopped: 'Outcome',
  SpellFailed: 'Outcome',
  ItemPickedUp: 'Own',
  ItemLeft: 'Own',
  KeyItemFound: 'Own',
  CollectionItemFound: 'Own',
  ConditionAchieved: 'Own',
  CurseDetected: 'Own',
  TrapSprung: 'Own',
  Hurt: 'Own',
  ArrowMissed: 'Own',
  Poisoned: 'Outcome',
  FellAsleep: 'Outcome',
  Paralyzed: 'Outcome',
  Petrified: 'Outcome',
  StillHeld: 'Own',
  HoldEnded: 'Own',
  OneTimeEventOccurred: 'Own',
  RepeatableEventOccurred: 'Own',
  WarpRegistered: 'Own',
  GoalFulfilled: 'Own',
  GoalIncomplete: 'Own',
  ScenarioCompleted: 'Own',
  AbrielUnlocked: 'Own',
  Died: 'Timed',
  PartyWiped: 'Own',
  Noticed: 'Own',
  WokeUp: 'Own',
  CombatStarted: 'Own',
  Ambushed: 'Own',
  LevelDrained: 'Outcome',
  LifeDrained: 'Outcome',
  Beheaded: 'Outcome',
  Reinforced: 'Own',
  Fled: 'Own',
  FleeFailed: 'Own',
  CombatWon: 'Own',
  AllFoesFled: 'Own',
  ChestLeft: 'Own',
  XpGained: 'Own',
  HiddenDoorFound: 'Own',
  TrapFound: 'Own',
  NothingFound: 'Own',
  DoorUnlocked: 'Own',
  UnlockFailed: 'Own',
  TrapDisarmed: 'Own',
  DisarmFailed: 'Own',
  ChestInspected: 'Own',
  InspectFailed: 'Own',
  MimicRevealed: 'Own',
  GoldFound: 'Own',
  ChestEmpty: 'Own',
  WeaponWielded: 'Own',
  CursedItemEquipped: 'Own',
  LeveledUp: 'Own',
  SpellLearned: 'Own',
  AttributeChanged: 'Outcome',
  DiedOfOldAge: 'Own',
  RoundEnded: 'Own',
}

/** 1つの行動 action の続きか。last はその最後の知らせ、hasEnded は、全員の行動が終わった後か */
function continues(
  action: readonly GameEvent[],
  last: GameEvent,
  event: GameEvent,
  hasEnded: boolean,
): boolean {
  if (startsNextGroup(action, event)) return false
  const role = ROLES[event.type]
  if (ROLES[last.type] === 'Lead' || role === 'Outcome' || repeatsHarmlessBreath(last, event)) return true
  return role === 'Timed' && !hasEnded
}

/**
 * 戦闘のラウンドで起きたことを、1つの行動とその結果ごとに分ける。全グループへのダメージは、さらにグループごとに分ける（REQ-253）。
 * 戦闘の結果と、抜けた先で起きたことは含まない。before は、ラウンドの前の状態。
 * 街に戻ると効果が消え、敵の名前が不確定名に戻るので、後の状態は使わない
 */
export function actionNotices(events: readonly GameEvent[], before: Game, tables: Tables): Notice[] {
  const end = events.findIndex((event) => isResult(event) || event.type === 'CombatStarted')
  const actions: GameEvent[][] = []
  let hasEnded = false
  for (const event of end < 0 ? events : events.slice(0, end)) {
    // 街に戻ってからの知らせ
    if (event.type === 'ScenarioCompleted' || event.type === 'AbrielUnlocked') continue
    if (event.type === 'RoundEnded') hasEnded = true
    const action = actions.at(-1)
    const last = action?.at(-1)
    if (action && last && continues(action, last, event, hasEnded)) action.push(event)
    else actions.push([event])
  }
  return actions
    .map((action) => ({ lines: newsOf(action, before, tables) }))
    .filter(({ lines }) => lines.length > 0)
}

/**
 * 不意を突かれたとき（REQ-276）の、戦闘の開始と、味方の行動できないラウンドで起きたこと。突かれていなければ空。
 * before は、操作の前の状態
 */
export function ambushNotices(events: readonly GameEvent[], before: Game, tables: Tables): Notice[] {
  const start = events.findIndex(({ type }) => type === 'Ambushed') + 1
  if (start === 0) return []
  return [
    { title: START, lines: newsOf(events.slice(0, start), before, tables) },
    ...actionNotices(events.slice(start), before, tables),
  ]
}
