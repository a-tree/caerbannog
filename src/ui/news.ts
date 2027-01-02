import type { Element } from '../generated/t09-monsters.ts'
import { definitionOf, itemName } from '../domain/equipment.ts'
import type { Game } from '../domain/game.ts'
import type {
  BarrierName,
  ClashOutcome,
  FleeFailure,
  Foe,
  FoeDamage,
  PoisonOutcome,
  SpellStatus,
} from '../domain/result.ts'
import { missingForGoal } from '../domain/scenario.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import { trapTextOf } from '../domain/traps.ts'
import type { GameEvent } from '../domain/turn.ts'
import { foeName } from './fight.ts'
import { fillIn } from './guildText.ts'
import { ATTRIBUTE_NAMES, classNameOf } from './labels.ts'
import { partName, warpName } from './scenarioText.ts'

// ダンジョンで起きたことの知らせ。game は起きた後の状態

export function newsOf(events: readonly GameEvent[], game: Game, tables: Tables): string[] {
  return events.flatMap((event, i) =>
    repeatsHarmlessBreath(events[i - 1], event) ? [] : (textOf(event, game, tables) ?? []),
  )
}

/** 誰も傷つけないブレスが、同じ種類の敵から続いたか。弱い敵の群れで、ほかの知らせが流れないように、1行にする */
export const repeatsHarmlessBreath = (before: GameEvent | undefined, event: GameEvent): boolean => {
  if (event.type === 'SummonedBreathed' && before?.type === 'SummonedBreathed')
    return isHarmless([...event.damages, ...before.damages])
  return (
    event.type === 'Breathed' &&
    before?.type === 'Breathed' &&
    event.damages.length + before.damages.length === 0 &&
    event.foe.monsterId === before.foe.monsterId &&
    event.foe.identified === before.foe.identified
  )
}
/** 誰も傷つかなかったか。空でも true */
export const isHarmless = (damages: readonly FoeDamage[]): boolean =>
  damages.every(({ amount }) => amount === 0)

/** 街に戻った知らせは1つの文につなげて出すので、省くもの。最後のラウンドの一打や呪文ずつと、罠の1人ずつのダメージ */
const IS_BLOW: Record<GameEvent['type'], boolean> = {
  RoundEnded: true,
  VoiceReturned: true,
  MemberAttacked: true,
  ShotHit: true,
  ShotMissed: true,
  FoePoisoned: true,
  FoesSuccumbed: true,
  WeaponSpent: true,
  MonsterAttacked: true,
  TargetGone: true,
  Breathed: true,
  CalledHelp: true,
  FoeRanAway: true,
  GroupAdvanced: true,
  AttackWarded: true,
  FoeBeheaded: true,
  Hid: true,
  HideFailed: true,
  TargetLost: true,
  HiderSpotted: true,
  Backstabbed: true,
  Covered: true,
  Dispelled: true,
  SpellCast: true,
  FoeSpellCast: true,
  SpellInaudible: true,
  SpellMissed: true,
  AlreadyAsleep: true,
  Lulled: true,
  FoesRecovered: true,
  BarrierRaised: true,
  FoesFizzled: true,
  ScreenHeld: true,
  SpellFizzled: true,
  BarrierGone: true,
  FoeDistracted: true,
  FoeOutOfPower: true,
  FoesFreed: true,
  PartyCharmed: true,
  AllyGone: true,
  ItemUsed: true,
  ItemBroke: false,
  BecameNinja: false,
  MaxHpGained: false,
  FoesHurt: true,
  FoesAfflicted: true,
  FoesExposed: true,
  Summoned: true,
  GateClosed: true,
  SummonedFell: true,
  SummonedLeft: true,
  SummonedCast: true,
  SummonedBreathed: true,
  MonstersClashed: true,
  MembersAcChanged: true,
  Hastened: true,
  Quickened: true,
  Sharpened: true,
  SharpenedBefore: true,
  Healed: true,
  Cured: true,
  Revived: false,
  RevivalFailed: false,
  LevelSpent: false,
  WishUnspoken: true,
  FoesStripped: true,
  FoesFelled: true,
  FoesHushed: true,
  ArmorPerfected: true,
  DemonJoined: true,
  BossArmored: true,
  BossHealed: true,
  MinionsRose: true,
  GrewYounger: false,
  Unbound: false,
  SpellLasts: true,
  MarkerPlaced: true,
  EffectEnded: true,
  FloorMapped: false,
  Relocated: false,
  SpellHurt: true,
  Silenced: true,
  HeartStopped: true,
  SpellFailed: true,
  ItemPickedUp: false,
  ItemLeft: false,
  KeyItemFound: false,
  CollectionItemFound: false,
  ConditionAchieved: false,
  CurseDetected: false,
  TrapSprung: false,
  Hurt: true,
  ArrowMissed: false,
  Poisoned: false,
  FellAsleep: false,
  Paralyzed: false,
  Petrified: false,
  StillHeld: false,
  HoldEnded: false,
  OneTimeEventOccurred: false,
  RepeatableEventOccurred: false,
  WarpRegistered: false,
  GoalFulfilled: false,
  GoalIncomplete: false,
  ScenarioCompleted: false,
  AbrielUnlocked: false,
  Died: false,
  PartyWiped: false,
  Noticed: false,
  WokeUp: false,
  CombatStarted: false,
  Ambushed: false,
  LevelDrained: false,
  LifeDrained: false,
  Beheaded: false,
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
  WeaponWielded: true,
  WeaponCoated: false,
  CursedItemEquipped: true,
  LeveledUp: false,
  SpellLearned: false,
  AttributeChanged: false,
  DiedOfOldAge: false,
}

