import {
  changeParties,
  combatOf,
  engaged,
  frontRow,
  isBossKind,
  markBeaten,
  withHp,
  type Target,
} from './engagement.ts'
import { memberOf } from './equipment.ts'
import { currentAgility } from './memberEffects.ts'
import type { Game } from './game.ts'
import { isDead, isDown, membersInOrder } from './party.ts'
import { accept, type Accepted, type Context, type Foe } from './result.ts'
import { rowOf, type Tables } from './tables.ts'

// クラスごとの戦闘の行動: 隠れる、バックスタブ、かばう、解呪。式は docs/design/combat.md。
// 選べない理由は、画面でも使う。クラスが合わなければ、選択肢に出さない

type Member = Game['roster'][number]
type TablesOnly = Pick<Context, 'tables'>

// --- 隠れる（REQ-133, 160, 202） -------------------------------------------------

export const isHidden = (game: Game, id: number): boolean =>
  game.combat?.hiddenCharacters.includes(id) ?? false

export function hideProblem(
  game: Game,
  member: Member,
  { tables }: TablesOnly,
): 'WrongClass' | 'AlreadyHidden' | null {
  if (!tables.combat.hiding.classes.some(({ id }) => id === member.class)) return 'WrongClass'
  return isHidden(game, member.id) ? 'AlreadyHidden' : null
}

/** 隠れるのに成功する確率（%）。敵のレベルは、参加している敵の最大 */
function hidePercent(game: Game, member: Member, tables: Tables): number {
  const { class: chosen, level } = member
  const { hiding } = tables.combat
  const foeLevel = Math.max(
    0,
    ...engaged(game).flatMap(({ groups }) =>
      groups
        .filter(({ members }) => members.some(({ hp }) => hp > 0))
        .map(({ monsterId }) => rowOf(tables.monsters.monsters, monsterId).hp.count),
    ),
  )
  const percent =
    hiding.basePercent +
    hiding.percentPerLevel * level +
    hiding.percentPerAgility * (currentAgility(game, member, tables) - hiding.agilityBase) -
    hiding.percentPerFoeLevel * foeLevel +
    (hiding.classes.find(({ id }) => id === chosen)?.bonusPercent ?? 0)
  return Math.min(hiding.maxPercent, Math.max(hiding.minPercent, percent))
}

/** 隠れようとする */
export function hide(game: Game, id: number, { dice, tables }: Context): Accepted {
  const member = memberOf(game, id)
  if (!member) return accept(game)
  if (!dice.chance({ kind: 'Hides', character: id }, hidePercent(game, member, tables) / 100))
    return accept(game, [{ type: 'HideFailed', character: id }])
  const combat = combatOf(game)
  return accept({ ...game, combat: { ...combat, hiddenCharacters: [...combat.hiddenCharacters, id] } }, [
    { type: 'Hid', character: id },
  ])
}

/** 姿を現す。次のラウンドの間、後列でも狙われる */
export function expose(game: Game, id: number): Game {
  const combat = combatOf(game)
  return {
    ...game,
    combat: {
      ...combat,
      hiddenCharacters: combat.hiddenCharacters.filter((other) => other !== id),
      exposedCharacters: [...combat.exposedCharacters, id],
    },
  }
}

/** 戦闘不能になった者は、隠れていられず、狙われもしない（REQ-160, 202） */
export function revealDown(game: Game): Game {
  const combat = combatOf(game)
  const down = new Set(
    membersInOrder(game)
      .filter(isDown)
      .map(({ id }) => id),
  )
  const isUp = (id: number) => !down.has(id)
  return {
    ...game,
    combat: {
      ...combat,
      hiddenCharacters: combat.hiddenCharacters.filter(isUp),
      exposedCharacters: combat.exposedCharacters.filter(isUp),
    },
  }
}

