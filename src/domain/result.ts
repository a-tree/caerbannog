import type { Element } from '../generated/t09-monsters.ts'
import type { Rules } from '../generated/rules.ts'
import type { Attributes, Dungeon, Scenario } from '../generated/save-data.ts'
import type { Dice } from './dice.ts'
import type { DeepReadonly, Game } from './game.ts'
import type { Tables } from './tables.ts'

/** 拒否の理由。モデルにもある理由は、名前を docs/models/quint/types.qnt の Reason に揃える */
export type Reason =
  | 'WrongMode'
  | 'Busy'
  | 'NoAbleMember'
  | 'NeedsConfirmation'
  | 'BrokenFile'
  | 'DownloadFailed'
  | 'PartyFull'
  | 'AlreadyInParty'
  | 'NotOk'
  | 'NoGold'
  | 'NoRoom'
  | 'NotTreatable'
  | 'Blocked'
  | 'ConditionUnmet'
  | 'NoActiveCommission'
  | 'NotReported'
  // 冒険者ギルド。モデルでは guild.qnt の Reason
  | 'CommissionAccepted'
  | 'NotOnBoard'
  | 'NothingToReport'
  | 'NotCompleted'
  | 'NobodyInParty'
  | 'RewardUndecided'
  | 'InvalidReceiver'
  | 'NothingToPick'
  | 'NotOnStairs'
  | 'SeenByHostile'
  | 'NothingToRemove'
  | 'NoDestination'
  | 'AlreadyPlaced'
  | 'WarpSlotsFull'
  // ここから下は、モデルが扱わないもの
  | 'NoCharacter'
  | 'NotInParty'
  | 'InParty'
  | 'AlignmentConflict'
  | 'InvalidName'
  | 'NameTaken'
  | 'RosterFull'
  | 'InvalidAllocation'
  | 'ClassUnavailable'
  | 'SameClass'
  | 'NoItem'
  | 'NotSold'
  | 'OutOfStock'
  | 'InvalidQuantity'
  | 'Stuck'
  | 'CurseNotKnown'
  | 'AlreadyEquipped'
  | 'NotEquipped'
  | 'NotEquippable'
  | 'WrongClass'
  | 'NotWeapon'
  | 'Equipped'
  | 'SameCharacter'
  | 'InvalidWeeks'
  | 'DoorLocked'
  | 'NotOnElevator'
  | 'NoSuchStop'
  | 'CannotUnlock'
  | 'NotLocked'
  | 'NoTrap'
  | 'NoChest'
  | 'TrapKnown'
  | 'InvalidOrder'
  | 'CommandMissing'
  | 'OutOfReachFromBack'
  | 'OutOfReach'
  | 'NoAmmo'
  | 'NoLauncher'
  | 'NoTarget'
  | 'AlreadyHidden'
  | 'NotHidden'
  | 'StillHidden'
  | 'NotInFront'
  | 'AllyDead'
  | 'NotRevivable'
  | 'NoBoon'
  | 'AttributesAtMax'
  | 'TooYoung'
  | 'NotStuck'
  | 'NoWish'
  | 'LevelTooLow'
  | 'SpellUnknown'
  | 'NoPoints'
  | 'Silenced'
  | 'NotUsableHere'
  | 'TooSudden'
  | 'AlreadySummoned'
  | 'AlreadySharpened'
  | 'NoWeaponToCoat'
  | 'AlreadyCoated'
  | 'NotUsable'
  | 'ItemNotUsableHere'
  | 'OnDoor'
  | 'UnsafeDestination'
  | 'DestinationBlocked'

/** 画面の表示に使う記録。読み飛ばしても状態は変わらない */
/** 逃げられなかった理由。抽選に外れた、逃げるマスがない、トラバサミに挟まれている（REQ-87, 88） */
export type FleeFailure = 'Unlucky' | 'NoCell' | 'Held'

