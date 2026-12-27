import { rollDice } from './dice.ts'
import { combatOf } from './engagement.ts'
import type { Game, SummonedGroup } from './game.ts'
import { regenerateGroup, unfreezeGroup } from './recovery.ts'
import { accept, type Accepted, type Context } from './result.ts'
import type { Effect } from './spellEffects.ts'
import { bossIds } from './tables.ts'

// 召喚したモンスターの組（REQ-100, 160, 216）。階のモンスターとは別に、combat.summoned に持つ。戦うことは summonedTurns.ts

/** 抽選の問いに使う、召喚した組の番号。階のモンスターパーティは 1 から */
export const SUMMONED_PARTY = 0

/** 戦っている、召喚した組。倒れた者も hp 0 で含む。誰も残っていなければ undefined */
export const summonedGroup = ({ combat }: Game): SummonedGroup | undefined =>
  combat?.summoned.find(({ members }) => members.some(({ hp }) => hp > 0))

/** 召喚できない理由（REQ-216） */
export const summonProblem = (game: Game): 'AlreadySummoned' | null =>
  summonedGroup(game) ? 'AlreadySummoned' : null

export const withSummoned = (game: Game, group: SummonedGroup): Game => ({
  ...game,
  combat: { ...combatOf(game), summoned: [group] },
})

/** 1グループを呼び出す。強さは、術者のレベルに合わせる。来た者は、次のラウンドから行動する */
export function summon(game: Game, level: number, { kinds }: Effect<'Summon'>, context: Context): Accepted {
  const { dice, rules, tables } = context
  // 巨人を除けば、hp.count が強さの目安になる（data-tables.md）
  const bosses = bossIds(tables)
  const able = tables.monsters.monsters.filter(
    ({ id, kind, hp }) => kinds.includes(kind) && hp.count <= level && !bosses.has(id),
  )
  const strongest = Math.max(...able.map(({ hp }) => hp.count))
  const least = Math.min(strongest, (level * rules.summon.minLevelPercent) / 100)
  const row = dice.pick(
    { kind: 'SummonedKind' },
    able.filter(({ hp }) => hp.count >= least),
  )
  const count = Math.min(tables.combat.callHelp.maxCount, rollDice(dice, { kind: 'GroupSize' }, row.count))
  const members = Array.from({ length: count }, () => ({
    hp: rollDice(dice, { kind: 'MonsterHp' }, row.hp),
    status: 'Ok' as const,
    silenced: false,
  }))
  return accept(withSummoned(game, { monsterId: row.id, identified: true, members }), [
    { type: 'Summoned', monsterId: row.id, count },
  ])
}

/** ラウンドの終わりに、倒れた者を除き、麻痺が解けるかを判定し、HP を回復させる（REQ-201, 208）。敵の組の麻痺は、続く MonsterTurn で判定する */
export function closeSummoned(game: Game, context: Context): Accepted {
  const [group] = combatOf(game).summoned
  if (!group) return accept(game)
  const members = group.members.filter(({ hp }) => hp > 0)
  if (members.length === 0)
    return accept({ ...game, combat: { ...combatOf(game), summoned: [] } }, [
      { type: 'SummonedFell', monsterId: group.monsterId },
    ])
  const unfrozen = unfreezeGroup({ ...group, members }, SUMMONED_PARTY, context)
  return accept(withSummoned(game, regenerateGroup(unfrozen, context)))
}
