import type { Game } from './game.ts'
import { ableMembers } from './party.ts'
import type { MonstersView } from './pursuit.ts'
import { rowOf, type Tables } from './tables.ts'

// 退魔のうち、移動画面で近づけない特徴（REQ-149, 241）。戦闘の解呪は skills.ts

/** パーティに近づけず、戦闘も仕掛けられない組か。遠隔攻撃か戦闘で怒って追っている間と、ボスのいる組には効かない */
export function isRepelled(
  game: Game,
  monsters: MonstersView,
  { monsters: table, priesthood }: Tables,
): boolean {
  if (monsters.boss || monsters.provoked) return false
  const rows = monsters.groups.map(({ monsterId }) => rowOf(table.monsters, monsterId))
  if (rows.some(({ kind }) => kind !== 'Undead')) return false
  const strongest = Math.max(...rows.map(({ hp }) => hp.count))
  return ableMembers(game).some((member) => {
    const row = priesthood.repel.classes.find(({ id }) => id === member.class)
    return row !== undefined && member.level - row.levelPenalty > strongest
  })
}