export type GameEvent =
  | { readonly type: 'WokeUp'; readonly character: number }
  /** 見えているモンスターに気づかれた（REQ-75） */
  | { readonly type: 'Noticed' }
  /** 呪われて外せなくなった（REQ-119） */
  | { readonly type: 'CursedItemEquipped'; readonly character: number; readonly item: number }
  /** 移動画面で武器を持ち替えた。素手になったなら definitionId は null（REQ-266） */
  | { readonly type: 'WeaponWielded'; readonly character: number; readonly definitionId: string | null }
  /** BISHOP が、確認した者か拾った者（character）の品の呪いを見分けた（REQ-118） */
  | { readonly type: 'CurseDetected'; readonly character: number; readonly item: number }
  // 宿屋で起きた順に並ぶ
  | { readonly type: 'LeveledUp'; readonly character: number; readonly level: number }
  | { readonly type: 'SpellLearned'; readonly character: number; readonly spell: string }
  | {
      readonly type: 'AttributeChanged'
      readonly character: number
      readonly attribute: keyof Attributes
      readonly change: 1 | -1
    }
  | { readonly type: 'DiedOfOldAge'; readonly character: number }
  // 着いたマスで起きた順に並ぶ
  | {
      readonly type: 'ItemPickedUp'
      readonly character: number
      readonly definitionId: string
      readonly quantity: number
    }
  /** 全員の持ち物が一杯で、床に残した（REQ-41） */
  | { readonly type: 'ItemLeft'; readonly definitionId: string }
  | { readonly type: 'KeyItemFound'; readonly keyItem: string }
  /** 収集品が専用枠に入った（REQ-291）。taken は、集める total 個のうち、これまでに手に入れた数 */
  | {
      readonly type: 'CollectionItemFound'
      readonly definitionId: string
      readonly taken: number
      readonly total: number
    }
  /** 通行条件が達成になった（REQ-167） */
  | { readonly type: 'ConditionAchieved'; readonly condition: string }
  | { readonly type: 'TrapSprung'; readonly trapType: string }
  // 床と宝箱の罠の結果
  | {
      readonly type: 'Hurt'
      readonly damages: readonly { readonly character: number; readonly amount: number }[]
    }
  | { readonly type: 'ArrowMissed'; readonly character: number }
  | { readonly type: 'Poisoned'; readonly character: number }
  | { readonly type: 'FellAsleep'; readonly characters: readonly number[] }
  | { readonly type: 'Paralyzed'; readonly characters: readonly number[] }
  | { readonly type: 'Petrified'; readonly characters: readonly number[] }
  /** トラバサミで動けなかった（REQ-191） */
  | { readonly type: 'StillHeld' }
  | { readonly type: 'HoldEnded' }
  /** イベントA（REQ-104） */
  | { readonly type: 'OneTimeEventOccurred'; readonly event: string }
  /** イベントB（REQ-105） */
  | { readonly type: 'RepeatableEventOccurred'; readonly definitionId: string }
  | { readonly type: 'WarpRegistered'; readonly warp: string }
  /** 目的の場所に着くか、ボスか標的を倒すか、収集品が揃って、目的を果たした（REQ-187, 244, 291, 310） */
  | { readonly type: 'GoalFulfilled' }
  /** 目的の場所に着いたが、必要なものが揃っていない */
  | { readonly type: 'GoalIncomplete' }
  // 探索（REQ-53, 57〜60）
  | { readonly type: 'HiddenDoorFound' }
  | { readonly type: 'TrapFound'; readonly trapType: string }
  | { readonly type: 'NothingFound' }
  | { readonly type: 'DoorUnlocked'; readonly character: number }
  | { readonly type: 'UnlockFailed'; readonly character: number }
  | { readonly type: 'TrapDisarmed'; readonly character: number; readonly trapType: string }
  /** 作動したら、続けて TrapSprung が並ぶ */
  | { readonly type: 'DisarmFailed'; readonly character: number }
  // 宝箱（REQ-61, 192）
  /** trapType が null なら、罠がないと分かった */
  | { readonly type: 'ChestInspected'; readonly character: number; readonly trapType: string | null }
  | { readonly type: 'InspectFailed'; readonly character: number }
  /** 宝箱に化けたモンスターが、正体を現した。不意を突かれたなら、続けて CombatStarted と Ambushed が並ぶ（REQ-275, 276） */
  | { readonly type: 'MimicRevealed' }
  | { readonly type: 'GoldFound'; readonly amount: number }
  | { readonly type: 'ChestEmpty' }
  // 射撃と投擲（REQ-63）。thrown は投げた武器で、弾を撃ったなら null。見えない相手なら foe は null
  | {
      readonly type: 'ShotHit'
      readonly character: number
      readonly thrown: string | null
      readonly foe: Foe | null
      readonly damage: number
      readonly killed: boolean
    }
  /** seen は、見えている相手を狙って外したか。何を狙ったかは、当たるまで分からない */
  | {
      readonly type: 'ShotMissed'
      readonly character: number
      readonly thrown: string | null
      readonly seen: boolean
    }
  /** 投げた武器が最後の1つで、素手になった */
  | { readonly type: 'WeaponSpent'; readonly character: number; readonly definitionId: string }
  // 毒の瓶と、敵の毒（REQ-269〜272）
  /** character の装備中の武器に、毒を塗った */
  | { readonly type: 'WeaponCoated'; readonly character: number; readonly definitionId: string }
  /** 毒を塗った武器か、投げた瓶が当たった。見えない相手なら foe は null */
  | { readonly type: 'FoePoisoned'; readonly foe: Foe | null; readonly outcome: PoisonOutcome }
  /** グループの count 体が、毒で倒れた。見えない相手なら foe は null。elsewhere は、戦闘の間に、参加していない組が倒れたこと */
  | {
      readonly type: 'FoesSuccumbed'
      readonly foe: Foe | null
      readonly count: number
      readonly elsewhere: boolean
    }
  // 戦闘。1ラウンドの中では、起きた順に並ぶ
  | { readonly type: 'CombatStarted'; readonly surprised: boolean }
  /** 不意を突かれた。続けて、味方の行動できないラウンドで起きたことが並ぶ。inCamp なら、キャンプを襲われ、並びも乱れた */
  | { readonly type: 'Ambushed'; readonly inCamp?: { readonly isScattered: boolean } }
  /** 全員の行動が終わった。続けて、毒や、時間で解けた効果など、ラウンドの終わりに起きたことが並ぶ */
  | { readonly type: 'RoundEnded' }
  /** damage は、当たった分の合計。1回も当たらなければ hits が 0 */
  | {
      readonly type: 'MemberAttacked'
      readonly character: number
      readonly foe: Foe
      readonly hits: number
      readonly damage: number
      readonly killed: boolean
    }
  | {
      readonly type: 'MonsterAttacked'
      readonly foe: Foe
      readonly character: number
      readonly hits: number
      readonly damage: number
    }
  /** ブレスを吐いた。damages は、ダメージを受けた者だけ（REQ-203） */
  | {
      readonly type: 'Breathed'
      readonly foe: Foe
      readonly element: Element
      readonly damages: readonly { readonly character: number; readonly amount: number }[]
    }
  /** 仲間を呼んだ。came は、来たか（REQ-204） */
  | { readonly type: 'CalledHelp'; readonly foe: Foe; readonly came: boolean }
  | { readonly type: 'FoeRanAway'; readonly foe: Foe }
  /** 前へ出て、前から groupNumber 番目（1 から）になった（REQ-206） */
  | { readonly type: 'GroupAdvanced'; readonly foe: Foe; readonly groupNumber: number }
  /** 種類への防御の品で、打撃を防いだ（REQ-199） */
  | { readonly type: 'AttackWarded'; readonly foe: Foe; readonly character: number }
  // 打撃が当たった後に起きたこと。毒・麻痺・石化は、罠と同じ知らせを使う
  | { readonly type: 'LevelDrained'; readonly character: number; readonly level: number }
  /** レベルを下げられて死亡した。続けて Died が並ぶ */
  | { readonly type: 'LifeDrained'; readonly character: number }
  /** 味方が首をはねられた。続けて Died が並ぶ */
  | { readonly type: 'Beheaded'; readonly character: number }
  /** 味方が敵の首をはねた。見えない相手を撃ったなら foe は null */
  | { readonly type: 'FoeBeheaded'; readonly character: number; readonly foe: Foe | null }
  // クラスごとの行動（REQ-133, 134, 148, 151, 202）
  | { readonly type: 'Hid' | 'HideFailed'; readonly character: number }
  /** 狙っていた相手が、打撃の前に隠れた */
  | { readonly type: 'TargetLost'; readonly foe: Foe; readonly character: number }
  /** 隠れている者が、敵に見つかった */
  | { readonly type: 'HiderSpotted'; readonly character: number }
  /** 続けて MemberAttacked が並ぶ */
  | { readonly type: 'Backstabbed'; readonly character: number }
  /** character が ally への打撃を引き受けた。続けて、その打撃が並ぶ */
  | { readonly type: 'Covered'; readonly character: number; readonly ally: number }
  /** count は、消し去った数。効かなければ 0 */
  | { readonly type: 'Dispelled'; readonly character: number; readonly foe: Foe; readonly count: number }
  // 呪文（REQ-93）。唱えた知らせの後に、起きたことが並ぶ
  | { readonly type: 'SpellCast'; readonly character: number; readonly spell: string }
  | { readonly type: 'FoeSpellCast'; readonly foe: Foe; readonly spell: string }
  /** 眠らせる呪文を、もう全員が眠っている組に唱えた */
  | { readonly type: 'AlreadyAsleep'; readonly seen: boolean }
  /** 移動画面で眠らせる呪文を唱えたか、品を使った結果。all なら全員が眠り、追ってこない（REQ-129） */
  | { readonly type: 'Lulled'; readonly all: boolean }
  /** 移動画面でかけた弱体化が切れた（REQ-209） */
  | { readonly type: 'FoesRecovered' }
  /** 移動画面で、射程の中に相手がいなかった */
  | { readonly type: 'SpellMissed' }
  /** 沈黙していて、声にならなかった */
  | { readonly type: 'SpellInaudible' }
  /** 品を使った（REQ-102, 179）。効果は、続く知らせになる */
  | { readonly type: 'ItemUsed'; readonly character: number; readonly definitionId: string }
  /** 使った品が壊れて、becomes の品に変わった */
  | {
      readonly type: 'ItemBroke'
      readonly character: number
      readonly definitionId: string
      readonly becomes: string
    }
  // 特別な力（REQ-179）
  | { readonly type: 'BecameNinja' | 'MaxHpGained'; readonly character: number }
  /** 狙った仲間が、順番の来る前に死亡していた（REQ-91） */
  | { readonly type: 'AllyGone'; readonly character: number }
  /** damages は、グループの1体ごと。効かなければ amount が 0。光線の呪文では、ダメージを受けた者の分だけで、状態だけが起きたなら空、何も起きなければ 0 を1つ */
  | {
      readonly type: 'FoesHurt'
      readonly foe: Foe | null
      readonly damages: readonly FoeDamage[]
    }
  /** グループの count 体に状態を起こした。効かなければ 0 */
  | {
      readonly type: 'FoesAfflicted'
      readonly foe: Foe | null
      readonly status: SpellStatus | 'Charmed' | 'Sapped'
      readonly count: number
    }
  /** 敵のグループの AC が、change だけ悪くなった。3つとも、見えない相手なら foe は null */
  | { readonly type: 'FoesExposed'; readonly foe: Foe | null; readonly change: number }
  /** change が負なら、AC が良くなった */
  | {
      readonly type: 'MembersAcChanged'
      readonly characters: readonly number[]
      readonly change: number
    }
  /** 打撃の回数が、attacks だけ増えた */
  | { readonly type: 'Hastened'; readonly characters: readonly number[]; readonly attacks: number }
  /** 行動が早まった（REQ-261） */
  | { readonly type: 'Quickened'; readonly character: number }
  /** 打撃が強まった（REQ-262） */
  | {
      readonly type: 'Sharpened'
      readonly character: number
      readonly hit: number
      readonly damage: number
    }
  /** character が ally の打撃を強めようとしたが、同じラウンドに先の者が強めていた。品は減らない */
  | { readonly type: 'SharpenedBefore'; readonly character: number; readonly ally: number }
  | { readonly type: 'Healed'; readonly character: number; readonly amount: number }
  | { readonly type: 'Cured'; readonly character: number }
  /** 呪文で生き返った。続けて、生命力の AttributeChanged が並ぶ */
  | { readonly type: 'Revived'; readonly character: number }
  /** 蘇生の呪文で、灰になったか、消えた（REQ-14） */
  | { readonly type: 'RevivalFailed'; readonly character: number; readonly status: 'Ashes' | 'Lost' }
  // IHALON の恩恵（REQ-231）。能力値は AttributeChanged で知らせる
  | { readonly type: 'GrewYounger'; readonly character: number; readonly years: number }
  /** 呪われた装備 item が外れた。呪いを解く巻物でも起きる（REQ-263） */
  | { readonly type: 'Unbound'; readonly character: number; readonly item: number }
  // 願いの呪文（REQ-232〜235）
  /** 願いの代償に、レベルが下がった */
  | {
      readonly type: 'LevelSpent'
      readonly character: number
      readonly level: number
      readonly maxHp: number
    }
  /** 叶えられる願いがないか、レベルが足りず、唱えなかった。MP もレベルも減らない */
  | {
      readonly type: 'WishUnspoken'
      readonly character: number
      readonly cause: 'NothingToGrant' | 'LevelTooLow'
    }
  /** 敵のグループが、戦闘が終わるまで、行動できなくなったか、声を失った */
  | { readonly type: 'FoesFelled' | 'FoesHushed'; readonly foe: Foe }
  /** 味方の全員の AC が、armorClass かそれより良くなった */
  | { readonly type: 'ArmorPerfected'; readonly armorClass: number }
  /** 敵のグループの呪文無効化がなくなった */
  | { readonly type: 'FoesStripped'; readonly foe: Foe }
  // ボスの ABRIEL（REQ-245）。全員の沈黙は Silenced で知らせる
  | { readonly type: 'DemonJoined'; readonly foe: Foe }
  | { readonly type: 'BossArmored'; readonly foe: Foe; readonly armorClass: number }
  | { readonly type: 'BossHealed'; readonly foe: Foe; readonly amount: number }
  | { readonly type: 'MinionsRose'; readonly foe: Foe; readonly count: number }
  /** 冒険の間か、決まったターンの間、続く */
  | { readonly type: 'SpellLasts'; readonly spell: string }
  /** 今いるマスに目印を置いた（REQ-136） */
  | { readonly type: 'MarkerPlaced' }
  /** 続いていた効果の、期限が来た（REQ-94） */
  | { readonly type: 'EffectEnded'; readonly spell: string }
  /** 今いる階の地図が分かった（REQ-95） */
  | { readonly type: 'FloorMapped' }
  /** 呪文で、同じ階の別の場所か、帰還手段か、選んだ行き先へ移った（REQ-97, 98, 138） */
  | { readonly type: 'Relocated'; readonly to: 'RandomCell' | 'ReturnPoint' | 'ChosenWarp' }
  | {
      readonly type: 'SpellHurt'
      readonly damages: readonly { readonly character: number; readonly amount: number }[]
    }
  | { readonly type: 'Silenced'; readonly characters: readonly number[] }
  /** 即死の呪文。続けて Died が並ぶ */
  | { readonly type: 'HeartStopped'; readonly characters: readonly number[] }
  /** 誰にも効かなかった */
  | { readonly type: 'SpellFailed' }
  | { readonly type: 'VoiceReturned'; readonly character: number }
  // 妨害の呪文（REQ-219〜229）
  /** 敵のグループにかけた場は、FoesFizzled で知らせる */
  | { readonly type: 'BarrierRaised'; readonly barrier: BarrierName }
  | { readonly type: 'FoesFizzled'; readonly foe: Foe | null }
  /** 壁が、呪文かブレスを防いだ */
  | { readonly type: 'ScreenHeld'; readonly barrier: BarrierName }
  /** 場が、呪文を失敗させた */
  | { readonly type: 'SpellFizzled'; readonly barrier: BarrierName }
  /** 弱まりきったか、PALIOS で消えた */
  | { readonly type: 'BarrierGone'; readonly barrier: BarrierName }
  /** 気が散っていて、呪文・ブレス・仲間を呼ぶことができなかった */
  | { readonly type: 'FoeDistracted'; readonly foe: Foe }
  /** HAKANIDO で魔力を奪われ、選んでいた呪文を唱えられなかった */
  | { readonly type: 'FoeOutOfPower'; readonly foe: Foe }
  /** 魅了か KANTIOS が解けた */
  | {
      readonly type: 'FoesFreed'
      readonly foe: Foe
      readonly from: 'Charmed' | 'Distracted'
      readonly count: number
    }
  /** 移動画面で KATU をかけた結果。Immune は、ボスか標的のいる組。Already は、もともと友好的だった。seen は、見えている相手か */
  | {
      readonly type: 'PartyCharmed'
      readonly outcome: 'Befriended' | 'Resisted' | 'Immune' | 'Already'
      readonly seen: boolean
    }
  // 召喚（REQ-100, 216〜218）。monsterId は、召喚したモンスター
  | { readonly type: 'Summoned'; readonly monsterId: string; readonly count: number }
  /** 前に呼び出した組が残っていて、呼び出せなかった */
  | { readonly type: 'GateClosed'; readonly character: number }
  /** 召喚した組が全滅した */
  | { readonly type: 'SummonedFell'; readonly monsterId: string }
  /** 敵がいなくなり、残っていた召喚した組が去った */
  | { readonly type: 'SummonedLeft'; readonly monsterId: string }
  /** 続けて、敵に起きたことが並ぶ */
  | { readonly type: 'SummonedCast'; readonly monsterId: string; readonly spell: string }
  /** damages は、foe のグループの1体ごと */
  | {
      readonly type: 'SummonedBreathed'
      readonly monsterId: string
      readonly element: Element
      readonly foe: Foe
      readonly damages: readonly FoeDamage[]
    }
  /** モンスターどうしの打撃。bySummoned は、打ったのが召喚した者か */
  | {
      readonly type: 'MonstersClashed'
      readonly bySummoned: boolean
      readonly attacker: Foe
      readonly target: Foe
      readonly hits: number
      readonly damage: number
      readonly outcome: ClashOutcome | null
    }
  | { readonly type: 'Reinforced' }
  | { readonly type: 'Fled' }
  /** 狙ったグループが、順番の来る前に全滅していた（REQ-91） */
  | { readonly type: 'TargetGone'; readonly character: number }
  | { readonly type: 'FleeFailed'; readonly cause: FleeFailure }
  | { readonly type: 'CombatWon' }
  /** 1体も倒さないうちに、全員に逃げられて戦闘が終わった（REQ-205） */
  | { readonly type: 'AllFoesFled' }
  /** 倒した組が残した宝箱の数（REQ-89） */
  | { readonly type: 'ChestLeft'; readonly count: number }
  /** 1人あたりの経験値（REQ-89, 170） */
  | { readonly type: 'XpGained'; readonly amount: number }
  // ターンの終わりと、街に戻ったとき
  | { readonly type: 'Died'; readonly character: number }
  | { readonly type: 'PartyWiped' }
  | { readonly type: 'ScenarioCompleted' }
  | { readonly type: 'AbrielUnlocked'; readonly character: number }

