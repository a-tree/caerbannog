// 冒険者ギルドの依頼・報酬・信頼の段階。Issue #144
//
// spec.qnt / core.qnt とは独立した小さなモデル。全ての段（A〜C）ができた後の規則を表す。
// 依頼の1つの瞬間の構造は docs/models/alloy/guild.als。ここでは、時間の流れ（受注・報告・中止・全滅・
// 段階の進み・セーブ・古いセーブデータの移行）を調べる。
//
//   task quint:typecheck FILE=docs/models/quint/guild.qnt
//   task quint:run FILE=docs/models/quint/guild.qnt
//   task quint:run FILE=docs/models/quint/guild.qnt -- --step=questStep --max-steps=150 --observation=reachLegend
//   task quint:verify FILE=docs/models/quint/guild.qnt -- --max-steps=3（4 以上は時間がかかる。下の2つが、それより強い）
//   帰納法（到達できる全ての状態で、不変条件が成り立つ）:
//     task quint:verify FILE=docs/models/quint/guild.qnt -- --init=anyState --max-steps=1
//   行き詰まらない（どの状態からでも、quest で Legend に着く）:
//     task quint:verify FILE=docs/models/quint/guild.qnt INV=questAdvances -- --init=anyState --step=quest --max-steps=1
//
// 縮めたもの:
//   - ダンジョンの中は「目的を果たす」「死者が出る」「街に戻る」「全滅」だけ。戦闘（Combat）は Exploration に含める
//   - 名簿は2人。持ち物の空きは 0〜2、報酬の品は 0〜2 個。お金の額は持たず、支払いの回数だけを数える
//   - 依頼の中身は、番号 terms（中身が違えば番号も違う）、報酬の品の数、階数だけ
module guild {
  // --- 型（名前は docs/requirements/glossary.md） ----------------------------
  type GameMode = Town | Exploration | Camp
  type LifeStatus = Ok | Dead | Lost
  type TrustStage = Newcomer | Trusted | Omens | WizardHunt | RabbitHunt | BeastHunt | Legend
  // おまけ（Epilogue）は2つの討伐に分ける。NoRank は、C より前に受けた依頼（Alloy の LegacyCommission）
  type CommissionRank = Minor | Main | Omen | EvilWizard | RabbitSlaying | BeastSlaying | NoRank
  // NoCommission は、まだ依頼を受けたことがない状態。Offered は一覧にあることで表す
  type CommissionStatus = NoCommission | Active | GoalMet | Completed | Reported | Abandoned
  // decided が偽なら、依頼者と報酬が未定（ギルドができる前のシナリオ）
  type Reward = { decided: bool, items: int }
  type Commission = { terms: int, rank: CommissionRank, reward: Reward, floorCount: int, grantsTitle: bool }
  // 報告した依頼の数。格ごとに数える
  type Reports = { minor: int, main: int, omen: int, evilWizard: int, rabbit: int, beast: int }
  type GuildTrust = { stage: TrustStage, reports: Reports }
  // space: 持ち物の空き / mage: 今のクラスが MAGE か / titled: 称号「>」
  type Character = { status: LifeStatus, masterLevel: bool, space: int, mage: bool, titled: bool, abrielUnlocked: bool }

  type Game = {
    mode: GameMode, roster: int -> Character, party: Set[int],
    commissionBoard: Set[Commission],                         // 空なら未作成
    commission: Commission, status: CommissionStatus,         // 受けている（最後に受けた）依頼
    guildTrust: GuildTrust,
    serial: int                                               // 検証用: 最後に作った依頼の番号
  }
  type SaveData = {
    mode: GameMode, roster: int -> Character, party: Set[int], commissionBoard: Set[Commission],
    commission: Commission, status: CommissionStatus, guildTrust: GuildTrust, serial: int
  }
  // C より前の版のセーブデータ。beforeGuild なら、ギルドができる前（A より前）の版
  type OldSaveData = {
    beforeGuild: bool, mode: GameMode, roster: int -> Character, party: Set[int],
    commission: Commission, status: CommissionStatus, reported: int
  }

  type Reason = WrongMode | NeedsConfirmation | NoAbleMember
    | NoActiveCommission | CommissionAccepted | NotOnBoard
    | NothingToReport | NotCompleted | NobodyInParty | RewardUndecided | InvalidReceiver | NoRoom
    | BrokenFile | NoFile | DownloadFailed
  // LevelShort は、受け付けた上で、さらに腕を上げるよう促すこと [REQ-296]
  type Result = Accepted | LevelShort | Rejected(Reason)
  type Outcome = { name: str, game: Game, result: Result }

  // 検証のためだけの記録（実装には要らない）。セーブデータを読み直すと、セーブしたときの値に戻る（別の時間軸）
  type Ledger = {
    lastPaid: int,                // 最後に報酬を払った依頼の番号
    doublePaid: bool,             // すでに払った依頼に、もう一度払った
    settledBeforeGuild: bool,     // 今の Reported は、ギルドができる前に達成したもの
    shown: Commission,            // 一覧で示した中身
    entitled: Set[int], entitledMages: Set[int],  // 称号 / ABRIEL を得るべき者
    refusedNoRoom: bool           // この依頼の報告が、持ち物の空きがなくて拒否された（到達の確認用）
  }

  // --- 定数（rules.json の guild に当たる） -----------------------------------
  pure val MINOR_NEEDED = 5
  pure val MAIN_NEEDED = 2
  pure val OMEN_NEEDED = 3
  pure val CHARACTERS = Set(1, 2)
  pure val MAX_SPACE = 2
  pure val OFFERED_RANKS = Set(Minor, Main, Omen, EvilWizard, RabbitSlaying, BeastSlaying)

  pure val NO_COMMISSION: Commission =
    { terms: -2, rank: NoRank, reward: { decided: false, items: 0 }, floorCount: 0, grantsTitle: false }
  pure val FRESH: Character =
    { status: Ok, masterLevel: false, space: MAX_SPACE, mage: true, titled: false, abrielUnlocked: false }
  pure val NO_REPORTS: Reports = { minor: 0, main: 0, omen: 0, evilWizard: 0, rabbit: 0, beast: 0 }
  pure val NEW_GAME: Game = {
    mode: Town, roster: CHARACTERS.mapBy(c => FRESH), party: Set(),
    commissionBoard: Set(), commission: NO_COMMISSION, status: NoCommission,
    guildTrust: { stage: Newcomer, reports: NO_REPORTS }, serial: 0
  }
  pure val NEW_LEDGER: Ledger = {
    lastPaid: -1, doublePaid: false, settledBeforeGuild: false, shown: NO_COMMISSION,
    entitled: Set(), entitledMages: Set(), refusedNoRoom: false
  }

