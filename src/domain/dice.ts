/** 何のための抽選か。テストでは、これを見て答えを決める */
export type Question =
  | { readonly kind: 'Wake' | 'RestHeals' | 'ClassChangeYears'; readonly character: number }
  // 探索。隠しドアや罠1つごとに SearchFinds を1回
  | { readonly kind: 'SearchFinds' }
  | { readonly kind: 'UnlockSucceeds'; readonly character: number }
  // DisarmSlips は、解除に失敗したとき、作動させてしまうか
  | { readonly kind: 'DisarmSucceeds' | 'DisarmSlips'; readonly character: number }
  // 宝箱を調べる。InspectSlips は DisarmSlips と同じ
  | { readonly kind: 'InspectSucceeds' | 'InspectSlips'; readonly character: number }
  // 床と宝箱の罠。TrapDamage はダイス1個ごと
  | { readonly kind: 'TrapHits' | 'TrapDamage' | 'Resist'; readonly character: number }
  | { readonly kind: 'TrapTarget' | 'TeleportCell' | 'FloorHasTraps' | 'TrapCount' | 'TrapType' }
  // 使った品が壊れるか
  | { readonly kind: 'ItemBreaks'; readonly character: number }
  // 寺院と、宿屋でのレベルの上昇
  | {
      readonly kind:
        | 'TreatmentSucceeds'
        | 'TreatmentWeeks'
        | 'SpellLearned'
        | 'AttributeChanged'
        | 'AttributeLost'
        | 'MaxAttributeLost'
        | 'LevelHp'
      readonly character: number
    }
  // キャラクターの作成
  | {
      readonly kind: 'BonusPoints' | 'ExtraBonusPoints' | 'StartingAge' | 'StartingHpReduced' | 'StartingGold'
    }
  // 依頼の生成。GoalOrder は目的の並び、RewardItemGroup は T-13 の区分（確率の合計まで）
  | {
      readonly kind:
        | 'GoalOrder'
        | 'Difficulty'
        | 'FloorCount'
        | 'CollectionCount'
        | 'TargetFormation'
        | 'Client'
        | 'Background'
        | 'RewardGold'
        | 'RewardItemCount'
        | 'RewardItemGroup'
        | 'RewardItem'
    }
  // シナリオの生成
  | {
      readonly kind:
        | 'ConditionCount'
        | 'WarpCount'
        | 'PartOrder'
        | 'ExtraPart'
        | 'PartReused'
        | 'ReusedPart'
        | 'PartIsEvent'
        | 'PartIsGift'
        | 'GoalPart'
        | 'TargetLetter'
    }
  // 階の部屋と道の生成
  | {
      readonly kind:
        | 'GridSize'
        | 'GridLine'
        | 'CellOrder'
        | 'CellIsJunction'
        | 'RoomSize'
        | 'RoomPlace'
        | 'RoomIsDarkZone'
        | 'RoomIsDark'
        | 'PathOrder'
        | 'ExtraPath'
        | 'FloorSplit'
        | 'PathExit'
        | 'PathTurn'
        | 'DoorHidden'
        | 'DoorLocked'
    }
  // 階をつなぐ階段・エレベーター・落とし穴
  | {
      readonly kind: 'StairsOrder' | 'ExtraStairs' | 'ElevatorCount' | 'ElevatorRange' | 'Pitfall'
    }
  // シナリオの配置
  | { readonly kind: 'GoalRoom' | 'GateStep' | 'GateKind' | 'ElementBehindGate' | 'TownWarp' }
  // 宝箱の配置と中身。ChestIsMimic は、モンスターが化けたものか。ChestTrapKind は罠の区分、ChestTrap はその中の種類
  | {
      readonly kind:
        | 'ChestCount'
        | 'ChestCell'
        | 'ChestIsMimic'
        | 'ChestTrapKind'
        | 'ChestTrap'
        | 'ChestGold'
        | 'ChestGoldMultiplier'
        | 'ChestHasItem'
        | 'ChestItem'
    }
  // 床の品の配置。FloorItemKind は品の種類（割合の合計 100）、FloorItem はその中の品
  | {
      readonly kind: 'FloorItemCount' | 'FloorItemCell' | 'FloorItemKind' | 'FloorItem' | 'FloorItemQuantity'
    }
  // 文字ごとの編成（T-09）。EncounterTier は、先頭の選び方の行を上から順に、選ぶかどうか
  | { readonly kind: 'EncounterTier' | 'EncounterLead' | 'Companion' | 'StrongOrder' | 'LetterOrder' }
  // モンスターの配置。StrongWanderer は、強い徘徊者を置くか。MonsterHp はダイス1個ごと
  | {
      readonly kind:
        | 'MonsterCount'
        | 'MonsterCell'
        | 'MonsterLetter'
        | 'MonsterAsleep'
        | 'StrongWanderer'
        | 'GroupSize'
        | 'MonsterHp'
    }
  | { readonly kind: 'Friendly'; readonly monsterParty: number }
  // モンスターの行動。MonsterWakes は、IdleAsleep ならパーティごとに、ほかは1体ごとに1回
  | { readonly kind: 'MonsterWakes' | 'MonsterNotices' | 'Wander'; readonly monsterParty: number }
  // 戦闘。MemberHits と MonsterHits は打撃1回ごと、ダメージはダイス1個ごと
  | {
      readonly kind: 'MemberInitiative' | 'MemberHits' | 'MemberDamage' | 'Identifies' | 'IdentifiedGroup'
      readonly character: number
    }
  // 呪文。SpellAmount はダイス1個ごと、ほかは対象の1人か1体ごと。FoeUnaffected は無効化、FoeWithstands は状態を防ぐか、RayDrawn は光線の種類（光線1本ごと）
  | { readonly kind: 'SpellAmount' }
  // 魔法の壁か、呪文を妨げる場が防ぐか
  | { readonly kind: 'BarrierHolds' }
  | { readonly kind: 'RevivalSucceeds'; readonly character: number }
  // 起きる願いと、全滅させるグループ（REQ-234）
  | { readonly kind: 'WishGranted' | 'WishedGroup' }
  // ボスが ABRIEL を唱えるか（REQ-142）と、呼ばれる悪魔（REQ-245）。起きることは WishGranted
  | { readonly kind: 'BossWishes' | 'DemonCalled'; readonly monsterParty: number }
  // IHALON で、上がる能力値と、若返る年数
  | { readonly kind: 'AttributeBlessed' | 'YearsShed'; readonly character: number }
  | {
      readonly kind: 'FoeUnaffected' | 'FoeWithstands' | 'RayDrawn' | 'VoiceReturnsToFoe' | 'ParalysisEnds'
      readonly monsterParty: number
    }
  | { readonly kind: 'SpellResisted' | 'Withstands' | 'VoiceReturns'; readonly character: number }
  // KATU が効くか、魅了が打たれて解けるか、ひとりでに解けるか、KANTIOS が解けるか
  | {
      readonly kind: 'FoeCharmed' | 'CharmBreaks' | 'CharmEnds' | 'DistractionEnds'
      readonly monsterParty: number
    }
  // 敵が、MAGE か PRIEST の呪文を唱えるか、そのレベルを下げるか、壁か場の呪文にするか、favored を選ぶか、誰を狙うか、疲れるか
  | {
      readonly kind:
        'FoeCasts' | 'FoeSpellLower' | 'FoeSpellBarrier' | 'FoeSpellFavored' | 'FoeSpellTarget' | 'FoeTires'
      readonly monsterParty: number
    }
  // 敵が毒を防ぐか
  | { readonly kind: 'FoeResistsPoison'; readonly monsterParty: number }
  // 隠れる、見つかる（1人ごと）、解呪（敵1体ごと）。character は、隠れるか解呪する味方
  | { readonly kind: 'Hides' | 'Spotted' | 'Dispels'; readonly character: number }
  // 首切りと、種類への防御。character は、首をはねる味方か、打撃を受ける味方
  | { readonly kind: 'MemberBeheads' | 'MonsterBeheads' | 'WardHolds'; readonly character: number }
  | {
      readonly kind:
        'MonsterReaches' | 'MonsterTarget' | 'MonsterInitiative' | 'MonsterHits' | 'MonsterDamage'
      readonly monsterParty: number
    }
  // 打撃のほかの、敵の行動（1体ごと）と、グループの前進
  | {
      readonly kind: 'MonsterBreathes' | 'MonsterCalls' | 'HelpComes' | 'MonsterRunsAway' | 'GroupAdvances'
      readonly monsterParty: number
    }
  // 召喚。モンスターの種類、敵が召喚した組を狙うか、召喚した組が狙うグループ、モンスターどうしの打撃で狙う1体と首切り。
  // monsterParty は、行動する者の組。召喚した組なら 0（summoning.ts の SUMMONED_PARTY）
  | { readonly kind: 'SummonedKind' }
  | {
      readonly kind: 'MonsterTargetsSummoned' | 'SummonedAims' | 'ClashTarget' | 'MonsterFells'
      readonly monsterParty: number
    }
  | { readonly kind: 'FleeSucceeds' }
  // キャンプを襲われて乱れる、パーティの並び
  | { readonly kind: 'RaidedOrder' }
  // マスを選ぶ
  | { readonly kind: `${Purpose}${'Room' | 'Cell'}` }

