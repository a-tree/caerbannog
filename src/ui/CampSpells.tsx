import { useState } from 'react'
import type { Game } from '../domain/game.ts'
import { rowOf } from '../domain/tables.ts'
import type { Command, GameEvent } from '../domain/turn.ts'
import { CONFIRM_ITEMS, Menu } from './Menu.tsx'
import { disabledBy, messageOf } from './messages.ts'
import { newsOf } from './news.ts'
import { effectItems, pageOf, patientItems, type SpellStep } from './spellMenu.ts'
import { SpellPicker } from './SpellPicker.tsx'
import type { TownProps } from './Town.tsx'

interface Props extends TownProps {
  readonly onClose: () => void
}
interface SpellProps extends Props {
  /** 呪文でパーティが移り、キャンプを出た */
  readonly onDepart: (events: readonly GameEvent[], after: Game) => void
}

type Place =
  SpellStep | { readonly at: 'Ally'; readonly caster: number; readonly page: string; readonly spell: string }

/** キャンプで呪文を唱える（REQ-49）。唱える者 → レベル → 呪文 → 相手 の順に選ぶ */
export function CampSpells({ game, session, tables, onMessage, onClose, onDepart }: SpellProps) {
  const [place, setPlace] = useState<Place>({ at: 'Who' })
  const go = (next: Place) => {
    onMessage('')
    setPlace(next)
  }
  /** 唱える。続けて唱えられるように、画面はそのままにする */
  const cast = (command: Command) => {
    const result = session.dispatch(command)
    const { events, game: after } = session.getState()
    if (result.type === 'Rejected') onMessage(messageOf(result))
    else if (after && after.mode !== 'Camp') onDepart(events, after)
    else if (after) onMessage(newsOf(events, after, tables).join('。'))
  }
  if (place.at !== 'Ally') {
    return (
      <SpellPicker
        place="Camp"
        step={place}
        onStep={go}
        onPick={({ caster, spell }) => {
          if (rowOf(tables.spells.spells, spell).target === 'Ally')
            go({ at: 'Ally', caster, page: pageOf(spell, tables), spell })
          else cast({ type: 'CastInCamp', character: caster, spell })
        }}
        {...{ game, tables, onClose, onMessage }}
      />
    )
  }
  const { caster, page, spell } = place
  const person = rosterOf(game, caster)
  const castOn = (ally: string): Command => ({
    ...{ type: 'CastInCamp', character: caster, spell },
    ally: Number(ally),
  })
  const { name, school, level } = rowOf(tables.spellLearning.spells, spell)
  const items = patientItems(game).map((item) => ({
    ...item,
    disabled: disabledBy(session.check(castOn(item.id))),
  }))
  return (
    <Menu
      // 唱えるたびにメニューを作り直し、ダブルクリックで2回唱えないようにする
      key={[...person.mp.Mage, ...person.mp.Priest].join()}
      name="spells/Ally"
      initial={items.find(({ disabled }) => disabled === undefined)?.id}
      title={`${person.name}: 誰に ${name} を唱えますか？（残り ${person.mp[school][level - 1] ?? 0}）`}
      items={items}
      onChoose={(id) => {
        cast(castOn(id))
      }}
      onBack={() => {
        go({ at: 'Spell', caster, page })
      }}
      onMessage={onMessage}
    />
  )
}

function rosterOf({ roster }: TownProps['game'], character: number) {
  const person = roster.find(({ id }) => id === character)
  if (!person) throw new Error(`${character} が名簿にいない`)
  return person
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