  // --- 信頼の段階と一覧 -------------------------------------------------------
  pure def order(s: TrustStage): int = match s {
    | Newcomer => 0 | Trusted => 1 | Omens => 2 | WizardHunt => 3 | RabbitHunt => 4 | BeastHunt => 5 | Legend => 6
  }
  pure def nextStage(s: TrustStage): TrustStage = match s {
    | Newcomer => Trusted | Trusted => Omens | Omens => WizardHunt | WizardHunt => RabbitHunt
    | RabbitHunt => BeastHunt | BeastHunt => Legend | Legend => Legend
  }
  /** 一覧の3件の格（glossary: 信頼の段階の表）。1件目が、次へ進むための依頼 */
  pure def table(s: TrustStage): (CommissionRank, CommissionRank, CommissionRank) = match s {
    | Newcomer => (Minor, Minor, Minor)
    | Trusted => (Main, Minor, Minor)
    | Omens => (Omen, Main, Minor)
    | WizardHunt => (EvilWizard, Main, Minor)
    | RabbitHunt => (RabbitSlaying, EvilWizard, Minor)
    | BeastHunt => (BeastSlaying, RabbitSlaying, EvilWizard)
    | Legend => (BeastSlaying, RabbitSlaying, EvilWizard)
  }
  pure def floorsOf(r: CommissionRank): int =
    if (r == Minor) 1 else if (r == RabbitSlaying) 3 else if (r == BeastSlaying) 6 else 5
  pure def offer(r: CommissionRank, terms: int, items: int): Commission = {
    terms: terms, rank: r, reward: { decided: true, items: items },
    floorCount: floorsOf(r), grantsTitle: r == EvilWizard                      // [REQ-256]
  }

  pure def isAccepted(s: CommissionStatus): bool = s == Active or s == GoalMet or s == Completed
  pure def able(g: Game): bool = g.party.exists(c => g.roster.get(c).status == Ok)
  // 死亡や Lost の者のレベルも数える [REQ-295]
  pure def hasMaster(g: Game): bool = g.party.exists(c => g.roster.get(c).masterLevel)

  pure def enoughReports(t: GuildTrust): bool = match t.stage {
    | Newcomer => t.reports.minor >= MINOR_NEEDED
    | Trusted => t.reports.main >= MAIN_NEEDED
    | Omens => t.reports.omen >= OMEN_NEEDED
    | WizardHunt => t.reports.evilWizard >= 1
    | RabbitHunt => t.reports.rabbit >= 1
    | BeastHunt => t.reports.beast >= 1
    | Legend => false
  }
  pure def canAdvance(g: Game): bool =                                         // [REQ-295]
    enoughReports(g.guildTrust) and (g.guildTrust.stage == Newcomer implies hasMaster(g))
  pure def count(r: Reports, rank: CommissionRank): Reports = match rank {
    | Minor => { ...r, minor: r.minor + 1 }
    | NoRank => { ...r, minor: r.minor + 1 }                                   // C より前に受けた依頼
    | Main => { ...r, main: r.main + 1 }
    | Omen => { ...r, omen: r.omen + 1 }
    | EvilWizard => { ...r, evilWizard: r.evilWizard + 1 }
    | RabbitSlaying => { ...r, rabbit: r.rabbit + 1 }
    | BeastSlaying => { ...r, beast: r.beast + 1 }
  }

  /** 一覧を全て新しく作る [REQ-284] */
  pure def renew(g: Game, items: int): Game = {
    val ranks = table(g.guildTrust.stage)
    { ...g, serial: g.serial + 3, commissionBoard: Set(
      offer(ranks._1, g.serial + 1, items), offer(ranks._2, g.serial + 2, items), offer(ranks._3, g.serial + 3, items)) }
  }
  /** 受けている依頼を1件に含めて一覧を作る [REQ-285]。残りの2件は、小さな依頼にする */
  pure def createAround(g: Game, items: int): Game = {
    ...g, serial: g.serial + 2,
    commissionBoard: Set(g.commission, offer(Minor, g.serial + 1, items), offer(Minor, g.serial + 2, items))
  }
  pure def advance(g: Game): Game =
    if (canAdvance(g)) { ...g, guildTrust: { ...g.guildTrust, stage: nextStage(g.guildTrust.stage) } } else g

  pure def refuse(name: str, g: Game, why: Reason): Outcome = { name: name, game: g, result: Rejected(why) }
  pure def done(name: str, g: Game): Outcome = { name: name, game: g, result: Accepted }
  pure def prompt(name: str, g: Game): Outcome = { name: name, game: g,        // [REQ-296]
    result: if (g.guildTrust.stage == Newcomer and enoughReports(g.guildTrust) and not(hasMaster(g))) LevelShort else Accepted }

  // --- ギルドの操作 -----------------------------------------------------------
  pure def openGuild(g: Game, items: int): Outcome =                           // [REQ-280][REQ-285][REQ-295]
    if (g.mode != Town) refuse("OpenGuild", g, WrongMode)
    else if (isAccepted(g.status)) {
      val known = if (g.commission.reward.decided) g
        else { ...g, commission: { ...g.commission, reward: { decided: true, items: items } } }
      done("OpenGuild", if (g.commissionBoard == Set()) createAround(known, items) else known)
    }
    else if (canAdvance(g)) {
      val advanced = advance(g)
      done("OpenGuild", renew(advanced, items))
    }
    else {
      val opened = if (g.commissionBoard == Set()) renew(g, items) else g
      prompt("OpenGuild", opened)
    }

  pure def acceptCommission(g: Game, c: Commission): Outcome =                 // [REQ-286][REQ-292]
    if (g.mode != Town) refuse("AcceptCommission", g, WrongMode)
    else if (isAccepted(g.status)) refuse("AcceptCommission", g, CommissionAccepted)
    else if (not(g.commissionBoard.contains(c))) refuse("AcceptCommission", g, NotOnBoard)
    else done("AcceptCommission", { ...g, commission: c, status: Active })

  pure def reportCommission(g: Game, receiver: int, items: int): Outcome = {   // [REQ-287][REQ-288][REQ-290][REQ-303]
    val name = "ReportCommission"
    val reward = g.commission.reward
    val who = g.roster.get(receiver)
    if (g.mode != Town) refuse(name, g, WrongMode)
    else if (not(isAccepted(g.status))) refuse(name, g, NothingToReport)
    else if (g.status != Completed) refuse(name, g, NotCompleted)
    else if (g.party == Set()) refuse(name, g, NobodyInParty)
    // 報酬が未定のうちは報告できない（契約の事前条件。画面では、先に OpenGuild が起きる）
    else if (not(reward.decided)) refuse(name, g, RewardUndecided)
    else if (reward.items > 0 and (not(g.party.contains(receiver)) or who.status == Lost)) refuse(name, g, InvalidReceiver)
    else if (who.space < reward.items) refuse(name, g, NoRoom)
    else {
      val paid = { ...g, status: Reported,
        roster: g.roster.set(receiver, { ...who, space: who.space - reward.items }),
        guildTrust: { ...g.guildTrust, reports: count(g.guildTrust.reports, g.commission.rank) } }
      val advanced = advance(paid)
      val renewed = renew(advanced, items)
      prompt(name, renewed)
    }
  }

