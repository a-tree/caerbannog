import type { Session } from '../application/session.ts'
import type { Game } from '../domain/game.ts'
import { currentArmorClass } from '../domain/memberEffects.ts'
import type { Tables } from '../domain/tables.ts'
import { conditionOf, effectLabel, shortClass, stealthOf } from './labels.ts'

interface Props {
  readonly game: Game
  readonly session: Session
  readonly tables: Tables
}

/** パーティの状態と、有効な効果。移動画面、街、キャンプに出す（docs/design/ui.md） */
export function PartyStatus({ game, session, tables }: Props) {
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
              <td>
                <div className="name">
                  <span>{c.name}</span>
                  {c.honored && <span className="title">&gt;</span>}
                </div>
              </td>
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
      {party.activeEffects.map((effect) => (
        <p key={effect.spell}>{effectLabel(effect, session.isFading(effect), tables)}</p>
      ))}
    </div>
  )
}
