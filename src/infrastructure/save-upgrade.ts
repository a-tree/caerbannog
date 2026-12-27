// 古い版のセーブデータを、今の形に直す（docs/design/architecture.md の「セーブと読み込み」）。
// 中身はまだ調べていないので、形が違う所はそのまま残し、後のスキーマの検査に任せる

type Fields = Readonly<Record<string, unknown>>
const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 版1なら版2に直す。ほかの版と、版のない値は変えない */
export function upgradeSave(data: unknown): unknown {
  if (!isFields(data) || data.formatVersion !== 1) return data
  return { ...data, formatVersion: 2, game: upgradeGame(data.game) }
}

/**
 * 続けて休憩した回数をなくし、編成の fromRest を strongWanderer に変える（Issue #125）。
 * 休憩で現れるはずだった編成は、強い徘徊者には強すぎるので除く。版1では、一度も現れていない
 */
function upgradeGame(game: unknown): unknown {
  if (!isFields(game)) return game
  const kept = Object.fromEntries(Object.entries(game).filter(([key]) => key !== 'consecutiveRests'))
  const { scenario } = game
  if (!isFields(scenario) || !Array.isArray(scenario.letterMap)) return kept
  const letterMap = scenario.letterMap.flatMap((row: unknown) => {
    if (!isFields(row)) return [row]
    const { fromRest, ...others } = row
    return fromRest === true ? [] : [{ ...others, strongWanderer: fromRest }]
  })
  return { ...kept, scenario: { ...scenario, letterMap } }
}
