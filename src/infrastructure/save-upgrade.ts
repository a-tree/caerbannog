import { DEFAULT_SETTINGS } from '../domain/save.ts'

// 古い版のセーブデータを、今の形に直す（docs/design/architecture.md の「セーブと読み込み」）。
// 中身はまだ調べていないので、形が違う所はそのまま残し、後のスキーマの検査に任せる

type Fields = Readonly<Record<string, unknown>>
const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 1つずつ新しい版に直す。知らない版と、版のない値は変えない */
export function upgradeSave(data: unknown): unknown {
  if (!isFields(data)) return data
  switch (data.formatVersion) {
    case 1:
      return upgradeSave({ ...data, formatVersion: 2, game: upgradeGame(data.game) })
    // 版3で、設定を足した（Issue #135）
    case 2:
      return upgradeSave({ ...data, formatVersion: 3, settings: DEFAULT_SETTINGS })
    // 版4で、称号を足した（Issue #12）。前に達成した者は分からないので、誰も持っていないことにする
    case 3:
      return upgradeSave({ ...data, formatVersion: 4, game: addHonors(data.game) })
    // 版5で、冒険者ギルドを足した（Issue #183）
    case 4:
      return upgradeSave({ ...data, formatVersion: 5, game: addGuild(data.game) })
    // 版6で、小さな依頼と、収集品と標的を足した（Issue #184）
    case 5:
      return upgradeSave({ ...data, formatVersion: 6, game: addMinorCommissions(data.game) })
    // 版7で、信頼の段階と、依頼の格を足した（Issue #185）
    case 6:
      return { ...data, formatVersion: 7, game: addTrust(data.game) }
    default:
      return data
  }
}

function addHonors(game: unknown): unknown {
  if (!isFields(game) || !Array.isArray(game.roster)) return game
  const roster = game.roster.map((c: unknown) => (isFields(c) ? { ...c, honored: false } : c))
  return { ...game, roster }
}

/**
 * 一覧はまだなく、依頼者と報酬は、街でギルドを開いたときに決まる。前に達成したシナリオは、報告済みとみなす。
 * 前はどのシナリオでも称号と ABRIEL を得られたので、途中のものも得られる
 */
function addGuild(game: unknown): unknown {
  if (!isFields(game)) return game
  const { scenario } = game
  return {
    ...game,
    commissionBoard: [],
    guildTrust: { reports: 0 },
    scenario: isFields(scenario)
      ? {
          ...scenario,
          status: scenario.status === 'Completed' ? 'Reported' : scenario.status,
          commission: null,
          honors: true,
        }
      : scenario,
  }
}

/**
 * 受けている依頼は、中身も報酬も変えずに残す。受けていない依頼は捨て、一覧は、次にギルドを開いたときに作り直す。
 * 前の依頼は、どれも小さな依頼ではない
 */
function addMinorCommissions(game: unknown): unknown {
  if (!isFields(game)) return game
  const { scenario, dungeon } = game
  return {
    ...game,
    commissionBoard: [],
    scenario: isFields(scenario)
      ? {
          ...scenario,
          collectionItems: [],
          goal: isFields(scenario.goal) ? { ...scenario.goal, target: null } : scenario.goal,
          commission: isFields(scenario.commission)
            ? { ...scenario.commission, capsStrength: false, collection: null, target: null }
            : scenario.commission,
        }
      : scenario,
    dungeon:
      isFields(dungeon) && Array.isArray(dungeon.floors)
        ? {
            ...dungeon,
            floors: dungeon.floors.map((floor: unknown) =>
              isFields(floor) ? { ...floor, collectionItems: [] } : floor,
            ),
          }
        : dungeon,
  }
}

/**
 * 受けている依頼は、中身も報酬も、称号を得られるかも変えずに残し、格は持たせない。一覧は、次にギルドを開いたときに作り直す。
 * 報告した数は、全て小さな依頼として引き継ぐ
 */
function addTrust(game: unknown): unknown {
  if (!isFields(game)) return game
  const { scenario, guildTrust } = game
  return {
    ...game,
    commissionBoard: [],
    guildTrust: isFields(guildTrust)
      ? {
          stage: 'Newcomer',
          reports: { minor: guildTrust.reports, main: 0, evilWizard: 0, rabbitSlaying: 0, beastSlaying: 0 },
          solvedOmens: [],
        }
      : guildTrust,
    scenario:
      isFields(scenario) && isFields(scenario.commission)
        ? { ...scenario, commission: { ...scenario.commission, rank: null } }
        : scenario,
  }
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