  pure def abandonCommission(g: Game, confirmed: bool, items: int): Outcome =  // [REQ-144][REQ-284][REQ-302]
    if (g.mode != Town) refuse("AbandonCommission", g, WrongMode)
    else if (g.status != Active) refuse("AbandonCommission", g, NoActiveCommission)
    else if (not(confirmed)) refuse("AbandonCommission", g, NeedsConfirmation)
    else {
      val ended = { ...g, status: Abandoned }
      done("AbandonCommission", renew(ended, items))
    }

  // --- ダンジョン ---------------------------------------------------------------
  pure def enterDungeon(g: Game): Outcome =                                    // [REQ-16][REQ-17]
    if (g.mode != Town) refuse("EnterDungeon", g, WrongMode)
    else if (g.status != Active) refuse("EnterDungeon", g, NoActiveCommission)
    else if (not(able(g))) refuse("EnterDungeon", g, NoAbleMember)
    else done("EnterDungeon", { ...g, mode: Exploration })
  pure def toTown(g: Game): Game =                                             // [REQ-141][REQ-143][REQ-256]
    if (g.status != GoalMet) { ...g, mode: Town }
    else { ...g, mode: Town, status: Completed, roster: CHARACTERS.mapBy(c => {
      val who = g.roster.get(c)
      if (g.commission.grantsTitle and g.party.contains(c) and who.status == Ok)
        { ...who, titled: true, abrielUnlocked: who.abrielUnlocked or who.mage }
      else who }) }
  // 倒れた者のうち、すでに死亡していた者はそのまま、ほかは Ok で街に戻る。
  // モデルの Dead は「全滅の前から死亡していた者」なので、LifeStatus は変わらない [REQ-108][REQ-109]
  pure def partyWipe(g: Game, goalMet: bool): Outcome = {                      // [REQ-143]
    val fallen = if (goalMet) { ...g, status: GoalMet } else g
    done("PartyWipe", toTown(fallen))
  }

  // --- 街での準備 ---------------------------------------------------------------
  type Change = Join | Leave | Revive | CreateCharacter | GainLevel | LoseLevel | ChangeClass | MakeRoom | FillRoom
  pure def canPrepare(g: Game, c: int, change: Change): bool = {
    val who = g.roster.get(c)
    g.mode == Town and match change {
      | Join => not(g.party.contains(c))
      | Leave => g.party.contains(c)
      | Revive => who.status == Dead
      | CreateCharacter => who.status == Lost
      | GainLevel => who.status == Ok and not(who.masterLevel)
      | LoseLevel => who.masterLevel
      | ChangeClass => who.status == Ok
      | MakeRoom => who.space < MAX_SPACE
      | FillRoom => who.space > 0
    }
  }
  pure def prepare(g: Game, c: int, change: Change): Outcome = {
    val who = g.roster.get(c)
    val now: Character = match change {
      | Join => who
      | Leave => who
      | Revive => { ...who, status: Ok }
      | CreateCharacter => FRESH
      | GainLevel => { ...who, masterLevel: true }
      | LoseLevel => { ...who, masterLevel: false }
      | ChangeClass => { ...who, mage: not(who.mage), masterLevel: false }     // ABRIEL は失わない [INV-25]
      | MakeRoom => { ...who, space: who.space + 1 }
      | FillRoom => { ...who, space: who.space - 1 }
    }
    done(if (change == CreateCharacter) "CreateCharacter" else "Prepare", { ...g, roster: g.roster.set(c, now),
      party: if (change == Join) g.party.union(Set(c)) else if (change == Leave) g.party.exclude(Set(c)) else g.party })
  }

  // --- セーブと読み込み ---------------------------------------------------------
  pure def toSave(g: Game): SaveData = {                                       // [REQ-111]
    mode: g.mode, roster: g.roster, party: g.party, commissionBoard: g.commissionBoard,
    commission: g.commission, status: g.status, guildTrust: g.guildTrust, serial: g.serial
  }
  pure def fromSave(s: SaveData): Game = {                                     // [REQ-112]
    mode: s.mode, roster: s.roster, party: s.party, commissionBoard: s.commissionBoard,
    commission: s.commission, status: s.status, guildTrust: s.guildTrust, serial: s.serial
  }
  /** C より前のセーブデータの移行（requirements: 古いセーブデータの扱い） */
  pure def migrate(old: OldSaveData): Game = {
    mode: old.mode, roster: old.roster, party: old.party,
    commissionBoard: Set(),                                   // 受けていない依頼は捨て、次に開いたときに作る
    commission: old.commission,
    // ギルドができる前の Completed は、報告済みとみなす。A と B の版の Completed は、報告待ちのまま
    status: if (old.beforeGuild and old.status == Completed) Reported else old.status,
    guildTrust: { stage: Newcomer, reports: { ...NO_REPORTS, minor: old.reported } }, serial: 0
  }
  pure def migratedLedger(old: OldSaveData): Ledger = {
    val titled = CHARACTERS.filter(c => old.roster.get(c).titled)
    { ...NEW_LEDGER, shown: old.commission, entitled: titled, entitledMages: Set(),
      settledBeforeGuild: old.beforeGuild and old.status == Completed,
      lastPaid: if (not(old.beforeGuild) and old.status == Reported) 0 else -1 }
  }

  // --- 状態 -------------------------------------------------------------------
  var game: Game
  var lastResult: Result
  var lastAction: str
  // 渡したファイル（1つだけ覚える）。original と ledger は、INV-21 を確かめるための控え
  var file: { exists: bool, data: SaveData, original: Game, ledger: Ledger }
  var before: Game                                            // 検証用: 直前の Game
  var ledger: Ledger                                          // 検証用

