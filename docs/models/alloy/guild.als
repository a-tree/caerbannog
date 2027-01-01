/*
 * 冒険者ギルドの依頼の一覧と信頼の段階（ある瞬間のスナップショット）。Issue #144
 *
 * 仕様の正は docs/requirements/。実行は task alloy FILE=docs/models/alloy/guild.als
 * ダンジョンとシナリオの中身は domain.als にあり、ここでは使わない。
 * 段階が進むこと、一覧の作り直し、報酬の支払いは時間の流れなので、Quint で扱う。
 *
 * run / check の expect の読み方は assertions.als と同じ。名前が hole_ で始まるものは、仕様に残っている穴を示す。
 * 仕様を直したら、expect も見直す
 */
module guild

/** 信頼の段階（glossary: 信頼の段階）。enum なので、この順に並ぶ */
enum TrustStage { Newcomer, Trusted, Omens, WizardHunt, RabbitHunt, BeastHunt, Legend }

abstract sig CommissionRank {}
one sig Minor, Main, Omen, EvilWizard extends CommissionRank {}
/** おまけ。INV-43 が2つの討伐を別々に数えるので分ける */
abstract sig Epilogue extends CommissionRank {}
one sig RabbitSlaying, BeastSlaying extends Epilogue {}

abstract sig CommissionStatus {}
one sig Offered, Active, GoalMet, Completed, Reported, Abandoned extends CommissionStatus {}

sig Commission { rank: one CommissionRank, status: one CommissionStatus }
/** 中身のシナリオがワープ先を持つ（domain.als の Scenario.warpDestinations） */
sig WithWarpDestinations in Commission {}
/** 格と信頼ができる前（作る順番の C より前、またはギルドができる前）に作った依頼 */
sig LegacyCommission in Commission {}

sig CommissionBoard { commissions: set Commission }

/** commissionBoard が空なら、一覧は未作成 */
one sig Game { guildTrust: one TrustStage, commissionBoard: lone CommissionBoard }

fact BoardStructure { CommissionBoard = Game.commissionBoard }

fun accepted: set Commission { status.(Active + GoalMet + Completed) }       // 受けている依頼
fun listed: set Commission { Game.commissionBoard.commissions }
fun listedOf[r: CommissionRank]: set Commission { listed & rank.r }
pred from[s: TrustStage] { Game.guildTrust in s.*next }                       // 段階が s 以上
pred upTo[s: TrustStage] { Game.guildTrust in s.*prev }                       // 段階が s 以下

-------------------------------------------------------------------------------
-- 信頼の段階ごとの一覧の表（glossary: 信頼の段階）
-------------------------------------------------------------------------------

/** 表にある格と件数。書いていない格は 0 件 */
fun table: TrustStage -> CommissionRank -> Int {
  Newcomer -> Minor -> 3
  + Trusted -> (Main -> 1 + Minor -> 2)
  + Omens -> (Omen -> 1 + Main -> 1 + Minor -> 1)
  + WizardHunt -> (EvilWizard -> 1 + Main -> 1 + Minor -> 1)
  + RabbitHunt -> (RabbitSlaying -> 1 + EvilWizard -> 1 + Minor -> 1)
  + (BeastHunt + Legend) -> (BeastSlaying -> 1 + RabbitSlaying -> 1 + EvilWizard -> 1)
}

pred boardFollowsTable {
  some Game.commissionBoard
  all r: CommissionRank | #listedOf[r] = (some table[Game.guildTrust][r] implies table[Game.guildTrust][r] else 0)
}

/** 次の段階へ進むために報告する依頼の格（表の「次へ進む条件」の列） */
fun advancing: TrustStage -> CommissionRank {
  Newcomer -> Minor + Trusted -> Main + Omens -> Omen + WizardHunt -> EvilWizard
    + RabbitHunt -> RabbitSlaying + BeastHunt -> BeastSlaying
}

-------------------------------------------------------------------------------
-- 不変条件
-------------------------------------------------------------------------------

pred inv33 { lone accepted }  // [INV-33]

pred inv35 {  // [INV-35] 文面どおり。一覧が未作成でも、受けている依頼は一覧の中にある
  some Game.commissionBoard implies #listed = 3
  accepted in listed
}
/** INV-35 の2文目を「作成済みの一覧には」と読む */
pred inv35WhenCreated {
  some Game.commissionBoard implies #listed = 3 and accepted in listed
}

pred inv38 { no rank.Minor & WithWarpDestinations }  // [INV-38]

pred inv41 {  // [INV-41]
  no accepted and some Game.commissionBoard and from[Trusted] and upTo[BeastHunt] implies
    one listedOf[advancing[Game.guildTrust]]
}

pred inv43 {  // [INV-43]
  some Game.commissionBoard implies {
    upTo[RabbitHunt] implies some listedOf[Minor]
    from[WizardHunt] implies one listedOf[EvilWizard]
    from[RabbitHunt] implies one listedOf[RabbitSlaying]
    from[BeastHunt] implies one listedOf[BeastSlaying]
  }
}