/** ダンジョンのマスに置くもの */
export type Purpose =
  | 'Stairs'
  | 'Elevator'
  | 'Pitfall'
  | 'Landing'
  | 'Goal'
  | 'KeyItem'
  | 'CollectionItem'
  | 'OneTimeEvent'
  | 'WarpPoint'
  | 'WarpRegistration'
  | 'TownWarp'
  | 'Trap'
  | 'Flee'

export interface Dice {
  /** probability は 0〜1 */
  chance(question: Question, probability: number): boolean
  pick<T>(question: Question, candidates: readonly T[]): T
  /** min と max を含む整数 */
  roll(question: Question, min: number, max: number): number
}

/** データ表のダイスを振って合計する */
export function rollDice(
  dice: Dice,
  question: Question,
  { count, sides, bonus }: { readonly count: number; readonly sides: number; readonly bonus: number },
): number {
  let total = bonus
  for (let i = 0; i < count; i++) total += dice.roll(question, 1, sides)
  return total
}

export function shuffle<T>(question: Question, items: readonly T[], dice: Dice): T[] {
  const left = [...items]
  return items.flatMap(() => left.splice(dice.roll(question, 0, left.length - 1), 1))
}

const RANGE = 2 ** 32

/** 疑似乱数（sfc32）の Dice。state() で今の内部状態を取り出し、Game の rngState に書き戻す */
export function createDice(rngState: readonly number[]): Dice & { state(): number[] } {
  let [a = 0, b = 0, c = 0, counter = 0] = rngState

  /** 32 ビットの符号なし整数 */
  const next = (): number => {
    const out = (a + b + counter) >>> 0
    counter = (counter + 1) >>> 0
    a = (b ^ (b >>> 9)) >>> 0
    b = (c + (c << 3)) >>> 0
    c = (((c << 21) | (c >>> 11)) + out) >>> 0
    return out
  }
  /** 0 以上 size 未満の整数。割り切れない端の値は引き直して、偏りをなくす */
  const below = (size: number): number => {
    if (!Number.isInteger(size) || size < 1 || size > RANGE) throw new Error(`抽選の範囲がおかしい: ${size}`)
    const limit = RANGE - (RANGE % size)
    let n = next()
    while (n >= limit) n = next()
    return n % size
  }

  return {
    chance: (_question, probability) => next() < probability * RANGE,
    pick: (_question, candidates) => {
      const index = below(candidates.length)
      return candidates[index] as (typeof candidates)[number]
    },
    roll: (_question, min, max) => min + below(max - min + 1),
    state: () => [a, b, c, counter],
  }
}