  pure def nextLedger(g: Game, out: Outcome, l: Ledger): Ledger = {
    val h = out.game
    val pays = out.name == "ReportCommission" and (match out.result { | Rejected(why) => false | _ => true })
    val finished = g.mode != Town and h.mode == Town and h.status == Completed
    // 称号の根拠は、格と階数から、モデルの grantsTitle とは別に求める [REQ-256]
    val earns = finished and (h.commission.rank == EvilWizard or (h.commission.rank == NoRank and h.commission.floorCount > 1))
    val winners = if (earns) h.party.filter(c => h.roster.get(c).status == Ok) else Set()
    val reborn = if (out.name == "CreateCharacter") CHARACTERS.filter(c => g.roster.get(c).status == Lost and h.roster.get(c).status == Ok)
      else Set()
    { lastPaid: if (pays) g.commission.terms else l.lastPaid,
      doublePaid: l.doublePaid or (pays and g.commission.terms <= l.lastPaid),
      settledBeforeGuild: l.settledBeforeGuild and h.status == Reported and not(pays),
      shown: if (out.name == "AcceptCommission" and h.status != g.status) h.commission
        else if (h.commission.reward.decided and not(g.commission.reward.decided)) h.commission else l.shown,
      entitled: l.entitled.union(winners).exclude(reborn),
      entitledMages: l.entitledMages.union(winners.filter(c => h.roster.get(c).mage)).exclude(reborn),
      refusedNoRoom: out.result == Rejected(NoRoom) or (l.refusedNoRoom and g.commission.terms == h.commission.terms) }
  }

  // Apalache は引数を使う回数だけ式を写す。大きな式は val で名前を付けてから渡さないと、メモリーが足りなくなる
  action apply(out: Outcome): bool = {
    val o = out
    all {
      game' = o.game, lastResult' = o.result, lastAction' = o.name, before' = game,
      ledger' = nextLedger(game, o, ledger), file' = file,
    }
  }
  /** 別のゲームに替える */
  action replace(name: str, g: Game, l: Ledger): bool = all {
    game' = g, lastResult' = Accepted, lastAction' = name, before' = game, ledger' = l, file' = file,
  }

  pure val NO_FILE = { exists: false, data: toSave(NEW_GAME), original: NEW_GAME, ledger: NEW_LEDGER }
  action init = all {
    game' = NEW_GAME, lastResult' = Accepted, lastAction' = "init", before' = NEW_GAME,
    ledger' = NEW_LEDGER, file' = NO_FILE,
  }

  // --- 操作 -------------------------------------------------------------------
  action newGame(confirmed: bool): bool =                                      // [REQ-116][REQ-165]
    if (confirmed) replace("NewGame", NEW_GAME, NEW_LEDGER) else apply(refuse("NewGame", game, NeedsConfirmation))
  action open(items: int): bool = apply(openGuild(game, items))                // [REQ-280][REQ-285][REQ-295][REQ-296]
  action accept(c: Commission): bool = apply(acceptCommission(game, c))        // [REQ-286][REQ-292]
  action report(receiver: int, items: int): bool = apply(reportCommission(game, receiver, items))  // [REQ-287][REQ-288][REQ-290][REQ-303]
  action abandon(confirmed: bool, items: int): bool = apply(abandonCommission(game, confirmed, items))  // [REQ-144][REQ-302]
  action enter: bool = apply(enterDungeon(game))                               // [REQ-17]
  action meetGoal: bool = all {                                                // [REQ-187][REQ-244][REQ-291]
    game.mode == Exploration, game.status == Active, apply(done("MeetGoal", { ...game, status: GoalMet })),
  }
  action casualty(c: int, fate: LifeStatus): bool = all {                      // 誰かが残っているうちの死亡や消失
    game.mode == Exploration, game.party.contains(c), game.roster.get(c).status == Ok,
    game.party.exists(other => other != c and game.roster.get(other).status == Ok),
    apply(done("Casualty", { ...game, roster: game.roster.set(c, { ...game.roster.get(c), status: fate }) })),
  }
  action returnToTown: bool = all {                                            // [REQ-26][REQ-143]
    game.mode == Exploration, apply(done("ReturnToTown", toTown(game))),
  }
  action wipe(goalMet: bool): bool = all { game.mode == Exploration, apply(partyWipe(game, goalMet)) }  // [REQ-108][REQ-109]
  action camp: bool = all { game.mode == Exploration, apply(done("EnterCamp", { ...game, mode: Camp })) }
  action leaveCamp: bool = all { game.mode == Camp, apply(done("LeaveCamp", { ...game, mode: Exploration })) }
  action townLife(c: int, change: Change): bool = all { canPrepare(game, c, change), apply(prepare(game, c, change)) }

  action saveGame(delivered: bool): bool =                                     // [REQ-111][REQ-113][REQ-115]
    if (game.mode == Exploration) apply(refuse("SaveGame", game, WrongMode))
    else if (not(delivered)) apply(refuse("SaveGame", game, DownloadFailed))
    else all {
      file' = { exists: true, data: toSave(game), original: game, ledger: ledger },
      game' = game, lastResult' = Accepted, lastAction' = "SaveGame", before' = game, ledger' = ledger,
    }
  action loadGame(confirmed: bool): bool =                                     // [REQ-112][REQ-116]
    if (not(file.exists)) apply(refuse("LoadGame", game, NoFile))
    else if (not(confirmed)) apply(refuse("LoadGame", game, NeedsConfirmation))
    else replace("LoadGame", fromSave(file.data), file.ledger)
  action loadBrokenFile: bool = apply(refuse("LoadGame", game, BrokenFile))    // [REQ-114]
  action loadOldGame(old: OldSaveData): bool = replace("LoadOldGame", migrate(old), migratedLedger(old))

  /** 古いセーブデータとしてあり得るもの */
  pure def validOld(old: OldSaveData): bool = and {
    old.mode == (if (old.status == GoalMet) Camp else if (old.status == Active) old.mode else Town),
    old.mode == Exploration implies false,
    old.status == NoCommission iff old.commission == NO_COMMISSION,
    old.status != NoCommission implies old.commission.floorCount > 0,
    // ギルドができる前: 報告はなく、階数は5以上、報酬は決まっていない
    old.beforeGuild implies and {
      old.status != Reported, old.reported == 0, not(old.commission.reward.decided),
      old.status != NoCommission implies old.commission.floorCount == 5,
    },
    // A と B の版で、前からの依頼のまま一度もギルドを開いていなければ、報酬は未定のまま
    (not(old.beforeGuild) and not(old.commission.reward.decided)) implies
      (old.status != Reported and old.status != Abandoned and (old.status == NoCommission or old.commission.floorCount == 5)),
    old.status == Reported implies old.reported > 0,
  }
  action loadAnyOldGame: bool = {
    nondet beforeGuild = Set(true, false).oneOf()
    nondet oldMode = Set(Town, Camp).oneOf()
    nondet oldStatus = Set(NoCommission, Active, GoalMet, Completed, Reported, Abandoned).oneOf()
    nondet decided = Set(true, false).oneOf()
    nondet items = 0.to(MAX_SPACE).oneOf()
    nondet floorCount = Set(1, 5).oneOf()
    nondet reported = 0.to(MINOR_NEEDED + 1).oneOf()
    nondet masterLevel = Set(true, false).oneOf()
    nondet titled = Set(true, false).oneOf()
    val commission: Commission = if (oldStatus == NoCommission) NO_COMMISSION else
      { terms: 0, rank: NoRank, reward: { decided: decided, items: if (decided) items else 0 },
        floorCount: floorCount, grantsTitle: floorCount > 1 }                  // [REQ-256]
    val old: OldSaveData = { beforeGuild: beforeGuild, mode: oldMode, party: Set(1), commission: commission,
      status: oldStatus, reported: reported,
      roster: CHARACTERS.mapBy(c => if (c == 1) { ...FRESH, masterLevel: masterLevel, titled: titled } else FRESH) }
    all { validOld(old), loadOldGame(old) }
  }