/** ラウンドの初めから隠れていた者（since）を、行動可能な敵が見つけようとする */
export function spotHiders(game: Game, since: readonly number[], { dice, tables }: Context): Accepted {
  const isWatched = engaged(game).some(({ groups }) =>
    groups.some(({ members }) => members.some(({ hp, status }) => hp > 0 && status === 'Ok')),
  )
  if (!isWatched) return accept(game)
  const spotted = membersInOrder(game).filter((member) => {
    if (!since.includes(member.id) || !isHidden(game, member.id)) return false
    const percent = (100 - hidePercent(game, member, tables)) / tables.combat.hiding.spotDivisor
    return dice.chance({ kind: 'Spotted', character: member.id }, percent / 100)
  })
  return accept(
    spotted.reduce((current, { id }) => expose(current, id), game),
    spotted.map(({ id }) => ({ type: 'HiderSpotted', character: id })),
  )
}

// --- バックスタブ（REQ-134） -----------------------------------------------------

/** 命中に足す値と、ダメージに掛ける値 */
export function backstabOf(
  member: Member,
  { combat }: Tables,
): { readonly hit: number; readonly damageMultiplier: number } {
  const row = combat.backstab.classes.find(({ id }) => id === member.class)
  if (!row) throw new Error(`${member.class} はバックスタブができない`)
  return row
}

// --- かばう（REQ-151〜153）。打撃を受けるところは combat.ts --------------------------

/** 「かばう」のできるクラス */
const COVERING_CLASS = 'Fighter'

/** 誰もかばえない理由 */
export function guardProblem(
  game: Game,
  member: Member,
  context: TablesOnly,
): 'WrongClass' | 'NotInFront' | null {
  if (member.class !== COVERING_CLASS) return 'WrongClass'
  return frontRow(game, context).some(({ id }) => id === member.id) ? null : 'NotInFront'
}

export function coverProblem(
  game: Game,
  member: Member,
  allyId: number,
  context: TablesOnly,
): 'WrongClass' | 'NotInFront' | 'SameCharacter' | 'NotInParty' | 'AllyDead' | null {
  const problem = guardProblem(game, member, context)
  if (problem) return problem
  if (allyId === member.id) return 'SameCharacter'
  const ally = memberOf(game, allyId)
  if (!ally) return 'NotInParty'
  return isDead(ally) ? 'AllyDead' : null
}

// --- 解呪（REQ-148） -------------------------------------------------------------

export function dispelProblem(member: Member, { tables }: TablesOnly): 'WrongClass' | 'LevelTooLow' | null {
  const row = tables.combat.dispel.classes.find(({ id }) => id === member.class)
  if (!row) return 'WrongClass'
  return member.level < row.minLevel ? 'LevelTooLow' : null
}

/** グループのアンデッドを、1体ずつ消し去ろうとする。経験値は入らない。ボス自身には効かない */
export function dispel(
  game: Game,
  id: number,
  { monsterParty, group }: Target,
  { dice, tables }: Context,
): Accepted {
  const member = memberOf(game, id)
  const party = engaged(game).find((other) => other.id === monsterParty)
  const found = party?.groups[group]
  if (!member || !party || !found?.members.some(({ hp }) => hp > 0))
    return accept(game, [{ type: 'TargetGone', character: id }])

  const { kind, hp } = rowOf(tables.monsters.monsters, found.monsterId)
  const foe: Foe = { monsterId: found.monsterId, identified: found.identified }
  const { basePercent, percentPerLevel, percentPerFoeLevel, classes } = tables.combat.dispel
  const penalty = classes.find((row) => row.id === member.class)?.penaltyPercent ?? 0
  const percent = basePercent + percentPerLevel * member.level - percentPerFoeLevel * hp.count - penalty
  const probability = Math.min(100, Math.max(0, percent)) / 100
  const isBoss = isBossKind(game, party.id, found.monsterId)
  const gone =
    kind === 'Undead' && !isBoss
      ? found.members.flatMap((other, index) =>
          other.hp > 0 && dice.chance({ kind: 'Dispels', character: id }, probability) ? [index] : [],
        )
      : []
  const after = gone.reduce((current, index) => withHp(current, group, index, 0), party)
  return accept(
    changeParties(gone.length > 0 ? markBeaten(game, party.id) : game, (other) =>
      other === party ? after : other,
    ),
    [{ type: 'Dispelled', character: id, foe, count: gone.length }],
  )
}
