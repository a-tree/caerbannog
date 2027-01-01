import type { Alignment, MonsterGroup, Race, SavedGame } from '../generated/save-data.ts'
import type { School } from '../generated/t07-spell-learning.ts'
import type { Generation } from './roster.ts'
import { initialStock } from './shop.ts'
import type { Tables } from './tables.ts'

export type DeepReadonly<T> = T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T

export type GameMode = 'Town' | 'Exploration' | 'Camp' | 'Combat'

/** 入力待ちか、処理の途中か（docs/design/architecture.md の「状態」） */
export type Phase =
  | { readonly kind: 'Input' }
  /** rested は、休憩で進んだ turn か。祈りが効く（REQ-147） */
  | { readonly kind: 'MonsterPhase'; readonly rested?: true }
  | { readonly kind: 'JoinPhase' }
  | { readonly kind: 'WarpChoice'; readonly warp: string; readonly monstersNext: boolean }
  | { readonly kind: 'FriendlyChoice'; readonly monsterParty: number; readonly pickUp: boolean }
  // キャラクターの作成の途中で、ボーナス点の配分を待つ（REQ-18）
  | {
      readonly kind: 'BonusAllocation'
      readonly name: string
      readonly race: Race
      readonly alignment: Alignment
      readonly generation: Generation
      readonly bonus: number
    }

/** 参加しているグループ。戦闘の間だけの変化も持つ */
export interface LinedGroup {
  readonly monsterParty: number
  readonly group: number
  /** 呪文による AC の増減。なければ 0 */
  readonly acChange?: number
  /** 唱え続けて下がった、呪文のレベル。なければ 0 */
  readonly tired?: Readonly<Record<School, number>>
  /** BACORTU で周りにできた、呪文を妨げる場の強さ（REQ-221）。なければ 0 */
  readonly fizzle?: number
  /** 願いで、呪文無効化をなくした（REQ-234） */
  readonly stripped?: true
  /** 願いで、戦闘が終わるまで行動不能にした。麻痺が解けない */
  readonly felled?: true
  /** 願いで、戦闘が終わるまで黙らせた。沈黙が解けず、呼ばれて来た者も黙る */
  readonly hushed?: true
}

/** 敵の全体にかける願い。LinedGroup の印の名前 */
export type Decree = 'stripped' | 'felled' | 'hushed'

/** 魔法の壁と、パーティにかかった呪文を妨げる場の強さ。なければ 0（REQ-219〜223） */
export interface Barriers {
  readonly partyScreen: number
  readonly partyFizzle: number
  /** 参加している敵の全体を守る */
  readonly foeScreen: number
}

/** 召喚したモンスターの組。味方として戦う（REQ-100） */
export type SummonedGroup = DeepReadonly<MonsterGroup> & Pick<LinedGroup, 'tired'>

/** 戦闘の間だけある状態。ID はキャラクターかモンスターパーティの番号 */
export interface CombatState {
  readonly round: number
  readonly participants: readonly number[]
  /** 参加しているグループの並び。前から順に、組をまたいで並ぶ（REQ-206）。group は、その組の中の順番（0 から） */
  readonly line: readonly LinedGroup[]
  /** 友好的だった参加者。抜けたときに戻す（REQ-159） */
  readonly wasFriendly: readonly number[]
  /** 召喚した組。多くても1つ（REQ-216） */
  readonly summoned: readonly SummonedGroup[]
  /** 隠れている者。敵に狙われない（REQ-133, 202） */
  readonly hiddenCharacters: readonly number[]
  /** 前のラウンドで姿を現した者。このラウンドの間、後列でも狙われる（REQ-202） */
  readonly exposedCharacters: readonly number[]
  /** 開始時に死亡していた者（REQ-109） */
  readonly deadAtStart: readonly number[]
  /** 効いている、戦闘の間だけの呪文の ID。味方と敵の、どちらにかけたものも入る */
  readonly effects: readonly string[]
  /** 呪文による、味方の AC の増減。唱えるたびに足す */
  readonly acChanges: readonly { readonly character: number; readonly change: number }[]
  /** PONTI で、打撃の回数が増えた者。1回分ごとに1つ並ぶ */
  readonly hasted: readonly number[]
  /** 迅速の薬で、行動が早まった者。使うたびに1つ並ぶ（REQ-261） */
  readonly quickened: readonly {
    readonly character: number
    /** 順番に足す値。負なら早い */
    readonly initiative: number
    readonly agility: number
  }[]
  /** 武器強化の巻物で、打撃が強まった者。1人に1つまで（REQ-262） */
  readonly sharpened: readonly {
    readonly character: number
    readonly hit: number
    readonly damage: number
  }[]
  readonly barriers: Barriers
  /** 敵の全体にかけた願い。戦闘が終わるまで続き、後から加わる敵にも効く（REQ-236） */
  readonly decrees: readonly Decree[]
  /** このラウンドに、願いで生き返った者。次のラウンドまで行動せず、前から狙っていた打撃も受けない（REQ-91） */
  readonly risen: readonly number[]
  /** この戦闘で、レベルを下げられた者（REQ-197） */
  readonly drained: readonly number[]
  /** キャンプを襲われて乱れる前の、パーティの並び。戦闘を抜けると戻す（REQ-279） */
  readonly formation?: readonly number[]
  /** 奇襲したか。最初のラウンドが終わると false になる */
  readonly surprised: boolean
  /** 倒した敵の経験値の合計。抜けたときに分ける（REQ-89, 170） */
  readonly xp: number
  /** 1体でも倒すか、解呪で消した組。全員に逃げられた組は、報酬を残さない（REQ-205） */
  readonly beaten: readonly number[]
  /** 倒した組。全ての敵を倒したら、報酬になる（REQ-89） */
  readonly fallen: readonly FallenParty[]
  /** 参加しないまま、毒で倒れた組。勝っても、逃走か呪文で抜けても、報酬になる（REQ-273） */
  readonly poisonedElsewhere: readonly FallenParty[]
  /** この戦闘で、ボスが ABRIEL を唱えた数。最初の1回は、呪文無効化になる（REQ-142, 247） */
  readonly bossWishes: number
  /** 敵の全体の呪文無効化が、終わるラウンドの番号。なければ null（REQ-247） */
  readonly immuneUntil: number | null
}

/** 戦闘で倒したモンスターパーティの、いたマスと文字 */
export interface FallenParty {
  readonly x: number
  readonly y: number
  readonly letter: string
  /** 宝箱に化けていたか。報酬が良い（REQ-89） */
  readonly mimic?: true
}

/** ゲームの状態。操作のたびに新しい値を作る */
export type Game = DeepReadonly<Omit<SavedGame, 'mode'>> & {
  readonly mode: GameMode
  readonly phase: Phase
  /** Combat でなければ null */
  readonly combat: CombatState | null
}

/** 新しいゲーム（REQ-165） */
export function newGame(rngState: readonly number[], tables: Tables): Game {
  return {
    mode: 'Town',
    phase: { kind: 'Input' },
    combat: null,
    turn: 0,
    rngState,
    nextId: 1,
    roster: [],
    party: { members: [], position: null, activeEffects: [] },
    shopStock: initialStock(tables),
    commissionBoard: [],
    guildTrust: {
      stage: 'Newcomer',
      reports: { minor: 0, main: 0, evilWizard: 0, rabbitSlaying: 0, beastSlaying: 0 },
      solvedOmens: [],
    },
    scenario: null,
    dungeon: null,
  }
}