/** 呪文が起こす状態。Stunned は、解けにくい麻痺（REQ-208） */
export type SpellStatus = 'Asleep' | 'Silenced' | 'Paralyzed' | 'Stunned' | 'Distracted' | 'Dead'

/** 魔法の壁と、呪文を妨げる場。前の半分は、その中にいる側 */
export type BarrierName = 'PartyScreen' | 'FoeScreen' | 'FoeImmunity' | 'PartyFizzle' | 'FoeFizzle'

/** 敵を毒にしようとした結果。Immune は、効かない種類。Already は、もう毒を受けていて、変わらなかった */
export type PoisonOutcome = 'Poisoned' | 'Resisted' | 'Immune' | 'Already'

/** モンスターどうしの打撃で、相手に起きたこと */
export type ClashOutcome = 'Killed' | 'Paralyzed' | 'Petrified' | 'Beheaded'

/** 敵の1体が受けたダメージ */
export interface FoeDamage {
  readonly amount: number
  /** このダメージで倒れたか */
  readonly killed: boolean
}

/** 戦った敵。倒した後でも、そのときの名前（REQ-132）で知らせるために、正体が分かっていたかも残す */
export interface Foe {
  readonly monsterId: string
  readonly identified: boolean
}

export interface Accepted {
  readonly type: 'Accepted'
  readonly game: Game
  readonly events: readonly GameEvent[]
}
export interface Rejected {
  readonly type: 'Rejected'
  readonly reason: Reason
}

export interface Context {
  readonly dice: Dice
  readonly rules: DeepReadonly<Rules>
  readonly tables: Tables
  /** 形状の生成（generation.ts）。テストでは、決まった形状を返すものに差し替える */
  readonly createDungeon: (scenario: DeepReadonly<Scenario>, context: DungeonContext) => DeepReadonly<Dungeon>
}

/** 形状の生成に渡すもの */
export type DungeonContext = Pick<Context, 'rules' | 'tables' | 'dice'> & {
  /** 宝箱の中の品に、ここから順に番号を付ける */
  readonly nextId: number
}

export const reject = (reason: Reason): Rejected => ({ type: 'Rejected', reason })
export const accept = (game: Game, events: readonly GameEvent[] = []): Accepted => ({
  type: 'Accepted',
  game,
  events,
})
