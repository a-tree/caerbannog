import { Fragment } from 'react'
import type { Session } from '../application/session.ts'
import type { Game } from '../domain/game.ts'
import { currentArmorClass } from '../domain/memberEffects.ts'
import type { Tables } from '../domain/tables.ts'
import { effectLabel, effectMarks, shortClass, stealthOf } from './labels.ts'
import { actionTone, conditionWords, hpTone, toneStyle } from './tone.ts'

interface Props {
  readonly game: Game
  readonly session: Session
  readonly tables: Tables
  /** 戦闘で選んだ行動。キャラクターの番号から引く。選んだ者は、状態の代わりに示す */
  readonly actions?: ReadonlyMap<number, string>
}

/** パーティの状態と、有効な効果。全ての画面に出す（docs/design/ui.md） */
export function PartyStatus({ game, session, tables, actions }: Props) {
  const { party, roster } = game
  const members = party.members.flatMap((id) => roster.find((c) => c.id === id) ?? [])
  if (members.length === 0) return <p>パーティに誰もいません</p>
  return (
    <div className="party">
      {party.activeEffects.length > 0 && (
        <p className="effects">
          効果:
          {party.activeEffects.map((effect) => {
            const fading = session.isFading(effect)
            return (
              <span key={effect.spell} style={toneStyle(fading ? 'fading' : 'boosted')}>
                {effectLabel(effect, fading, tables)}
              </span>
            )
          })}
        </p>
      )}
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
              <td style={toneStyle(hpTone(c))}>
                {c.hp}/{c.maxHp}
              </td>
              <td>
                <Condition game={game} member={c} action={actions?.get(c.id)} />
                {effectMarks(game, c).map((mark) => (
                  <Fragment key={mark}>
                    {' '}
                    <span className="mark" style={toneStyle('boosted')}>
                      [{mark}]
                    </span>
                  </Fragment>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

interface ConditionProps {
  readonly game: Game
  readonly member: Game['roster'][number]
  readonly action: string | undefined
}

/** 状態の欄。行動を選んだ者は行動を、ほかの者は状態を示す */
function Condition({ game, member, action }: ConditionProps) {
  if (action !== undefined) return <span style={toneStyle(actionTone(member))}>{action}</span>
  const stealth = stealthOf(game, member).map((text) => ({ text, tone: 'normal' as const }))
  return [...conditionWords(member), ...stealth].map(({ text, tone }, i) => (
    <span key={text} style={toneStyle(tone)}>
      {i > 0 && ' '}
      {text}
    </span>
  ))
}
