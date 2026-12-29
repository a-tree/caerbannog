import type { Boon } from '../domain/boons.ts'
import type { Game } from '../domain/game.ts'
import { revivalOf } from '../domain/spells.ts'
import { rowOf } from '../domain/tables.ts'
import type { Command, GameEvent } from '../domain/turn.ts'
import { choosesWarp } from '../domain/destination.ts'
import { warpTargets, type WarpTarget } from '../domain/warp.ts'
import { CONFIRM_ITEMS, Menu, type Page } from './Menu.tsx'
import { firstEnabled } from './menu.ts'
import { disabledBy, messageOf } from './messages.ts'
import { newsOf } from './news.ts'
import type { CastPlace } from './paths.ts'
import {
  boonItems,
  castSchoolItems,
  confirmRevival,
  firstPage,
  noBoonReason,
  pagesAround,
  patientItems,
  spellItems,
} from './spellMenu.ts'
import type { TownProps } from './Town.tsx'
import { DestinationPicker } from './WarpMenus.tsx'

interface Props extends TownProps {
  readonly place: CastPlace
  /** 次の画面に移る。前のメッセージは消す */
  readonly go: (place: CastPlace) => void
  /** 系統を選ぶ画面から戻る */
  readonly onBack: () => void
  /** 呪文でパーティが移り、キャンプを出た */
  readonly onDepart: (events: readonly GameEvent[], after: Game) => void
}

/** キャンプで唱える、1つの画面。系統 → 呪文（1レベルずつ）→ 相手 の順に選ぶ。蘇生なら続けて確認し、IHALON なら恩恵を選ぶ。MALOR は、相手の代わりに行き先を選ぶ */
export function CastScreen({ game, session, tables, onMessage, place, go, onBack, onDepart }: Props) {
  const { caster } = place
  const person = rosterOf(game, caster)
  /** 唱えるたびにメニューを作り直し、ダブルクリックで2回唱えないようにする */
  const casts = [...person.mp.Mage, ...person.mp.Priest].join()
  /** 唱える。続けて唱えられるように、画面はそのままにする */
  const cast = (command: Command) => {
    const result = session.dispatch(command)
    const { events, game: after } = session.getState()
    if (result.type === 'Rejected') onMessage(messageOf(result))
    else if (after && after.mode !== 'Camp') onDepart(events, after)
    else if (after) onMessage(newsOf(events, after, tables).join('。'))
  }
  if (place.at === 'School') {
    const items = castSchoolItems(person, tables)
    return (
      <Menu
        key="school"
        name={`cast/School/${caster}`}
        title={`${person.name}: どちらの呪文を唱えますか？`}
        initial={firstEnabled(items)}
        items={items}
        onChoose={(school) => {
          const page = firstPage(person, school, tables)
          if (page !== undefined) go({ at: 'Page', caster, page })
        }}
        {...{ onBack, onMessage }}
      />
    )
  }
  if (place.at === 'Page') {
    const { page } = place
    const { title, previous, next } = pagesAround(person, page, tables)
    const turnTo = (to: typeof next): Page | undefined =>
      to && {
        label: `レベル${to.level}`,
        onTurn: () => {
          go({ at: 'Page', caster, page: to.id })
        },
      }
    const items = spellItems(person, 'Camp', page, tables)
    return (
      <Menu
        key={`${page}/${casts}`}
        name={`cast/${page}/${caster}`}
        title={`${person.name}: ${title}`}
        initial={firstEnabled(items)}
        items={items}
        pages={{ previous: turnTo(previous), next: turnTo(next) }}
        onChoose={(spell) => {
          const { target, effect } = rowOf(tables.spells.spells, spell)
          if (target === 'Ally') go({ at: 'Ally', caster, page, spell })
          else if (choosesWarp(effect) && warpTargets(game).length > 0)
            go({ at: 'Destination', caster, page, spell })
          else cast({ type: 'CastInCamp', character: caster, spell })
        }}
        onBack={() => {
          go({ at: 'School', caster })
        }}
        onMessage={onMessage}
      />
    )
  }
  const { page, spell } = place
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
          go({ at: 'Page', caster, page })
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
        initial={firstEnabled(boons)}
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
      key={casts}
      name="cast/Ally"
      initial={firstEnabled(items)}
      title={`${person.name}: 誰に ${name} を唱えますか？${left}`}
      items={items}
      onChoose={(id) => {
        if (isBoon) go({ at: 'Boon', caster, page, spell, ally: Number(id) })
        else if (revivalOf(rosterOf(game, Number(id)), spell, tables))
          go({ at: 'Confirm', caster, page, spell, ally: Number(id) })
        else cast(castOn(id))
      }}
      onBack={() => {
        go({ at: 'Page', caster, page })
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
