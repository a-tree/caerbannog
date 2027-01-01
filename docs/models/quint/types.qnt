// The Cave of Caerbannog の型。名前は docs/requirements/glossary.md に合わせる
module types {
  // --- ゲーム全体 -----------------------------------------------------------
  type GameMode = Town | Exploration | Camp | Combat          // [REQ-02][INV-14]

  // マス。街にいる間は TOWN_CELL（depth = 0）を入れる
  type Cell = { depth: int, x: int, y: int }

  // 入力待ちか、処理の途中か。用語集にはない、1ターンの処理順を表すための名前
  //   MonsterPhase: MonsterTurn を待つ / JoinPhase: JoinCombat を待つ
  //   AmbushPhase: キャンプを襲われ、味方の行動できないラウンドを待つ [REQ-278]。実装では、MonsterTurn の続きとして一度に行う
  //   WarpChoice: RegisterWarp の選択を待つ。monstersNext は、選んだ後に MonsterTurn があるか
  type Phase = Input | MonsterPhase | JoinPhase | AmbushPhase | WarpChoice({ warp: int, monstersNext: bool })

  // --- キャラクター ---------------------------------------------------------
  type CharacterClass = Mage | Priest | Thief                 // 特徴が状態遷移に関わる3つだけ
  type LifeStatus = Ok | Asleep | Paralyzed | Petrified | Dead | Ashes | Lost
  type Character = {
    class: CharacterClass, status: LifeStatus, poisoned: bool,
    hp: int, mp: int, xp: int, gold: int,
    markers: int, ammo: int,                                  // 所持している目印と弾の数
    abrielUnlocked: bool
  }

  // --- 効果 -----------------------------------------------------------------
  type EffectDuration = CombatOnly | ShortTurns | WholeExpedition
  type Spell = Mogref | Sopic | Masopic
  type ActiveEffect = { spell: Spell, duration: EffectDuration, remainingTurns: int }

  // --- ダンジョンとシナリオ -------------------------------------------------
  // 形状。layout は配置の番号（中身は spec.qnt の layoutOf）
  type Dungeon = {
    layout: int,
    hasKeyItem: bool, hasEventA: bool,                        // この形状に置かれ、まだ取られていないか [REQ-155]
    itemOnFloor: Cell -> int,                                 // 床に落ちた弾の数
    markerPlacedAt: Set[Cell]                                 // 設置済みの目印
  }
  type Layout = {
    keyItemAt: Cell, eventAt: Cell, trapAt: Cell, townWarpAt: Cell,
    warpAt: int -> Cell, registrationAt: int -> Cell,
    monsterAt: int -> Cell, friendly: Set[int], asleep: Set[int]
  }
  // シナリオは依頼の中身。Completed は報告待ち、Reported は報酬を受け取った後。依頼の一覧と報酬は guild.qnt で扱う [REQ-143][REQ-288]
  // NoScenario は、新しいゲームでまだシナリオがないこと（用語集の状態にはない）[REQ-165]
  type ScenarioStatus = NoScenario | Active | GoalMet | Completed | Reported | Abandoned
  type Scenario = {
    id: int, status: ScenarioStatus,
    heldKeyItems: Set[str], usedKeyItems: Set[str],
    occurredEvents: Set[str], achieved: Set[str],
    registeredWarps: Set[int]
  }

  // --- モンスターと戦闘 -----------------------------------------------------
  type MonsterMode = IdleAsleep | IdleWandering | Hostile
  // 1グループ = 1体、1体の hp = 1 と縮めるので、hp は「生きているグループの数」でもある
  type MonsterParty = {
    position: Cell, mode: MonsterMode, hp: int,
    asleep: bool,                                             // 全員が眠っている（status の抽象化）
    lostSightTurns: int, friendly: bool,
    dazed: bool                                               // 逃げられた直後で、1ターン動けない [REQ-87]
  }
  type CombatState = {
    participants: Set[int], wasFriendly: Set[int],
    summoned: int, hiddenCharacters: Set[int], round: int,
    deadAtStart: Set[int],                                    // 全滅の判定用の記録 [REQ-109]
    formation: List[int]                                      // キャンプを襲われて乱れる前の並び。襲われていなければ空 [REQ-279]
  }
  type CombatEnd = Ongoing | Victory | Fled | SpellExit | Wiped
  type Tactic = Strike | CastKatino | CastSocordi | CastMogref | Hide | Backstab | Defend
  type Harm = NoHarm | Wound | PoisonHarm | SleepHarm | ParalyzeHarm | PetrifyHarm
  type SleepResult = AllAsleep | SomeAwake

  type Game = {
    mode: GameMode, phase: Phase, turn: int, position: Cell,
    dungeon: Dungeon, scenario: Scenario,
    roster: int -> Character, party: List[int],
    activeEffects: Set[ActiveEffect],
    monsters: int -> MonsterParty,
    combat: CombatState
  }

  // セーブデータ。Town と Camp でしか作らないので、phase と combat は持たない。
  // 「持たなくても元に戻る」ことを INV-21 で確かめる
  type SaveData = {
    formatVersion: int, mode: GameMode, turn: int, position: Cell,
    dungeon: Dungeon, scenario: Scenario,
    roster: int -> Character, party: List[int],
    activeEffects: Set[ActiveEffect], monsters: int -> MonsterParty
  }

  // --- 操作の結果 -----------------------------------------------------------
  // Pass は「拒否する理由がない」。lastResult の Rejected に Pass は入らない
  type Reason = Pass
    | WrongMode | Busy | Blocked | NotOnStairs | ConditionUnmet
    | PartyFull | AlreadyInParty | NoGold | NoRoom | NotTreatable | NotOk
    | NoAbleMember | NoActiveCommission | NotReported | CommissionAccepted
    | NothingToReport | NotCompleted | NobodyInParty
    | CannotAct | NoAmmo | NoMp | WrongClass | SeenByHostile
    | NothingToPick | NoMarker | WarpSlotsFull | AlreadyPlaced | NoDestination | NothingToRemove
    | NotUnlocked | NotHidden | AlreadyHidden
    | EnemyGroupsFull | BrokenFile | NeedsConfirmation | DownloadFailed | NoFleeCell
  type Result = Accepted | Rejected(Reason)

  // 1つの操作の結果。before は全滅の処理をする直前の Game（全滅しなければ game と同じ）
  type Outcome = { game: Game, end: CombatEnd, before: Game, eventFired: bool }

  // 検証のためだけの記録（実装には要らない）
  type History = {
    eventACount: int,                 // 今のシナリオでイベントA が起きた回数 [INV-12]
    deadAtCombatStart: Set[int],      // 戦闘が始まった時点の死亡者を、モデルの記録とは別に取ったもの
    wipeRef: Set[int],                // 全滅のとき「すでに死亡していた」と数えるべき者
    end: CombatEnd, before: Game      // 直前の操作の Outcome
  }
}
