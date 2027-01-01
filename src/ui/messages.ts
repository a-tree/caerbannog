import type { FileProblem, SessionResult } from '../application/session.ts'
import type { Reason } from '../domain/turn.ts'

const REASONS: Record<Reason, string> = {
  WrongMode: '今は使えません',
  Busy: '処理の途中です',
  NoAbleMember: '行動できる者がいません',
  NeedsConfirmation: '確認が必要です',
  BrokenFile: 'ファイルを読み込めません',
  DownloadFailed: 'ダウンロードを始められませんでした。もう一度試してください',
  PartyFull: 'パーティは満員です',
  AlreadyInParty: 'すでにパーティにいます',
  NotOk: '行動できない者にはできません',
  NoCharacter: 'その者は名簿にいません',
  NotInParty: 'その者はパーティにいません',
  InParty: 'パーティにいる者は削除できません。先に酒場で外してください',
  AlignmentConflict: '善と悪の者は、同じパーティに入れません',
  InvalidName: '名前は1〜16文字で入れてください',
  NameTaken: '同じ名前の者がいます',
  RosterFull: '名簿が一杯です',
  InvalidAllocation: 'ボーナス点を全て割り振ってください',
  ClassUnavailable: '能力値か属性が、そのクラスの条件を満たしていません',
  SameClass: '今と同じクラスです',
  NoGold: 'お金が足りません',
  NoRoom: '持ち物が一杯です',
  NoItem: 'その品を持っていません',
  NotSold: 'その品は売り切れです',
  OutOfStock: '在庫が足りません',
  InvalidQuantity: 'その数は買えません',
  Stuck: '呪われていてはずせません',
  CurseNotKnown: '呪いは判明していません',
  AlreadyEquipped: 'すでに装備しています',
  NotEquipped: '装備していません',
  NotEquippable: '装備する品ではありません',
  WrongClass: 'そのクラスは装備できません',
  NotWeapon: '武器ではありません',
  Equipped: '装備中です。先にはずしてください',
  SameCharacter: '本人には渡せません',
  NotTreatable: '治療できる状態ではありません',
  InvalidWeeks: 'その週数は泊まれません',
  Blocked: 'そちらへは進めません',
  DoorLocked: '鍵がかかっています',
  ConditionUnmet: '通るための条件が揃っていません',
  NoActiveCommission: '依頼を受けていません。先に冒険者ギルドで受けてください',
  NotReported: '依頼の報告がまだです。先に冒険者ギルドで報告してください',
  CommissionAccepted: 'すでに依頼を受けています。報告か中止をすると、次の依頼を受けられます',
  NotOnBoard: 'その依頼は、一覧にありません',
  NothingToReport: '依頼を受けていません',
  NotCompleted: '依頼をまだ果たしていません',
  NobodyInParty: 'パーティに誰もいません。先に酒場で仲間を加えてください',
  RewardUndecided: '報酬がまだ決まっていません。冒険者ギルドに入り直してください',
  InvalidReceiver: '報酬の品を受け取れる者がいません',
  NothingToPick: '拾える物がありません',
  NotOnStairs: 'ここに、その向きの階段はありません',
  NotOnElevator: 'ここにエレベーターはありません',
  NoSuchStop: 'その階には止まりません',
  CannotUnlock: '鍵を開ける技能がありません',
  NotLocked: 'そちらに、鍵のかかったドアはありません',
  NoTrap: 'そこに、見つけた罠はありません',
  NoChest: 'ここに、開けていない宝箱はありません',
  TrapKnown: '罠の種類は、もう分かっています',
  CommandMissing: '行動できる全員の行動を選んでください',
  OutOfReachFromBack: '前の3人でなければ届きません。後列からは、長柄の武器や弓、投げられる武器が要ります',
  OutOfReach: 'そこまでは届きません',
  NoAmmo: '弾を持っていません',
  NoLauncher: '使える弓か石弓も、投げられる武器も装備していません',
  NoTarget: 'その敵は、もういません',
  AlreadyHidden: 'もう隠れています',
  NotHidden: '隠れていなければできません',
  StillHidden: '隠れている間は、バックスタブになります',
  NotInFront: '前の3人でなければ、かばえません',
  AllyDead: '死亡しています',
  NotRevivable: 'その呪文で生き返らせられる状態ではありません',
  NoBoon: '授けられる恩恵がありません',
  AttributesAtMax: '能力値は、もう全て上限です',
  TooYoung: '若返るには、まだ若すぎます',
  NoWish: '願いを選んでください',
  NotStuck: '呪いで外せなくなっている品ではありません',
  LevelTooLow: 'まだレベルが足りません',
  SpellUnknown: 'その呪文を覚えていません',
  NoPoints: 'そのレベルの MP が残っていません',
  Silenced: '沈黙していて、呪文を唱えられません',
  TooSudden: '不意を突いたラウンドには、呪文を唱えられません',
  AlreadySummoned: '前に呼び出したモンスターが、まだ戦っています',
  AlreadySharpened: '打撃は、もう強まっています。重ねられません',
  NoWeaponToCoat: '毒を塗れる武器を装備していません',
  AlreadyCoated: '武器には、もう毒が塗ってあります。重ねられません',
  NotUsableHere: 'その呪文は、ここでは唱えられません',
  NotUsable: '使う品ではありません',
  ItemNotUsableHere: 'その品は、ここでは使えません',
  InvalidOrder: '全員を1度ずつ選んでください',
  SeenByHostile: '敵に見られているので、キャンプに入れません',
  NothingToRemove: '消すものがありません',
  NoDestination: 'MALOR の行き先がありません。先に目印を置くか、ワープ先を登録してください',
  AlreadyPlaced: 'ここには、もう目印があります',
  WarpSlotsFull: 'MALOR の行き先が一杯です。先にどれかを消してください',
  OnDoor: 'ドアのマスには置けません',
  UnsafeDestination: '今そこへ飛ぶと、街に戻れなくなります',
  DestinationBlocked: 'モンスターにふさがれていて、着く所がありません',
}
const PROBLEMS: Record<FileProblem, string> = {
  Unreadable: 'ファイルを開けませんでした',
  TooLarge: 'ファイルが大きすぎます',
  NotJson: 'ファイルが壊れているか、セーブデータではありません',
  UnsupportedVersion: 'このゲームでは読めない版のセーブデータです',
  WrongFormat: 'セーブデータの形式が正しくありません',
  RuleViolation: 'セーブデータの内容に矛盾があります',
}

/** 選べない理由。選べるなら undefined */
export const disabledBy = (reason: Reason | null): string | undefined =>
  reason === null ? undefined : REASONS[reason]

/** 拒否の理由。受理なら空文字列 */
export function messageOf(result: SessionResult): string {
  if (result.type === 'Accepted') return ''
  // 不具合を調べる手がかりを残す
  if (result.violations) console.error('不変条件の違反', result.violations)
  return result.problem ? PROBLEMS[result.problem] : REASONS[result.reason]
}

/** セーブの結果。できたと言い切らないのは、保存の取り消しがブラウザから分からないため（REQ-115） */
export function saveMessageOf(result: SessionResult): string {
  if (result.type === 'Rejected') return messageOf(result)
  if (!result.violations) return 'ダウンロードを始めました。ファイルができたことを確かめてください'
  console.error('不変条件の違反', result.violations)
  return 'ダウンロードを始めましたが、内容に矛盾があり、このファイルは読み込めない可能性があります'
}