/** 街に戻ったことを知らせる。移動画面のメッセージは消す */
export function tellHomecoming(
  events: readonly GameEvent[],
  game: Game,
  tables: Tables,
  to: { readonly onLog: (log: readonly string[]) => void; readonly onMessage: (text: string) => void },
): void {
  to.onLog([])
  to.onMessage(homecomingNews(events, game, tables).join('。'))
}

/** 街に戻ったときの知らせ。戻るきっかけになったことを先に、達成を後に並べる */
export function homecomingNews(events: readonly GameEvent[], game: Game, tables: Tables): string[] {
  const isResult = ({ type }: GameEvent) => type === 'ScenarioCompleted' || type === 'AbrielUnlocked'
  return [
    ...newsOf(
      events.filter((event) => !isResult(event) && !IS_BLOW[event.type]),
      game,
      tables,
    ),
    '街に戻りました',
    ...newsOf(events.filter(isResult), game, tables),
  ]
}

const FLEE_FAILURES: Record<FleeFailure, string> = {
  Unlucky: '逃げられなかった！',
  NoCell: '囲まれていて、逃げ場がない！',
  Held: 'トラバサミに挟まれていて、逃げられない！',
}

/** ブレスの名前。毒や石化は起こさず、どれもダメージだけを与える（REQ-203） */
const BREATHS: Record<Element, string> = {
  Fire: '炎のブレス',
  Cold: '冷気のブレス',
  Poison: '毒のブレス',
  LevelDrain: '死のブレス',
  Petrify: '石のブレス',
}

const AFFLICTIONS: Record<SpellStatus | 'Charmed' | 'Sapped', string> = {
  Asleep: 'を眠らせた',
  Silenced: 'を黙らせた',
  Paralyzed: 'を麻痺させた',
  Stunned: 'を石のように固まらせた',
  Dead: 'を倒した！',
  Distracted: 'の気を散らした',
  Charmed: 'を魅了した',
  Sapped: 'の魔力を奪った',
}

/** 魔法の壁と、呪文を妨げる場。順に、張られた、消えた */
const BARRIERS: Record<BarrierName, { readonly raised: string; readonly gone: string }> = {
  PartyScreen: { raised: '魔法の壁がパーティを包んだ', gone: 'パーティの魔法の壁が消えた' },
  FoeImmunity: { raised: '敵に、呪文が一切効かなくなった！', gone: '敵に、再び呪文が効くようになった' },
  FoeScreen: { raised: '魔法の壁が敵を包んだ', gone: '敵の魔法の壁が消えた' },
  PartyFizzle: {
    raised: '呪文を妨げる場がパーティを包んだ！',
    gone: 'パーティの周りの、呪文を妨げる場が消えた',
  },
  FoeFizzle: { raised: '呪文を妨げる場が敵を包んだ', gone: '敵の周りの、呪文を妨げる場が消えた' },
}
/** 移動画面で KATU をかけた結果 */
const CHARM_OUTCOMES = {
  Befriended: 'モンスターは友好的になった',
  Resisted: 'モンスターには効かなかった',
  Immune: 'この相手を手なずけることはできない',
  Already: 'モンスターは、もともと友好的だ',
} as const