  /** 一覧にない依頼（受けようとすると拒否される） */
  pure def stale(g: Game): Commission = offer(Minor, g.serial + 1, 0)
  action guildStep = {
    nondet items = 0.to(MAX_SPACE).oneOf()
    nondet receiver = CHARACTERS.oneOf()
    nondet confirmed = Set(true, false).oneOf()
    nondet c = game.commissionBoard.union(Set(stale(game))).oneOf()
    any { open(items), accept(c), report(receiver, items), abandon(confirmed, items) }
  }
  action dungeonStep = {
    nondet c = CHARACTERS.oneOf()
    nondet fate = Set(Dead, Lost).oneOf()
    nondet goalMet = Set(true, false).oneOf()
    any { enter, meetGoal, casualty(c, fate), returnToTown, wipe(goalMet and game.status == Active), camp, leaveCamp }
  }
  action townStep = {
    nondet c = CHARACTERS.oneOf()
    nondet change = Set(Join, Leave, Revive, CreateCharacter, GainLevel, LoseLevel, ChangeClass, MakeRoom, FillRoom).oneOf()
    townLife(c, change)
  }
  /** 編成と消失に絞る（reachNoReceiver の確認用。乱数の step では、ほとんど起きない） */
  action partyStep = any {
    guildStep, dungeonStep,
    {
      nondet c = CHARACTERS.oneOf()
      nondet change = Set(Join, Leave).oneOf()
      townLife(c, change)
    },
  }
  action fileStep = {
    nondet confirmed = Set(true, false).oneOf()
    nondet delivered = Set(true, false).oneOf()
    any { saveGame(delivered), loadGame(confirmed), loadBrokenFile, loadAnyOldGame, newGame(confirmed) }
  }
  action step = any { guildStep, dungeonStep, townStep, fileStep }

  // --- 行き詰まらないことの確認 -------------------------------------------------
  // 「次へ進むための操作」だけをする遊び方 quest と、Legend までの残り distance を決める。
  // どの状態でも quest が起きて受け付けられ、distance が減るなら、どこからでも Legend に着く。
  // 前提: 1人目を、街でいつでも生き返らせるか作り直し、マスターレベルにし、持ち物を空けられ、目的はいつか果たせる
  pure def advancing(s: TrustStage): CommissionRank = table(s)._1
  pure def ready(g: Game): bool = {
    val who = g.roster.get(1)
    who.status == Ok and who.masterLevel and who.space == MAX_SPACE and g.party.contains(1)
  }
  pure def getReady(g: Game): Outcome = {
    val who = g.roster.get(1)
    prepare(g, 1, if (who.status == Dead) Revive else if (who.status == Lost) CreateCharacter
      else if (not(who.masterLevel)) GainLevel else if (who.space < MAX_SPACE) MakeRoom else Join)
  }
  // 受ける依頼は、次へ進むためのもの。件数だけ満たしてレベルが足りなかったときは、open で段階が進む
  action quest = {
    nondet choice = game.commissionBoard.union(Set(stale(game))).oneOf()
    any {
      leaveCamp,
      meetGoal,
      all { game.status == GoalMet, returnToTown },
      all { game.mode == Town, not(ready(game)), apply(getReady(game)) },
      all { game.mode == Town, ready(game), any {
        all { game.status == Active, enter },
        all { game.status == Completed, game.commission.reward.decided, report(1, 1) },
        all { game.status == Completed, not(game.commission.reward.decided), open(1) },
        all { not(isAccepted(game.status)), game.commissionBoard == Set() or canAdvance(game), open(1) },
        all { not(isAccepted(game.status)), game.commissionBoard != Set(), not(canAdvance(game)),
              choice.rank == advancing(game.guildTrust.stage), choice != stale(game), accept(choice) },
      } },
    }
  }

  pure def atLeastZero(n: int): int = if (n > 0) n else 0
  /** Legend までに報告する、次へ進むための依頼の数 */
  pure def remaining(t: GuildTrust): int = {
    val o = order(t.stage)
    (if (o <= 0) atLeastZero(MINOR_NEEDED - t.reports.minor) else 0) + (if (o <= 1) MAIN_NEEDED - t.reports.main else 0)
      + (if (o <= 2) OMEN_NEEDED - t.reports.omen else 0) + (if (o <= 3) 1 else 0) + (if (o <= 4) 1 else 0) + (if (o <= 5) 1 else 0)
  }
  pure def distance(g: Game): int = {
    val who = g.roster.get(1)
    val unready = (if (who.status != Ok) 1 else 0) + (if (who.masterLevel and who.status != Lost) 0 else 1)
      + (if (who.status == Lost) MAX_SPACE else MAX_SPACE - who.space) + (if (g.party.contains(1)) 0 else 1)
    val leg =
      if (not(isAccepted(g.status))) (if (enoughReports(g.guildTrust)) 9
        else if (g.commissionBoard == Set()) 8 else 7)
      else (if (g.mode == Camp) 5 else if (g.mode == Exploration) 4 else if (g.status == Active) 6 else 0)
        - (if (g.mode != Town and g.status == GoalMet) 1 else 0) + (if (g.status == Completed and g.commission.reward.decided) 1 else 0)
        + (if (g.status == Completed and not(g.commission.reward.decided)) 2 else 0)
        + (if (not(enoughReports(g.guildTrust)) and (g.commission.rank == advancing(g.guildTrust.stage) or g.commission.rank == NoRank)) 0 else 10)
    1000 * remaining(g.guildTrust) + 10 * leg + unready
  }
  /** ほとんど quest で、ときどきほかの操作を混ぜて深い段階まで進める（乱数の実行用） */
  action questStep = {
    nondet dice = 1.to(10).oneOf()
    if (dice <= 8) quest
    else any { guildStep, dungeonStep, townStep, all { dice == 10, fileStep } }
  }

