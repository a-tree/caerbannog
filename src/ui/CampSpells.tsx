import { useState } from 'react'
import type { Game } from '../domain/game.ts'
import { rowOf } from '../domain/tables.ts'
import type { GameEvent } from '../domain/turn.ts'
import { CastScreen } from './CastScreen.tsx'
import { CONFIRM_ITEMS, Menu } from './Menu.tsx'
import { firstEnabled } from './menu.ts'
import { messageOf } from './messages.ts'
import { campSpellPath, type CampSpellPlace } from './paths.ts'
import { casterItems, effectItems } from './spellMenu.ts'
import type { TownProps } from './Town.tsx'
import { Windows } from './Windows.tsx'

interface Props extends TownProps {
  readonly onClose: () => void
}
interface SpellProps extends Props {
  /** 呪文でパーティが移り、キャンプを出た */
  readonly onDepart: (events: readonly GameEvent[], after: Game) => void
}

/** キャンプの「呪文を唱える」（REQ-49）。唱える者を選んだ後は、「仲間を見る」から唱えるときと同じ */
export function CampSpells({ game, session, tables, onMessage, onClose, onDepart }: SpellProps) {
  const [place, setPlace] = useState<CampSpellPlace>({ at: 'Who' })
  const go = (next: CampSpellPlace) => {
    onMessage('')
    setPlace(next)
  }
  const render = (place: CampSpellPlace) => {
    if (place.at !== 'Who') {
      return (
        <CastScreen
          {...{ game, session, tables, onMessage, place, go, onDepart }}
          onBack={() => {
            go({ at: 'Who' })
          }}
        />
      )
    }
    const items = casterItems(game, 'Camp', tables)
    return (
      <Menu
        name="cast/Who"
        title="誰が唱えますか？"
        initial={firstEnabled(items)}
        items={items}
        onChoose={(id) => {
          go({ at: 'School', caster: Number(id) })
        }}
        onBack={onClose}
        onMessage={onMessage}
      />
    )
  }
  return <Windows path={campSpellPath(place)} render={render} />
}

/** 自分たちにかけた呪文の効果を消す（REQ-49） */
export function CancelEffects({ game, session, tables, onMessage, onClose }: Props) {
  const [chosen, setChosen] = useState<string>()
  const nameOf = (spell: string) => rowOf(tables.spellLearning.spells, spell).name
  if (chosen === undefined) {
    return (
      <Menu
        key="which"
        name="effects"
        title="どの効果を消しますか？"
        items={effectItems(game, tables)}
        onChoose={(spell) => {
          onMessage('')
          setChosen(spell)
        }}
        onBack={onClose}
        onMessage={onMessage}
      />
    )
  }
  return (
    <Menu
      key="confirm"
      title={`${nameOf(chosen)} の効果を消します。よろしいですか？`}
      items={CONFIRM_ITEMS}
      onChoose={(answer) => {
        if (answer === 'no') {
          setChosen(undefined)
          return
        }
        const result = session.dispatch({ type: 'CancelEffect', spell: chosen })
        // 閉じるとメッセージが消えるので、先に閉じる
        onClose()
        onMessage(result.type === 'Accepted' ? `${nameOf(chosen)} の効果を消しました` : messageOf(result))
      }}
      onBack={() => {
        setChosen(undefined)
      }}
      onMessage={onMessage}
    />
  )
}
