import { useState } from 'react'
import type { Boon } from '../domain/boons.ts'
import type { Game } from '../domain/game.ts'
import { revivalOf } from '../domain/spells.ts'
import { rowOf } from '../domain/tables.ts'
import type { Command, GameEvent } from '../domain/turn.ts'
import { choosesWarp } from '../domain/destination.ts'
import { warpTargets, type WarpTarget } from '../domain/warp.ts'
import { CONFIRM_ITEMS, Menu } from './Menu.tsx'
import { disabledBy, messageOf } from './messages.ts'
import { newsOf } from './news.ts'
import { campSpellPath, type CampSpellPlace } from './paths.ts'
import { boonItems, confirmRevival, effectItems, noBoonReason, pageOf, patientItems } from './spellMenu.ts'
import { SpellPicker } from './SpellPicker.tsx'
import type { TownProps } from './Town.tsx'
import { DestinationPicker } from './WarpMenus.tsx'
import { Windows } from './Windows.tsx'

interface Props extends TownProps {
  readonly onClose: () => void
}
interface SpellProps extends Props {
  /** 呪文でパーティが移り、キャンプを出た */
  readonly onDepart: (events: readonly GameEvent[], after: Game) => void
}

/** キャンプで呪文を唱える（REQ-49）。唱える者 → レベル → 呪文 → 相手 の順に選ぶ。蘇生なら続けて確認し、IHALON なら恩恵を選ぶ。MALOR は、相手の代わりに行き先を選ぶ */
export function CampSpells({ game, session, tables, onMessage, onClose, onDepart }: SpellProps) {
  const [place, setPlace] = useState<CampSpellPlace>({ at: 'Who' })
  const go = (next: CampSpellPlace) => {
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
  const render = (place: CampSpellPlace) => {
    if (place.at === 'Who' || place.at === 'Level' || place.at === 'Spell') {
      return (
        <SpellPicker
          place="Camp"
          step={place}
          onStep={go}
          onPick={({ caster, spell }) => {
            const { target, effect } = rowOf(tables.spells.spells, spell)
            const page = pageOf(spell, tables)
            if (target === 'Ally') go({ at: 'Ally', caster, page, spell })
            else if (choosesWarp(effect) && warpTargets(game).length > 0)
              go({ at: 'Destination', caster, page, spell })
            else cast({ type: 'CastInCamp', character: caster, spell })
          }}
          {...{ game, tables, onClose, onMessage }}
        />
      )
    }
    const { caster, page, spell } = place
    const person = rosterOf(game, caster)
    const castOn = (ally: string, boon?: Boon): Command => ({
      ...{ type: 'CastInCamp', character: caster, spell },
      ally: Number(ally),
      ...(boon && { boon }),
    })
    const isBoon = rowOf(tables.spells.spells, spell).effect.type === 'Boon'
    const boonsOf = (ally: string) =>
      boonItems(rosterOf(game, Number(ally)), tables, (boon) => session.check(castOn(ally, boon)))
    const { name, school, level } = rowOf(tables.spellLearning.spells, spell)
    const left = `（残り ${person.mp[school][level - 1] ?? 0}）`
    if (place.at === 'Destination') {
      const castTo = (destination: WarpTarget): Command => ({
        ...{ type: 'CastInCamp', character: caster, spell, destination },
      })
      return (
        <DestinationPicker
          title={`${person.name}: ${name} でどこへ飛びますか？${left}`}
          problemOf={(target) => session.check(castTo(target))}
          onPick={(target) => {
            cast(castTo(target))
          }}
          onBack={() => {
            go({ at: 'Spell', caster, page })
          }}
          {...{ game, tables, onMessage }}
        />
      )
    }
    if (place.at === 'Boon') {
      const ally = String(place.ally)
      const boons = boonsOf(ally)
      const back = () => {
        go({ at: 'Ally', caster, page, spell })
      }
      return (
        <Menu
          key="boon"
          initial={boons.find(({ disabled }) => disabled === undefined)?.id}
          title={`${rosterOf(game, place.ally).name}に、どの恩恵を与えますか？${left}`}
          items={boons}
          onChoose={(id) => {
            const chosen = boons.find((item) => item.id === id)
            // 先に戻り、Enter の連打で別の恩恵まで唱えないようにする
            back()
            if (chosen) cast(castOn(ally, chosen.boon))
          }}
          onBack={back}
          onMessage={onMessage}
        />
      )
    }
    if (place.at === 'Confirm') {
      const patient = rosterOf(game, place.ally)
      const back = () => {
        go({ at: 'Ally', caster, page, spell })
      }
      return (
        <Menu
          key="confirm"
          title={confirmRevival(patient, spell, tables)}
          items={CONFIRM_ITEMS}
          onChoose={(answer) => {
            back()
            if (answer === 'yes') cast(castOn(String(patient.id)))
          }}
          onBack={back}
          onMessage={onMessage}
        />
      )
    }
    const items = patientItems(game).map((item) => ({
      ...item,
      disabled: isBoon ? noBoonReason(boonsOf(item.id)) : disabledBy(session.check(castOn(item.id))),
    }))
    return (
      <Menu
        // 唱えるたびにメニューを作り直し、ダブルクリックで2回唱えないようにする
        key={[...person.mp.Mage, ...person.mp.Priest].join()}
        name="spells/Ally"
        initial={items.find(({ disabled }) => disabled === undefined)?.id}
        title={`${person.name}: 誰に ${name} を唱えますか？${left}`}
        items={items}
        onChoose={(id) => {
          if (isBoon) go({ at: 'Boon', caster, page, spell, ally: Number(id) })
          else if (revivalOf(rosterOf(game, Number(id)), spell, tables))
            go({ at: 'Confirm', caster, page, spell, ally: Number(id) })
          else cast(castOn(id))
        }}
        onBack={() => {
          go({ at: 'Spell', caster, page })
        }}
        onMessage={onMessage}
      />
    )
  }
  return <Windows path={campSpellPath(place)} render={render} />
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