  // --- 帰納法の仮定 -------------------------------------------------------------
  // step で保たれ、init で成り立つ（wellFormed は invariant）ので、到達できる状態は全て満たす。
  // anyState は wellFormed を満たす全ての状態を作るので、そこから1ステップ調べれば、ステップ数に限りなく確かめたことになる
  pure def ranksFollowTable(board: Set[Commission], s: TrustStage): bool = {
    val ranks = table(s)
    OFFERED_RANKS.forall(r => board.filter(c => c.rank == r).size()
      == (if (ranks._1 == r) 1 else 0) + (if (ranks._2 == r) 1 else 0) + (if (ranks._3 == r) 1 else 0))
  }
  pure def reportsFitStage(t: GuildTrust): bool = {
    val o = order(t.stage)
    val r = t.reports
    and {
      r.minor >= 0, r.main >= 0, r.omen >= 0, r.evilWizard >= 0, r.rabbit >= 0, r.beast >= 0,
      o >= 1 implies r.minor >= MINOR_NEEDED, o < 1 implies r.main == 0,
      o >= 2 implies r.main >= MAIN_NEEDED, o == 1 implies r.main < MAIN_NEEDED, o < 2 implies r.omen == 0,
      o >= 3 implies r.omen >= OMEN_NEEDED, o == 2 implies r.omen < OMEN_NEEDED,
      o >= 4 iff r.evilWizard > 0, o >= 5 iff r.rabbit > 0, o >= 6 iff r.beast > 0,
    }
  }
  pure def isOffer(c: Commission): bool = and {
    c.rank != NoRank, 0 <= c.reward.items, c.reward.items <= MAX_SPACE, c == offer(c.rank, c.terms, c.reward.items),
  }
  pure def isLegacy(c: Commission): bool = and {                               // C より前に受けた依頼
    c.rank == NoRank, c.terms == 0, c.floorCount == 1 or c.floorCount == 5, c.grantsTitle == (c.floorCount > 1),
    0 <= c.reward.items, c.reward.items <= MAX_SPACE, c.reward.decided or c.reward.items == 0,
  }
  pure def wellFormed(g: Game, l: Ledger): bool = and {
    g.party.subseteq(CHARACTERS), l.entitled.subseteq(CHARACTERS), l.entitledMages.subseteq(CHARACTERS),
    CHARACTERS.forall(c => 0 <= g.roster.get(c).space and g.roster.get(c).space <= MAX_SPACE),
    g.mode != Town implies (g.status == Active or g.status == GoalMet) and able(g),
    g.mode == Town implies g.status != GoalMet,
    reportsFitStage(g.guildTrust),
    g.serial >= 0, g.commission.terms <= g.serial, l.lastPaid >= -1, l.lastPaid <= g.serial,
    if (g.status == NoCommission) g.commission == NO_COMMISSION else isOffer(g.commission) or isLegacy(g.commission),
    g.commission.terms != 0 or g.commission.rank == NoRank,
    // 一覧
    g.commissionBoard == Set() or g.commissionBoard.size() == 3,
    g.commissionBoard.forall(c => c.terms <= g.serial and c.terms > l.lastPaid),
    g.commissionBoard.forall(c => c == g.commission or (isOffer(c) and c.terms > 0 and c.terms != g.commission.terms)),
    g.commissionBoard.forall(c => g.commissionBoard.forall(d => c.terms == d.terms implies c == d)),
    if (isAccepted(g.status)) and {
      g.commission.terms > l.lastPaid,
      g.commissionBoard != Set() implies g.commissionBoard.contains(g.commission),
      g.commissionBoard == Set() implies g.commission.rank == NoRank,
      g.commission.rank == NoRank implies g.guildTrust.stage == Newcomer,
      g.commissionBoard != Set() implies g.commission.reward.decided,
      if (g.commission.rank == NoRank) g.commissionBoard.forall(c => c == g.commission or c.rank == Minor)
      else ranksFollowTable(g.commissionBoard, g.guildTrust.stage),
      l.shown == g.commission,
    } else and {
      not(g.commissionBoard.contains(g.commission)),
      g.commissionBoard != Set() implies ranksFollowTable(g.commissionBoard, g.guildTrust.stage),
      g.commissionBoard == Set() implies g.guildTrust.stage == Newcomer,
    },
    // 記録
    not(l.doublePaid),
    l.settledBeforeGuild implies g.status == Reported and g.commission.rank == NoRank,
    (g.status == Reported and not(l.settledBeforeGuild)) iff l.lastPaid == g.commission.terms,
    CHARACTERS.forall(c => g.roster.get(c).titled == l.entitled.contains(c)),
    CHARACTERS.forall(c => g.roster.get(c).abrielUnlocked == l.entitledMages.contains(c)),
  }
  action anyState = {
    nondet mode = Set(Town, Exploration, Camp).oneOf()
    nondet party = CHARACTERS.powerset().oneOf()
    nondet fates = CHARACTERS.setOfMaps(Set(Ok, Dead, Lost)).oneOf()
    nondet masters = CHARACTERS.powerset().oneOf()
    nondet spaces = CHARACTERS.setOfMaps(0.to(MAX_SPACE)).oneOf()
    nondet mages = CHARACTERS.powerset().oneOf()
    nondet entitled = CHARACTERS.powerset().oneOf()
    nondet entitledMages = CHARACTERS.powerset().oneOf()
    nondet stage = Set(Newcomer, Trusted, Omens, WizardHunt, RabbitHunt, BeastHunt, Legend).oneOf()
    nondet minor = Int.oneOf()
    nondet main = Int.oneOf()
    nondet omen = Int.oneOf()
    nondet evilWizard = Int.oneOf()
    nondet rabbit = Int.oneOf()
    nondet beast = Int.oneOf()
    nondet status = Set(NoCommission, Active, GoalMet, Completed, Reported, Abandoned).oneOf()
    nondet serial = Int.oneOf()
    nondet lastPaid = Int.oneOf()
    nondet t1 = Int.oneOf()
    nondet t2 = Int.oneOf()
    nondet t3 = Int.oneOf()
    nondet t4 = Int.oneOf()
    nondet i1 = 0.to(MAX_SPACE).oneOf()
    nondet i2 = 0.to(MAX_SPACE).oneOf()
    nondet i3 = 0.to(MAX_SPACE).oneOf()
    nondet i4 = 0.to(MAX_SPACE).oneOf()
    nondet rank4 = OFFERED_RANKS.union(Set(NoRank)).oneOf()
    nondet floors4 = Set(1, 5).oneOf()
    nondet decided4 = Set(true, false).oneOf()
    nondet boardKind = Set("none", "fresh", "legacy").oneOf()                  // 未作成 / 表のとおり / 前からの依頼を含む
    nondet chosen = 1.to(4).oneOf()                                            // 受けた依頼は、一覧の何件目か。4 は一覧にない
    nondet settled = Set(true, false).oneOf()
    nondet fromFile = Set(true, false).oneOf()
    val ranks = table(stage)
    val other: Commission = if (status == NoCommission) NO_COMMISSION
      else if (rank4 != NoRank) offer(rank4, t4, i4)
      else { terms: 0, rank: NoRank, reward: { decided: decided4, items: if (decided4) i4 else 0 },
        floorCount: floors4, grantsTitle: floors4 > 1 }
    val commission = if (boardKind != "fresh" or chosen == 4) other
      else if (chosen == 1) offer(ranks._1, t1, i1) else if (chosen == 2) offer(ranks._2, t2, i2) else offer(ranks._3, t3, i3)
    val g: Game = {
      mode: mode, party: party, commission: commission, status: status, serial: serial,
      roster: CHARACTERS.mapBy(c => { status: fates.get(c), masterLevel: masters.contains(c), space: spaces.get(c),
        mage: mages.contains(c), titled: entitled.contains(c), abrielUnlocked: entitledMages.contains(c) }),
      guildTrust: { stage: stage, reports: { minor: minor, main: main, omen: omen, evilWizard: evilWizard, rabbit: rabbit, beast: beast } },
      commissionBoard: if (boardKind == "none") Set()
        else if (boardKind == "legacy") Set(commission, offer(Minor, t1, i1), offer(Minor, t2, i2))
        else Set(offer(ranks._1, t1, i1), offer(ranks._2, t2, i2), offer(ranks._3, t3, i3)) }
    val l: Ledger = { lastPaid: lastPaid, doublePaid: false, settledBeforeGuild: settled,
      shown: if (isAccepted(status)) commission else NO_COMMISSION,            // 受けていない間の shown は、どこにも使わない
      entitled: entitled, entitledMages: entitledMages, refusedNoRoom: false }
    all {
      wellFormed(g, l),
      // 読み込みの結果は今の game によらないので、「今の状態」か「ファイルの中身」のどちらかを任意にすれば足りる
      fromFile implies mode != Exploration,
      game' = if (fromFile) NEW_GAME else g, before' = if (fromFile) NEW_GAME else g,
      ledger' = if (fromFile) NEW_LEDGER else l,
      file' = if (fromFile) { exists: true, data: toSave(g), original: g, ledger: l } else NO_FILE,
      lastResult' = Accepted, lastAction' = "init",
    }
  }