/** 敵を毒にしようとした結果 */
const POISON_OUTCOMES: Record<PoisonOutcome, string> = {
  Poisoned: 'を毒にした',
  Resisted: 'は、毒を防いだ',
  Immune: 'には、毒がまったく効かない',
  Already: 'は、もう毒を受けている',
}

/** モンスターどうしの打撃で、相手に起きたこと */
const CLASH_OUTCOMES: Record<ClashOutcome, string> = {
  Killed: '。倒した！',
  Paralyzed: '。麻痺させた',
  Petrified: '。石に変えて倒した！',
  Beheaded: '。首をはねた！',
}

/** 使った品が壊れて残る、使い道のない品 */
const BROKEN_ITEM = 'broken-item'

function textOf(event: GameEvent, game: Game, tables: Tables): string | string[] | undefined {
  const nameOf = (id: number) => game.roster.find((c) => c.id === id)?.name ?? ''
  const spellName = (spell: string) => rowOf(tables.spellLearning.spells, spell).name
  const targetName = (foe: Foe | null) => (foe ? foeName(foe, game, tables) : '見えない何か')
  const summonedName = (monsterId: string) => `味方の${rowOf(tables.monsters.monsters, monsterId).name}`
  const itemOf = (definitionId: string) => definitionOf(definitionId, tables).name
  const missileName = (thrown: string | null) => (thrown === null ? '撃った弾' : `投げた${itemOf(thrown)}`)
  // ダメージは、1体か1人ごとに1行にする（docs/design/ui.md）
  const foeDamageLines = (name: string, damages: readonly FoeDamage[]) =>
    damages.map(({ amount, killed }) =>
      amount === 0
        ? `${name}には効かなかった`
        : `${name}に ${amount} のダメージ${killed ? '。倒した！' : ''}`,
    )
  const memberDamageLines = (damages: readonly { readonly character: number; readonly amount: number }[]) =>
    damages.map(({ character, amount }) => `${nameOf(character)}は ${amount} のダメージを受けた`)
  switch (event.type) {
    case 'ItemPickedUp': {
      const count = event.quantity > 1 ? ` × ${event.quantity} ` : ''
      return `${nameOf(event.character)}は${itemOf(event.definitionId)}${count}を拾った`
    }
    case 'ItemLeft':
      return `${itemOf(event.definitionId)}がある。持ち物が一杯で拾えない`
    case 'KeyItemFound':
      return `${partName(event.keyItem, game, tables)}を手に入れた`
    case 'CollectionItemFound': {
      const { name } = rowOf(tables.scenarioParts.collectionItems, event.definitionId)
      return `${name}を手に入れた（${event.taken}/${event.total}）`
    }
    case 'WeaponWielded':
      return event.definitionId === null
        ? `${nameOf(event.character)}は武器をはずし、素手になった`
        : `${nameOf(event.character)}は${itemOf(event.definitionId)}に持ち替えた`
    case 'CursedItemEquipped': {
      const owner = game.roster.find((c) => c.id === event.character)
      const entry = owner?.inventory.find(({ item }) => item.id === event.item)
      return entry && `${itemOf(entry.item.definitionId)}は呪われていた！ はずせない`
    }
    case 'CurseDetected':
    case 'Unbound': {
      const owner = game.roster.find((c) => c.id === event.character)
      const entry = owner?.inventory.find(({ item }) => item.id === event.item)
      const outcome = event.type === 'Unbound' ? 'が外れた' : 'は呪われている'
      return entry && `${itemName(entry.item, tables)}${outcome}`
    }
    case 'ConditionAchieved':
      return '必要なものが揃い、通れるようになった'
    case 'TrapSprung':
      return trapTextOf(event.trapType, tables).text
    case 'Hurt':
      return memberDamageLines(event.damages)
    case 'ArrowMissed':
      return `${nameOf(event.character)}には当たらなかった`
    case 'Poisoned':
      return `${nameOf(event.character)}は毒を受けた`
    case 'FellAsleep':
      return `${event.characters.map(nameOf).join('、')}は眠ってしまった`
    case 'Paralyzed':
      return `${event.characters.map(nameOf).join('、')}は麻痺した`
    case 'Petrified':
      return `${event.characters.map(nameOf).join('、')}は石になった`
    case 'StillHeld':
      return 'トラバサミに挟まれていて動けない'
    case 'HoldEnded':
      return 'トラバサミから抜け出した'
    case 'OneTimeEventOccurred': {
      const occurred = game.scenario?.events.find(({ id }) => id === event.event)
      return occurred && rowOf(tables.scenarioParts.events, occurred.definitionId).text
    }
    case 'RepeatableEventOccurred':
      return rowOf(tables.scenarioParts.repeatableEvents, event.definitionId).text
    case 'GoalFulfilled': {
      if (!game.scenario) return undefined
      const { definitionId, treasure } = game.scenario.goal
      const { goals, treasures } = tables.scenarioParts
      return [
        fillIn(rowOf(goals, definitionId).fulfilled, game.scenario.commission, tables),
        ...(treasure ? [`${rowOf(treasures, treasure.definitionId).name}を手に入れた`] : []),
      ]
    }
    case 'GoalIncomplete': {
      const missing = game.scenario ? missingForGoal(game.scenario) : []
      return `ここが目的の場所だが、まだ足りないものがある: ${missing.map((id) => partName(id, game, tables)).join('、')}`
    }
    case 'WarpRegistered':
      return `${warpName(event.warp, game, tables)}を登録した`
    case 'WokeUp':
      return `${nameOf(event.character)}は目を覚ました`
    case 'Noticed':
      return 'モンスターに気づかれた！'
    case 'HiddenDoorFound':
      return '隠しドアを見つけた'
    case 'TrapFound':
      return `${trapTextOf(event.trapType, tables).name}を見つけた`
    case 'NothingFound':
      return '何も見つからなかった'
    case 'DoorUnlocked':
      return `${nameOf(event.character)}は鍵を開けた`
    case 'UnlockFailed':
      return `${nameOf(event.character)}は鍵を開けられなかった`
    case 'TrapDisarmed':
      return `${nameOf(event.character)}は${trapTextOf(event.trapType, tables).name}を解除した`
    case 'DisarmFailed':
      return `${nameOf(event.character)}は罠の解除に失敗した`
    case 'ChestInspected':
      return event.trapType === null
        ? '宝箱に罠はかかっていない'
        : `宝箱の罠は、${trapTextOf(event.trapType, tables).name}だ`
    case 'InspectFailed':
      return `${nameOf(event.character)}には、罠があるか分からなかった`
    case 'MimicRevealed':
      return '宝箱は、モンスターが化けたものだった！'
    case 'GoldFound':
      return `お金を ${event.amount} 手に入れ、分け合った`
    case 'ChestEmpty':
      return '宝箱は空だった'
    // 画面で行動を区切るための境目
    case 'RoundEnded':
      return undefined
    case 'CombatStarted':
      return event.surprised ? 'モンスターの不意を突いた！' : 'モンスターとの戦闘になった！'
    case 'Ambushed':
      if (!event.inCamp) return '不意を突かれた！'
      return `キャンプを襲われ、不意を突かれた！${event.inCamp.isScattered ? ' 隊列が乱れた！' : ''}`
    case 'MemberAttacked': {
      const attack = `${nameOf(event.character)}は${foeName(event.foe, game, tables)}を攻撃した`
      if (event.hits === 0) return `${attack}が、当たらなかった`
      return `${attack}。${event.hits}回当たって ${event.damage} のダメージ${event.killed ? '。倒した！' : ''}`
    }
    case 'ShotHit': {
      const damage = `${event.damage} のダメージ${event.killed ? '。倒した！' : ''}`
      return `${nameOf(event.character)}の${missileName(event.thrown)}が${targetName(event.foe)}に当たり、${damage}`
    }
    case 'ShotMissed':
      return event.seen
        ? `${nameOf(event.character)}の${missileName(event.thrown)}は、モンスターに当たらなかった`
        : `${nameOf(event.character)}の${missileName(event.thrown)}は、何にも当たらなかった`
    case 'WeaponCoated':
      return `${nameOf(event.character)}の${itemOf(event.definitionId)}に毒を塗った`
    case 'FoePoisoned':
      return `${targetName(event.foe)}${POISON_OUTCOMES[event.outcome]}`
    case 'FoesSuccumbed':
      return `${event.foe ? (event.elsewhere ? '離れた所で、' : '') + targetName(event.foe) : 'どこかで、何か'}${event.count > 1 ? ` ${event.count} 体` : ''}が毒で倒れた！`
    case 'WeaponSpent': {
      const name = itemOf(event.definitionId)
      const holder = game.roster.find(({ id }) => id === event.character)
      const hasMore = holder?.inventory.some(({ item }) => item.definitionId === event.definitionId)
      const hint = hasMore ? `。残りの${name}は、装備し直せば投げられる` : ''
      return `${nameOf(event.character)}は${name}を投げ終え、素手になった${hint}`
    }
    case 'MonsterAttacked': {
      const attack = `${foeName(event.foe, game, tables)}は${nameOf(event.character)}を攻撃した`
      return event.hits === 0
        ? `${attack}が、当たらなかった`
        : `${attack}。${event.hits}回当たって ${event.damage} のダメージ`
    }
    case 'MonstersClashed': {
      const [attacker, target] = [event.attacker, event.target].map((foe, i) =>
        event.bySummoned === (i === 0) ? summonedName(foe.monsterId) : foeName(foe, game, tables),
      )
      const attack = `${attacker}は${target}を攻撃した`
      if (event.hits === 0) return `${attack}が、当たらなかった`
      const outcome = event.outcome === null ? '' : CLASH_OUTCOMES[event.outcome]
      return `${attack}。${event.hits}回当たって ${event.damage} のダメージ${outcome}`
    }
    case 'BarrierRaised':
      return BARRIERS[event.barrier].raised
    case 'BarrierGone':
      return BARRIERS[event.barrier].gone
    case 'FoesFizzled':
      return `呪文を妨げる場が${targetName(event.foe)}を包んだ`
    case 'ScreenHeld':
      return event.barrier === 'FoeImmunity' ? '今の敵に、呪文は一切効かない' : '魔法の壁が防いだ'
    case 'SpellFizzled':
      return '呪文は場に妨げられ、かき消えた'
    case 'FoeDistracted':
      return `${targetName(event.foe)}は気が散っていて、何もできなかった`
    case 'FoeOutOfPower':
      return `${targetName(event.foe)}は魔力が足りず、呪文を唱えられなかった`
    case 'FoesFreed':
      return `${targetName(event.foe)} ${event.count}体${event.from === 'Charmed' ? 'の魅了が解けた' : 'が気を取り直した'}`
    case 'PartyCharmed':
      return event.seen ? CHARM_OUTCOMES[event.outcome] : '見えない何かに当たった'
    case 'Summoned':
      return `${event.count}体の${rowOf(tables.monsters.monsters, event.monsterId).name}が現れ、味方についた！ 次のラウンドから戦う`
    case 'GateClosed':
      return `${nameOf(event.character)}は呼び出すのをやめた。もう味方のモンスターが来ている（MP も品も減らない）`
    case 'SummonedFell':
      return `${summonedName(event.monsterId)}は全滅した`
    case 'SummonedLeft':
      return `${summonedName(event.monsterId)}は去っていった`
    case 'SummonedCast':
      return `${summonedName(event.monsterId)}は ${spellName(event.spell)} を唱えた`
    case 'SummonedBreathed': {
      const breath = `${summonedName(event.monsterId)}は${BREATHS[event.element]}を吐いた`
      if (isHarmless(event.damages)) return `${breath}が、誰も傷つかなかった`
      return [`${breath}！`, ...foeDamageLines(foeName(event.foe, game, tables), event.damages)]
    }
    case 'Breathed': {
      const breath = `${foeName(event.foe, game, tables)}は${BREATHS[event.element]}を吐いた`
      if (event.damages.length === 0) return `${breath}が、誰も傷つかなかった`
      return [`${breath}！`, ...memberDamageLines(event.damages)]
    }
    case 'CalledHelp': {
      const call = `${foeName(event.foe, game, tables)}は仲間を呼んだ`
      return event.came ? `${call}。1体が加わった！` : `${call}が、何も来なかった`
    }
    case 'FoeRanAway':
      return `${foeName(event.foe, game, tables)}は逃げ出した`
    case 'GroupAdvanced':
      return `${foeName(event.foe, game, tables)}が前から ${event.groupNumber} 番目に出てきた`
    case 'AttackWarded':
      return `${foeName(event.foe, game, tables)}は${nameOf(event.character)}に近づけない`
    case 'LevelDrained':
      return `${nameOf(event.character)}は力を吸い取られ、レベルが ${event.level} に下がった`
    case 'LifeDrained':
      return `${nameOf(event.character)}は命を吸い尽くされた`
    case 'Beheaded':
      return `${nameOf(event.character)}は首をはねられた！`
    case 'FoeBeheaded':
      return `${nameOf(event.character)}は${targetName(event.foe)}の首をはねた！`
    case 'TargetGone':
      return `${nameOf(event.character)}の狙った敵は、もういなかった`
    case 'Hid':
      return `${nameOf(event.character)}は物陰に隠れた`
    case 'HideFailed':
      return `${nameOf(event.character)}は隠れられなかった`
    case 'TargetLost':
      return `${foeName(event.foe, game, tables)}は${nameOf(event.character)}を見失った`
    case 'HiderSpotted':
      return `隠れていた${nameOf(event.character)}が見つかった！`
    case 'Backstabbed':
      return `${nameOf(event.character)}は闇から襲いかかった！`
    case 'Covered':
      return `${nameOf(event.character)}は${nameOf(event.ally)}をかばった`
    case 'Dispelled': {
      const attempt = `${nameOf(event.character)}は${foeName(event.foe, game, tables)}に解呪を試みた`
      return event.count === 0 ? `${attempt}が、効かなかった` : `${attempt}。${event.count}体を消し去った！`
    }
    case 'SpellCast':
      return `${nameOf(event.character)}は ${spellName(event.spell)} を唱えた`
    case 'FoeSpellCast':
      return `${foeName(event.foe, game, tables)}は ${spellName(event.spell)} を唱えた`
    case 'AlreadyAsleep':
      return event.seen ? 'モンスターは、もう眠っている' : '見えない何かには効かなかった'
    case 'Lulled':
      return event.all ? 'モンスターは全員眠っている' : 'まだ眠っていないモンスターがいる'
    case 'FoesRecovered':
      return '弱まっていたモンスターが、元に戻った'
    case 'SpellMissed':
      return '何にも当たらなかった'
    case 'SpellInaudible':
      return '呪文は声にならなかった'
    case 'SpellFailed':
      return '何も起きなかった'
    case 'MarkerPlaced':
      return '目印を置いた'
    case 'SpellLasts':
      return '呪文の力がパーティを包んだ'
    case 'EffectEnded':
      return `${spellName(event.spell)} の効果が切れた`
    case 'FloorMapped':
      return 'この階の地図が頭に浮かんだ'
    case 'Relocated':
      return event.to === 'ReturnPoint' ? 'パーティは帰り道へ運ばれた' : 'パーティは別の場所へ飛んだ'
    case 'AllyGone':
      return `${nameOf(event.character)}は助けようとしたが、間に合わなかった`
    case 'ItemUsed':
      return `${nameOf(event.character)}は${itemOf(event.definitionId)}を使った`
    case 'ItemBroke': {
      const name = itemOf(event.definitionId)
      // 1回きりの品は、壊れるのが当たり前なので知らせない
      if (definitionOf(event.definitionId, tables).breaks?.chance === 100 && event.becomes === BROKEN_ITEM)
        return undefined
      return event.becomes === BROKEN_ITEM
        ? `${name}は壊れてしまった`
        : `${name}は力を失い、${itemOf(event.becomes)}になった`
    }
    case 'BecameNinja':
      return `${nameOf(event.character)}は${classNameOf('Ninja', tables)}になった！`
    case 'MaxHpGained':
      return `${nameOf(event.character)}の HP の上限が 1 増えた`
    case 'AttributeChanged':
      return `${nameOf(event.character)}の${ATTRIBUTE_NAMES[event.attribute]}が 1 ${event.change > 0 ? '増えた' : '減った'}`
    case 'FoesHurt': {
      const name = targetName(event.foe)
      // 状態だけが起きた。続く知らせで示す
      if (event.damages.length === 0) return undefined
      return isHarmless(event.damages) ? `${name}には効かなかった` : foeDamageLines(name, event.damages)
    }
    case 'FoesAfflicted': {
      const name = targetName(event.foe)
      return event.count === 0
        ? `${name}には効かなかった`
        : `${name} ${event.count}体${AFFLICTIONS[event.status]}`
    }
    case 'FoesExposed':
      return `${targetName(event.foe)}の守りが ${event.change} 弱まった`
    case 'MembersAcChanged': {
      const names = event.characters.map(nameOf).join('、')
      return `${names}の守りが ${Math.abs(event.change)} ${event.change < 0 ? '強まった' : '弱まった'}`
    }
    case 'Hastened':
      return `${event.characters.map(nameOf).join('、')}の打撃が ${event.attacks} 回増えた`
    case 'Quickened':
      return `${nameOf(event.character)}の動きが速くなった`
    case 'Sharpened':
      return `${nameOf(event.character)}の打撃が強まった（命中 +${event.hit}、ダメージ +${event.damage}）`
    case 'SharpenedBefore':
      return `${nameOf(event.character)}は巻物を使うのをやめた。${nameOf(event.ally)}の打撃は、もう強まっている（巻物は減らない）`
    case 'Healed':
      return `${nameOf(event.character)}の HP が ${event.amount} 回復した`
    case 'Cured':
      return `${nameOf(event.character)}は治った`
    case 'Revived':
      return `${nameOf(event.character)}は生き返った`
    case 'RevivalFailed':
      return event.status === 'Ashes'
        ? `蘇生に失敗し、${nameOf(event.character)}は灰になった`
        : `蘇生に失敗し、${nameOf(event.character)}は永遠に失われた`
    case 'LevelSpent':
      return `${nameOf(event.character)}は願いの代償に、レベルが ${event.level}、HP の上限が ${event.maxHp} に下がった`
    case 'WishUnspoken': {
      const reason = event.cause === 'LevelTooLow' ? 'もう捧げるレベルがない' : '叶えられる願いがなかった'
      return `${nameOf(event.character)}は願おうとしたが、${reason}（MP もレベルも減らない）`
    }
    case 'FoesHushed':
      return `${targetName(event.foe)}は、この戦いの間、声を失った`
    case 'FoesFelled':
      return `${targetName(event.foe)}は、この戦いの間、動けなくなった`
    case 'ArmorPerfected':
      return `全員の AC が ${event.armorClass} になった（もっと良い者はそのまま）`
    case 'DemonJoined':
      return `${foeName(event.foe, game, tables)}が呼び出され、敵に加わった！`
    case 'BossArmored':
      return `${foeName(event.foe, game, tables)}の AC が ${event.armorClass} になった`
    case 'BossHealed':
      return `${foeName(event.foe, game, tables)}の HP が ${event.amount} 回復した`
    case 'MinionsRose':
      return `${foeName(event.foe, game, tables)}が ${event.count} 体、呼び戻された！`
    case 'FoesStripped':
      return `${targetName(event.foe)}は、呪文を無効にする力を失った`
    case 'GrewYounger':
      return `${nameOf(event.character)}は ${event.years} 歳若返った`
    case 'SpellHurt':
      return memberDamageLines(event.damages)
    case 'Silenced':
      return `${event.characters.map(nameOf).join('、')}は声が出なくなった`
    case 'HeartStopped':
      return `${event.characters.map(nameOf).join('、')}の心臓が止まった！`
    case 'VoiceReturned':
      return `${nameOf(event.character)}は声が出るようになった`
    case 'Reinforced':
      return '別のモンスターが戦闘に加わった！'
    case 'Fled':
      return 'うまく逃げた'
    case 'FleeFailed':
      return FLEE_FAILURES[event.cause]
    case 'AllFoesFled':
      return '敵は全て逃げ去った'
    case 'CombatWon':
      return '戦闘に勝利した！'
    case 'ChestLeft':
      return `モンスターは、近くに宝箱を${event.count > 1 ? ` ${event.count} つ` : ''}残した`
    case 'XpGained':
      return `1人あたり ${event.amount} の経験値を得た`
    case 'Died':
      return `${nameOf(event.character)}は死亡した`
    case 'PartyWiped':
      return '全滅した……お金の半分を失った'
    case 'ScenarioCompleted':
      return '依頼を果たした！ 冒険者ギルドに報告しましょう'
    case 'AbrielUnlocked':
      return `${nameOf(event.character)}は ABRIEL を使えるようになった`
    // ダンジョンでは起きない
    case 'LeveledUp':
    case 'SpellLearned':
    case 'DiedOfOldAge':
      return undefined
  }
}

/** 残しておくメッセージの行数。画面に収まらない分は、遡って読む */
export const LOG_LINES = 1000
export const addLines = (log: readonly string[], lines: readonly string[]): readonly string[] =>
  [...log, ...lines].slice(-LOG_LINES)
/** 最後の行と同じなら、行は増やさない。新しい配列を返すので、遡って読んでいても最新の行に戻る */
export const addOnce = (log: readonly string[], line: string): readonly string[] =>
  log.at(-1) === line ? [...log] : addLines(log, [line])
