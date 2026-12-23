/** セーブデータのスキーマ（schema/save-data.schema.json）の maxLength と揃える */
const NAME_LENGTH = 16
/** 空白、制御文字、幅のない文字のほかに、見える文字があるか */
const VISIBLE = /[^\p{White_Space}\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u

/** 登録する形に揃える。合成済みの文字にし、前後の空白を除く（REQ-21） */
export const normalizeName = (input: string): string => input.normalize('NFC').trim()

/** 揃えた名前が、見える文字を含み、長すぎないか。サロゲートペアも1文字と数える */
export const isValidName = (name: string): boolean =>
  VISIBLE.test(name) && Array.from(name).length <= NAME_LENGTH
