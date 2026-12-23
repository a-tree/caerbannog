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
  NotOk: '治療が必要な者にはできません',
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
