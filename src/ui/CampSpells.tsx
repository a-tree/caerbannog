import { useState } from 'react'
import { rowOf } from '../domain/tables.ts'
import type { Command } from '../domain/turn.ts'
import { CONFIRM_ITEMS, Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { disabledBy, messageOf } from './messages.ts'
import { newsOf } from './news.ts'
import { casterItems, effectItems, patientItems, spellItems, spellLevelItems } from './spellMenu.ts'
import type { TownProps } from './Town.tsx'

interface Props extends TownProps {
  readonly onClose: () => void
}

type Place =
  | { readonly at: 'Who' }
  | { readonly at: 'Level'; readonly caster: number }
  | { readonly at: 'Spell'; readonly caster: number; readonly page: string }
  | { readonly at: 'Ally'; readonly caster: number; readonly page: string; readonly spell: string }

/** キャンプで呪文を唱える（REQ-49）。唱える者 → レベル → 呪文 → 相手 の順に選ぶ */
export function CampSpells({ game, session, tables, onMessage, onClose }: Props) {
  const [place, setPlace] = useState<Place>({ at: 'Who' })
  const go = (next: Place) => {
    onMessage('')
    setPlace(next)
  }
  const person = place.at === 'Who' ? undefined : game.roster.find(({ id }) => id === place.caster)
  // 唱えるたびにメニューを作り直し、ダブルクリックで2回唱えないようにする
  const casts = person ? [...person.mp.Mage, ...person.mp.Priest].join() : ''
  const menu = (
    title: string,
    items: readonly MenuItem[],
    onChoose: (id: string) => void,
    onBack: () => void,
  ) => (
    <Menu
      key={`${place.at}/${casts}`}
      name={`spells/${place.at}`}
      initial={items.find(({ disabled }) => disabled === undefined)?.id}
      {...{ title, items, onChoose, onBack, onMessage }}
    />
  )
  if (place.at === 'Who') {
    return menu(
      '誰が唱えますか？',
      casterItems(game, tables),
      (id) => {
        go({ at: 'Level', caster: Number(id) })
      },
      onClose,
    )
  }

  const { caster } = place
  if (!person) throw new Error(`${caster} が名簿にいない`)
  /** 唱える。続けて唱えられるように、画面はそのままにする */
  const cast = (command: Command) => {
    const result = session.dispatch(command)
    const { events, game: after } = session.getState()
    if (result.type === 'Rejected') onMessage(messageOf(result))
    else if (after) onMessage(newsOf(events, after, tables).join('。'))
  }
  if (place.at === 'Level') {
    return menu(
      `${person.name}: どのレベルの呪文を唱えますか？`,
      spellLevelItems(person, 'Camp', tables),
      (page) => {
        go({ at: 'Spell', caster, page })
      },
      () => {
        go({ at: 'Who' })
      },
    )
  }
  const { page } = place
  if (place.at === 'Spell') {
    return menu(
      `${person.name}: どの呪文を唱えますか？`,
      spellItems(person, 'Camp', page, tables),
      (spell) => {
        if (rowOf(tables.spells.spells, spell).target === 'Ally') go({ at: 'Ally', caster, page, spell })
        else cast({ type: 'CastInCamp', character: caster, spell })
      },
      () => {
        go({ at: 'Level', caster })
      },
    )
  }
  const { spell } = place
  const castOn = (ally: string): Command => ({
    ...{ type: 'CastInCamp', character: caster, spell },
    ally: Number(ally),
  })
  const { school, level } = rowOf(tables.spellLearning.spells, spell)
  return menu(
    `${person.name}: 誰に ${rowOf(tables.spellLearning.spells, spell).name} を唱えますか？（残り ${person.mp[school][level - 1] ?? 0}）`,
    patientItems(game).map((item) => ({ ...item, disabled: disabledBy(session.check(castOn(item.id))) })),
    (id) => {
      cast(castOn(id))
    },
    () => {
      go({ at: 'Spell', caster, page })
    },
  )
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