pred boardInvariants { inv33 and inv35 and inv41 and inv43 }

-------------------------------------------------------------------------------
-- 検証
-------------------------------------------------------------------------------

/** どの段階にも、表のとおりで、全ての不変条件を満たす一覧がある（依頼を1件受けている） */
pred example[s: TrustStage] {
  Game.guildTrust = s and boardFollowsTable and boardInvariants and inv38 and one accepted
}
run newcomerExample { example[Newcomer] } for 3 but 1 CommissionBoard, 4 Int expect 1
run trustedExample { example[Trusted] } for 3 but 1 CommissionBoard, 4 Int expect 1
run omensExample { example[Omens] } for 3 but 1 CommissionBoard, 4 Int expect 1
run wizardHuntExample { example[WizardHunt] } for 3 but 1 CommissionBoard, 4 Int expect 1
run rabbitHuntExample { example[RabbitHunt] } for 3 but 1 CommissionBoard, 4 Int expect 1
run beastHuntExample { example[BeastHunt] } for 3 but 1 CommissionBoard, 4 Int expect 1
run legendExample { example[Legend] } for 3 but 1 CommissionBoard, 4 Int expect 1

/** 表のとおりの一覧は、どの段階でも、INV-35 の「ちょうど3件」と、INV-41 と INV-43 を満たす */
check tableSatisfiesInvariants {
  boardFollowsTable implies #listed = 3 and inv41 and inv43
} for 5 but 1 CommissionBoard, 4 Int expect 0

/** 受けている依頼があっても、表のとおりなら、次へ進むための依頼は1件ある（INV-41 の前提「受けている依頼がなく」は要らない） */
check tableGivesAdvancingWhileAccepted {
  boardFollowsTable and from[Trusted] and upTo[BeastHunt] implies one listedOf[advancing[Game.guildTrust]]
} for 5 but 1 CommissionBoard, 4 Int expect 0

/** RabbitHunt からは、不変条件だけで一覧の中身が表のとおりに決まる */
check invariantsGiveTableFromRabbitHunt {
  some Game.commissionBoard and inv35 and inv43 and from[RabbitHunt] implies boardFollowsTable
} for 5 but 1 CommissionBoard, 4 Int expect 0
/** それより前の段階では決まらない。表は不変条件より細かい */
check hole_invariantsLooserThanTable {
  some Game.commissionBoard and boardInvariants implies boardFollowsTable
} for 5 but 1 CommissionBoard, 4 Int expect 1
/** 特に、まだ出てはいけない討伐が一覧にあることを、どの不変条件も禁じていない（表だけが禁じる） */
check hole_earlyBossCommission {
  some Game.commissionBoard and boardInvariants implies {
    some listedOf[EvilWizard] implies from[WizardHunt]
    some listedOf[RabbitSlaying] implies from[RabbitHunt]
    some listedOf[BeastSlaying] implies from[BeastHunt]
  }
} for 5 but 1 CommissionBoard, 4 Int expect 1

/** 古いセーブデータ: 受けている依頼があり、一覧は未作成（REQ-285）。文面どおりの INV-35 では、あり得ない状態になる */
pred oldSave { no Game.commissionBoard and one accepted and Game.guildTrust = Newcomer }
run hole_oldSaveBreaksInv35 { oldSave and inv35 } for 3 but 1 CommissionBoard, 4 Int expect 0
/** 2文目を「作成済みの一覧には」と読めば成り立つ */
run oldSaveWithInv35WhenCreated { oldSave and inv35WhenCreated and inv33 and inv41 and inv43 }
  for 3 but 1 CommissionBoard, 4 Int expect 1

/** 前からの依頼（ワープ先を持つ）を受けたまま、一覧ができている */
pred legacyOnBoard {
  Game.guildTrust = Newcomer and some Game.commissionBoard
  one accepted and accepted in LegacyCommission & WithWarpDestinations
}
/** その依頼の格は決まっていない。表のとおり（小さな依頼 3）にすると INV-38 に反する */
run hole_legacyRankAgainstTable { legacyOnBoard and boardInvariants and inv38 and boardFollowsTable }
  for 3 but 1 CommissionBoard, 4 Int expect 0
/** 小さな依頼でない格にすれば、表とは違うが、不変条件は全て成り立つ */
run legacyRankNotMinor { legacyOnBoard and boardInvariants and inv38 and no rank.Minor & LegacyCommission }
  for 3 but 1 CommissionBoard, 4 Int expect 1
/** 必要性: A か B の版で作った一覧の、受けていない依頼を捨てて作り直さないと、INV-43 に反する */
run needs_dropOldOffers { legacyOnBoard and boardInvariants and listed in LegacyCommission and no listedOf[Minor] }
  for 3 but 1 CommissionBoard, 4 Int expect 0