  // --- 不変条件 -----------------------------------------------------------------
  pure def onBoard(g: Game, r: CommissionRank): int = g.commissionBoard.filter(c => c.rank == r).size()
  val anotherGame: bool = Set("NewGame", "LoadGame", "LoadOldGame").contains(lastAction)   // 別のゲームに替わった
  val stageOrder: int = order(game.guildTrust.stage)
  val boardCreated: bool = game.commissionBoard != Set()
  val legacyAccepted: bool = isAccepted(game.status) and game.commission.rank == NoRank
  val accepted: bool = match lastResult { | Rejected(why) => false | _ => true }
  val statusChanged: bool = game.status != before.status or game.commission.terms != before.commission.terms

  invariant inductive = wellFormed(game, ledger)
  // [INV-33] 受けている依頼があるうちは、別の依頼に替わらない
  invariant inv33 = (not(anotherGame) and isAccepted(before.status)) implies
    (game.commission.terms == before.commission.terms or not(boardCreated) and before.commission == game.commission)
  invariant inv34 = and {                                                      // [INV-34]
    not(ledger.doublePaid),
    not(ledger.settledBeforeGuild) implies ((game.status == Reported) iff (ledger.lastPaid == game.commission.terms)),
  }
  invariant inv35 = boardCreated implies and {                                 // [INV-35]
    game.commissionBoard.size() == 3, isAccepted(game.status) implies game.commissionBoard.contains(game.commission),
  }
  invariant inv36 = (isAccepted(game.status) or game.status == Reported and not(anotherGame) and before.status == Completed)
    implies (game.commission == ledger.shown)                                  // [INV-36]
  invariant inv40 = not(anotherGame) implies order(before.guildTrust.stage) <= stageOrder   // [INV-40]
  invariant inv41 = (not(isAccepted(game.status)) and boardCreated and 1 <= stageOrder and stageOrder <= 5) implies   // [INV-41]
    onBoard(game, advancing(game.guildTrust.stage)) == 1
  invariant inv43 = boardCreated implies and {                                 // [INV-43] 前からの依頼があっても成り立つ
    stageOrder <= 4 implies onBoard(game, Minor) >= 1,
    onBoard(game, EvilWizard) == (if (stageOrder >= 3) 1 else 0),
    onBoard(game, RabbitSlaying) == (if (stageOrder >= 4) 1 else 0),
    onBoard(game, BeastSlaying) == (if (stageOrder >= 5) 1 else 0),
  }
  invariant boardFollowsTable = (boardCreated and not(legacyAccepted)) implies  // glossary: 信頼の段階の表
    ranksFollowTable(game.commissionBoard, game.guildTrust.stage)
  invariant inv20 = lastAction == "PartyWipe" implies and {                    // [INV-20]
    game.mode == Town, game.commissionBoard == before.commissionBoard, game.commission == before.commission,
    game.guildTrust == before.guildTrust, game.status == before.status or game.status == Completed,
    CHARACTERS.forall(c => game.roster.get(c).space == before.roster.get(c).space),
  }
  invariant inv21 = and {                                                      // [INV-21]
    (lastAction == "SaveGame" and lastResult == Accepted) implies (game == before and game.mode != Exploration),
    (lastAction == "LoadGame" and lastResult == Accepted) implies (game == file.original),
  }
  invariant inv25 = CHARACTERS.forall(c => and {                               // [INV-25][REQ-256]
    game.roster.get(c).titled == ledger.entitled.contains(c),
    game.roster.get(c).abrielUnlocked == ledger.entitledMages.contains(c),
  })
  // 依頼の状態の図（glossary）。Completed からは報告でしか抜けない
  invariant statusDiagram = (not(anotherGame) and statusChanged) implies or {
    lastAction == "AcceptCommission" and not(isAccepted(before.status)) and game.status == Active,
    lastAction == "MeetGoal" and before.status == Active and game.status == GoalMet,
    lastAction == "ReturnToTown" and before.status == GoalMet and game.status == Completed,
    lastAction == "PartyWipe" and (before.status == Active or before.status == GoalMet) and game.status == Completed,
    lastAction == "AbandonCommission" and before.status == Active and game.status == Abandoned,
    lastAction == "ReportCommission" and before.status == Completed and game.status == Reported,
  }
  // [REQ-286][REQ-290][REQ-303] 拒否したら、何も変わらない
  invariant rejectionKeepsGame = match lastResult { | Rejected(why) => game == before | _ => true }
  // [REQ-288] 報告では、決まっていた数の品だけが渡る。持ち物の空きを超えない [REQ-303]
  invariant req288 = and {
    CHARACTERS.forall(c => 0 <= game.roster.get(c).space and game.roster.get(c).space <= MAX_SPACE),
    (lastAction == "ReportCommission" and accepted) implies (before.commission.reward.decided and
      before.roster.get(1).space + before.roster.get(2).space - game.roster.get(1).space - game.roster.get(2).space
        == before.commission.reward.items),
  }
  // 報告した数は、報告で1つだけ増える。C より前に受けた依頼は、小さな依頼として数える（古いセーブデータの扱い）
  pure def total(r: Reports): int = r.minor + r.main + r.omen + r.evilWizard + r.rabbit + r.beast
  invariant reportsCounted = not(anotherGame) implies and {
    total(game.guildTrust.reports) - total(before.guildTrust.reports)
      == (if (lastAction == "ReportCommission" and accepted) 1 else 0),
    (lastAction == "ReportCommission" and accepted and game.commission.rank == NoRank) implies
      game.guildTrust.reports.minor == before.guildTrust.reports.minor + 1,
  }
  // ギルドができる前に達成したシナリオは、報告済みとみなし、報酬を出さない（古いセーブデータの扱い）
  invariant settledStaysReported = ledger.settledBeforeGuild implies game.status == Reported
  // [REQ-143] 街にいる間、目的を果たしたまま報告待ちになっていない依頼はない
  invariant req143 = game.mode == Town implies game.status != GoalMet
  invariant req284 = (lastAction == "AbandonCommission" or lastAction == "ReportCommission") and statusChanged implies
    (boardCreated and game.commissionBoard.intersect(before.commissionBoard) == Set())      // [REQ-284]
  invariant req302 = lastAction == "AbandonCommission" implies game.guildTrust == before.guildTrust   // [REQ-302]
  // [REQ-295] 段階は1つずつ進み、進んだ直後に次の条件を満たしていることはない。開いた後に、進み残しはない
  invariant req295 = and {
    not(anotherGame) implies stageOrder <= order(before.guildTrust.stage) + 1,
    (stageOrder != order(before.guildTrust.stage) and not(anotherGame)) implies
      ((lastAction == "ReportCommission" or lastAction == "OpenGuild") and not(canAdvance(game))),
    (lastAction == "OpenGuild" and game.mode == Town and not(isAccepted(game.status))) implies not(canAdvance(game)),
    (lastAction == "ReportCommission" and accepted) implies not(canAdvance(game)),
    // レベルを調べるのは、駆け出しを抜けるときだけ（1回だけ）
    (lastAction == "ReportCommission" and accepted and stageOrder > 0) implies not(enoughReports(game.guildTrust)),
    // 駆け出しを抜けるのは、件数とマスターレベルの両方が揃ったときだけ
    (not(anotherGame) and before.guildTrust.stage == Newcomer and stageOrder > 0) implies
      (game.guildTrust.reports.minor >= MINOR_NEEDED and game.party.exists(c => game.roster.get(c).masterLevel)),
  }
  invariant req285 = (lastAction == "OpenGuild" and game.mode == Town) implies   // [REQ-285]
    (boardCreated and (isAccepted(game.status) implies game.commission.reward.decided))
  // 行き詰まらない: quest の1つの操作は、必ず受け付けられ、Legend までの残りを減らす。
  // quest が起きないのは、依頼を受けておらず、次へ進むための依頼が一覧にないときだけで、それは questPossible が否定する。
  // questAdvances は quest だけで動かしたときの性質なので、--step=quest と一緒に INV で指定する
  val questAdvances: bool = (lastAction != "init" and before.guildTrust.stage != Legend) implies and {
    0 <= distance(game), distance(game) < distance(before),
    match lastResult { | Rejected(why) => false | _ => true },
  }
  invariant questPossible = and {
    (not(isAccepted(game.status)) and boardCreated) implies onBoard(game, advancing(game.guildTrust.stage)) >= 1,
    game.mode != Town implies (game.status == Active or game.status == GoalMet),
    game.mode == Town implies game.status != GoalMet,
  }

