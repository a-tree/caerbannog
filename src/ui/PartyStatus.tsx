import type { Game } from '../domain/game.ts'
import { currentArmorClass } from '../domain/spells.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import { conditionOf, shortClass, stealthOf } from './labels.ts'

/** パーティの状態と、有効な効果。移動画面、街、キャンプに出す（docs/design/ui.md） */
export function PartyStatus({ game, tables }: { readonly game: Game; readonly tables: Tables }) {
  const { party, roster } = game
  const members = party.members.flatMap((id) => roster.find((c) => c.id === id) ?? [])
  if (members.length === 0) return <p>パーティに誰もいません</p>
  return (
    <div className="party">
      <table>
        <thead>
          <tr>
            <th>名前</th>
            <th>クラス</th>
            <th>AC</th>
            <th>HP</th>
            <th>状態</th>
          </tr>
        </thead>
        <tbody>
          {members.map((c) => (
            <tr key={c.id}>
              <td className="name">{c.name}</td>
              <td>{shortClass(c)}</td>
              <td>{currentArmorClass(game, c, tables)}</td>
              <td>
                {c.hp}/{c.maxHp}
              </td>
              <td>{[conditionOf(c), ...stealthOf(game, c)].join(' ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {party.activeEffects.map(({ spell, remainingTurns }) => (
        <p key={spell}>
          効果: {rowOf(tables.spellLearning.spells, spell).name}
          {remainingTurns !== null && ` 残り ${remainingTurns}`}
        </p>
      ))}
    </div>
  )
}