  // --- 到達してほしい状態 ---------------------------------------------------------
  val reported: bool = lastAction == "ReportCommission" and game.status == Reported
  observation reachTrusted = game.guildTrust.stage == Trusted
  observation reachOmens = game.guildTrust.stage == Omens
  observation reachWizardHunt = game.guildTrust.stage == WizardHunt
  observation reachRabbitHunt = game.guildTrust.stage == RabbitHunt
  observation reachBeastHunt = game.guildTrust.stage == BeastHunt
  observation reachLegend = game.guildTrust.stage == Legend
  observation reachReportAgain = reported and before.guildTrust.stage == Legend            // [REQ-299][REQ-300][REQ-301]
  observation reachAdvanceOnOpen = lastAction == "OpenGuild" and game.guildTrust.stage != before.guildTrust.stage  // [REQ-295]
  observation reachLevelShort = lastResult == LevelShort                                   // [REQ-296]
  observation reachWipeWithGoal = lastAction == "PartyWipe" and before.status == GoalMet   // [REQ-143]
  observation reachMutualKill = lastAction == "PartyWipe" and before.status == Active and game.status == Completed
  observation reachTitle = game.commission.rank == EvilWizard and game.roster.get(1).titled  // [REQ-256]
  observation reachNoRoom = lastResult == Rejected(NoRoom)                                 // [REQ-303]
  observation reachPaidAfterMakingRoom = reported and ledger.refusedNoRoom      // [REQ-288][REQ-303]
  observation reachNobodyInParty = lastResult == Rejected(NobodyInParty)                   // [REQ-290]
  // 品のある報酬を受け取れる者が、パーティに誰もいない（全員 Lost）
  observation reachNoReceiver = lastResult == Rejected(InvalidReceiver) and game.party.forall(c => game.roster.get(c).status == Lost)
  observation reachLegacyReported = reported and game.commission.rank == NoRank            // 古いセーブデータの扱い
  observation reachLegacyTitle = lastAction == "ReturnToTown" and game.commission.rank == NoRank and game.roster.get(1).titled
  observation reachLegacyUndecided = game.status == Completed and not(game.commission.reward.decided)
  observation reachLegacyAdvance = reachLegacyReported and game.guildTrust.stage == Trusted
}
