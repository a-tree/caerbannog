import { useContext, useState } from 'react'
import { knownBy } from '../domain/magic.ts'
import { armorClass, definitionOf, itemName } from '../domain/equipment.ts'
import type { Game } from '../domain/game.ts'
import { ATTRIBUTES } from '../domain/roster.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import type { Command, GameEvent } from '../domain/turn.ts'
import { choosesWarp } from '../domain/destination.ts'
import { warpTargets, type WarpTarget } from '../domain/warp.ts'
import { hasEffect, itemProblem, spellIn } from '../domain/itemUse.ts'
import {
  ATTRIBUTE_NAMES,
  classNameOf,
  itemLabel,
  listKey,
  partyItems,
  peopleOf,
  ALIGNMENTS,
  conditionOf,
  rangeLabel,
  titledName,
} from './labels.ts'
import { CONFIRM_ITEMS, Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { disabledBy, messageOf } from './messages.ts'
import { Rename } from './Name.tsx'
import { newsOf } from './news.ts'
import { membersPath, type MembersPlace } from './paths.ts'
import { patientItems, stuckItems } from './spellMenu.ts'
import type { TownProps } from './Town.tsx'
import { TrailContext } from './trail.ts'
import { DestinationPicker } from './WarpMenus.tsx'
import { Windows } from './Windows.tsx'

/** 酒場とキャンプの「仲間を見る」。確認、装備の付け外し、使うこと、受け渡し、捨てること（REQ-49, 181, 184, 211）。名前の変更は酒場だけ（REQ-188） */
export function Members(
  props: TownProps & {
    readonly onClose: () => void
    /** 品でパーティが移り、キャンプを出た。街では起きない */
    readonly onDepart?: (events: readonly GameEvent[], after: Game) => void
  },
) {
  const { game, session, tables, onMessage, onClose, onDepart } = props
  const [place, setPlace] = useState<MembersPlace>({ at: 'Who' })
  const inCamp = game.mode === 'Camp'
  const trail = useContext(TrailContext)
  const go = (next: MembersPlace) => {
    onMessage('')
    setPlace(next)
  }
  const check = (command: Command) => disabledBy(session.check(command))
  /** 持ち物の一覧で、品の後に並べる項目 */
  const extras = inCamp ? [] : VIEWER_ITEMS
  /** 持ち物の一覧の「戻る」に合わせる。Enter の連打で、品を装備したり捨てたりするのを防ぐ */
  const pointBack = (inventory: Game['roster'][number]['inventory']) => {
    trail.point('members/Sheet', inventory.length + extras.length)
  }
  const menuAt = <Id extends string>(
    at: MembersPlace['at'],
    title: string,
    items: readonly MenuItem<Id>[],
    onChoose: (id: Id) => void,
    back: () => void,
    initial?: Id,
  ) => (
    <Menu key={at} name={`members/${at}`} {...{ title, items, onChoose, onMessage, initial }} onBack={back} />
  )

  /** 持ち物を開く。BISHOP が呪いを見分けたら知らせる（REQ-118） */
  const inspect = (target: number) => {
    const result = session.dispatch({ type: 'InspectCharacter', character: target })
    if (result.type === 'Rejected') {
      onMessage(messageOf(result))
      return
    }
    const { events, game: after } = session.getState()
    const inventory = after?.roster.find((c) => c.id === target)?.inventory ?? []
    const names = events.flatMap((event) => {
      const entry =
        event.type === 'CurseDetected' ? inventory.find((e) => e.item.id === event.item) : undefined
      return entry ? [itemName(entry.item, tables)] : []
    })
    setPlace({ at: 'Sheet', target })
    onMessage(names.length === 0 ? '' : `司教が呪いを見抜きました: ${names.join('、')}`)
  }

  const render = (place: MembersPlace) => {
    if (place.at === 'Who') {
      return menuAt(
        place.at,
        '誰を見ますか？',
        partyItems(game, tables, game.party.members),
        (id) => {
          inspect(Number(id))
        },
        onClose,
      )
    }

    const { target } = place
    const person = game.roster.find((c) => c.id === target)
    if (!person) throw new Error(`${target} が名簿にいない`)
    const sheet = { at: 'Sheet', target } as const
    if (place.at === 'Rename') {
      return (
        <Rename
          name="members/Rename"
          {...{ target, game, session, onMessage }}
          onClose={() => {
            setPlace(sheet)
          }}
        />
      )
    }
    if (place.at === 'Sheet') {
      return (
        <>
          <Sheet person={person} tables={tables} />
          {menuAt(
            place.at,
            person.inventory.length === 0 ? '持ち物はありません' : '持ち物（E は装備中）',
            [
              ...person.inventory.map((entry, index) => ({
                id: String(entry.item.id),
                key: listKey(index),
                label: itemLabel(entry, tables),
              })),
              ...extras,
            ],
            (id) => {
              go(id === RENAME ? { at: 'Rename', target } : { at: 'Item', target, item: Number(id) })
            },
            () => {
              go({ at: 'Who' })
            },
          )}
        </>
      )
    }

    const { item } = place
    const entry = person.inventory.find((e) => e.item.id === item)
    if (!entry) throw new Error(`${target} が ${item} を持っていない`)
    const name = itemName(entry.item, tables)
    /** 操作して、できたら持ち物の一覧に戻る */
    const perform = (command: Command, done: string) => {
      const result = session.dispatch(command)
      if (result.type === 'Accepted') {
        const inventory = session.getState().game?.roster.find((c) => c.id === target)?.inventory ?? []
        if (!inventory.some((e) => e.item.id === item)) pointBack(inventory)
        setPlace(sheet)
      }
      const cursed = session.getState().events.some((event) => event.type === 'CursedItemEquipped')
      if (result.type === 'Rejected') onMessage(messageOf(result))
      else onMessage(cursed ? `${name}は呪われていました！ 外せません` : done)
    }
    const usage = (aim: { ally?: number; bound?: number; destination?: WarpTarget }): Command => ({
      ...{ type: 'UseItem', character: target, item },
      ...aim,
    })
    /** 使う。結果を知らせて、持ち物の一覧に戻る */
    const use = (aim: Parameters<typeof usage>[0] = {}) => {
      const result = session.dispatch(usage(aim))
      const { events, game: after } = session.getState()
      if (result.type === 'Rejected') onMessage(messageOf(result))
      else if (after && inCamp && after.mode !== 'Camp') onDepart?.(events, after)
      else if (after) {
        // 使った品は、壊れても別の品として残るので、持ち物の数は変わらない
        if (definitionOf(entry.item.definitionId, tables).invoke !== null) pointBack(person.inventory)
        setPlace(sheet)
        onMessage(newsOf(events, after, tables).join('。'))
      }
    }
    if (place.at === 'UseOn') {
      const isUnbinding = spellIn(person, item, tables)?.effect.type === 'Unbind'
      const patients = patientItems(game).map((patient) => {
        const wearer = game.roster.find(({ id }) => String(id) === patient.id)
        const isFree = isUnbinding && wearer && stuckItems(wearer, tables).length === 0
        return { ...patient, disabled: patient.disabled ?? (isFree ? NOTHING_STUCK : undefined) }
      })
      return menuAt(
        place.at,
        `${name}を誰に使いますか？`,
        patients,
        (ally) => {
          if (isUnbinding) go({ at: 'Unbind', target, item, ally: Number(ally) })
          else use({ ally: Number(ally) })
        },
        () => {
          go({ at: 'Item', target, item })
        },
        patients.find(({ disabled }) => disabled === undefined)?.id,
      )
    }
    if (place.at === 'Unbind') {
      const { ally } = place
      const wearer = game.roster.find((c) => c.id === ally)
      if (!wearer) throw new Error(`${ally} が名簿にいない`)
      return menuAt(
        place.at,
        `${wearer.name}のどの装備を外しますか？`,
        stuckItems(wearer, tables).map(({ item: bound, label }, i) => ({
          ...{ id: String(bound), key: listKey(i), label },
        })),
        (bound) => {
          use({ ally, bound: Number(bound) })
        },
        () => {
          go({ at: 'UseOn', target, item })
        },
      )
    }
    if (place.at === 'UseTo') {
      return (
        <DestinationPicker
          title={`${name}でどこへ飛びますか？`}
          problemOf={(destination) => session.check(usage({ destination }))}
          onPick={(destination) => {
            use({ destination })
          }}
          onBack={() => {
            go({ at: 'Item', target, item })
          }}
          {...{ game, tables, onMessage }}
        />
      )
    }
    if (place.at === 'ConfirmUse') {
      return menuAt(
        place.at,
        confirmUse(name, definitionOf(entry.item.definitionId, tables), game, person, tables),
        CONFIRM_ITEMS,
        (answer) => {
          if (answer === 'yes') use()
          else go(sheet)
        },
        () => {
          go({ at: 'Item', target, item })
        },
      )
    }
    const discard = (confirmed: boolean): Command => ({
      ...{ type: 'DiscardItem', character: target },
      ...{ item, confirmed },
    })
    if (place.at === 'ConfirmDiscard') {
      const count = entry.item.quantity > 1 ? ` ${entry.item.quantity} 個` : ''
      return menuAt(
        place.at,
        `${name}${count}を捨てます。元に戻せません。よろしいですか？`,
        CONFIRM_ITEMS,
        (answer) => {
          if (answer === 'yes') perform(discard(true), `${name}を捨てました`)
          // 品のメニューに戻ると、Enter の2度押しで先頭の「装備する」まで選んでしまう
          else go(sheet)
        },
        () => {
          go({ at: 'Item', target, item })
        },
      )
    }
    if (place.at === 'Item') {
      const equip: Command = { type: 'EquipItem', character: target, item }
      const unequip: Command = { type: 'UnequipItem', character: target, item }
      const others = game.party.members.filter((id) => id !== target)
      const cannotGive = () => {
        const reasons = others.map((to) => session.check({ type: 'GiveItem', from: target, to, item }))
        if (reasons.length === 0) return '渡せる仲間がいません'
        return reasons.includes(null) ? undefined : disabledBy(reasons[0] ?? null)
      }
      const definition = definitionOf(entry.item.definitionId, tables)
      const range = rangeLabel(definition, tables)
      const spell = spellIn(person, item, tables)
      const isMarker = definition.kind === 'Marker'
      const summary = isMarker ? 'キャンプで、今いるマスに置く' : spell?.summary
      const placing: Command = { type: 'PlaceMarker', character: target, item }
      const cannotUse = isMarker
        ? inCamp
          ? check(placing)
          : disabledBy('ItemNotUsableHere')
        : disabledBy(
            person.status === 'Ok'
              ? itemProblem(person, item, inCamp ? 'Camp' : 'Town', { tables })
              : 'NotOk',
          )
      const { ammo } = definition
      const lacksAmmo = ammo !== null && !person.inventory.some((e) => e.item.definitionId === ammo)
      const warning = lacksAmmo
        ? `。${definitionOf(ammo, tables).name}を持っていないので、まだ使えません`
        : ''
      return menuAt(
        place.at,
        `${person.name}の${name}${range ? `（${range}）` : ''}`,
        [
          { id: 'equip', key: 'e', label: '装備する', disabled: check(equip) },
          { id: 'unequip', key: 'r', label: '外す', disabled: check(unequip) },
          { id: 'use', key: 'u', label: summary ? `使う（${summary}）` : '使う', disabled: cannotUse },
          { id: 'give', key: 'g', label: '仲間に渡す', disabled: cannotGive() },
          { id: 'discard', key: 'd', label: '捨てる', disabled: check(discard(true)) },
        ],
        (id) => {
          if (id === 'equip') perform(equip, `${name}を装備しました${warning}`)
          else if (id === 'unequip') perform(unequip, `${name}を外しました`)
          else if (id === 'use') {
            if (isMarker) perform(placing, `${name}を置きました`)
            else if (definition.invoke !== null) go({ at: 'ConfirmUse', target, item })
            else if (spell?.target === 'Ally') go({ at: 'UseOn', target, item })
            else if (spell && choosesWarp(spell.effect) && warpTargets(game).length > 0)
              go({ at: 'UseTo', target, item })
            else use()
          } else if (id === 'give') go({ at: 'GiveTo', target, item })
          // 足元に落ちるだけで拾い直せるので、確かめない（REQ-184）
          else if (inCamp) perform(discard(true), `${name}を足元に捨てました`)
          else go({ at: 'ConfirmDiscard', target, item })
        },
        () => {
          go(sheet)
        },
      )
    }
    const give = (to: number): Command => ({ type: 'GiveItem', from: target, to, item })
    return menuAt(
      place.at,
      `${name}を誰に渡しますか？`,
      partyItems(
        game,
        tables,
        game.party.members.filter((id) => id !== target),
        (id) => check(give(id)),
      ),
      (id) => {
        const to = game.roster.find((c) => String(c.id) === id)
        perform(give(Number(id)), `${to?.name ?? ''}に${name}を渡しました`)
      },
      () => {
        go({ at: 'Item', target, item })
      },
    )
  }
  return <Windows path={membersPath(place)} render={render} />
}

type Definition = Tables['items']['items'][number]
/** 特別な力を使う前の確認。元に戻せない変化と、壊れることがあるため */
function confirmUse(
  name: string,
  { invoke, breaks }: Definition,
  game: Game,
  user: Game['roster'][number],
  tables: Tables,
): string {
  const powers: Record<NonNullable<Definition['invoke']>, string> = {
    BecomeNinja: `クラスが${classNameOf('Ninja', tables)}に変わります`,
    GainStrength: `${ATTRIBUTE_NAMES.strength}が増えます`,
    GainMaxHp: 'HP の上限が増えます',
    HealPartyFully: 'パーティの HP が全て回復します',
  }
  const breaking = breaks?.chance === 100 ? '必ず壊れます' : '壊れることがあります'
  const risk = breaks ? `。${breaking}` : ''
  if (invoke && !hasEffect(game, user, invoke, tables))
    return `今${name}の特別な力を使っても、何も起きません${risk}。それでも使いますか？`
  return `${name}の特別な力を使うと、${invoke ? powers[invoke] : ''}${risk}。使いますか？`
}

const RENAME = 'rename'
const NOTHING_STUCK = '呪いで外せない装備がありません'

type RosterPlace = Exclude<MembersPlace, { readonly item: number }>
const isRosterPlace = (place: MembersPlace): place is RosterPlace => !('item' in place)

/** 訓練所の「キャラクターを見る」。名簿の誰でも選べる。持ち物は見るだけで、呪いも見分けない（REQ-188, 189） */
export function RosterViewer(props: TownProps & { readonly onClose: () => void }) {
  const { game, session, tables, onMessage, onClose } = props
  const [place, setPlace] = useState<RosterPlace>({ at: 'Who' })
  const go = (next: RosterPlace) => {
    onMessage('')
    setPlace(next)
  }
  const render = (place: RosterPlace) => {
    if (place.at === 'Who') {
      return (
        <Menu
          key="Who"
          name="viewer/Who"
          title="誰を見ますか？"
          items={peopleOf(
            game,
            tables,
            game.roster.map(({ id }) => id),
          )}
          onChoose={(id) => {
            go({ at: 'Sheet', target: Number(id) })
          }}
          onBack={onClose}
          onMessage={onMessage}
        />
      )
    }
    const { target } = place
    if (place.at === 'Rename') {
      return (
        <Rename
          name="viewer/Rename"
          {...{ target, game, session, onMessage }}
          onClose={() => {
            setPlace({ at: 'Sheet', target })
          }}
        />
      )
    }
    const person = game.roster.find((c) => c.id === target)
    if (!person) throw new Error(`${target} が名簿にいない`)
    return (
      <>
        <Sheet person={person} tables={tables} />
        <p>
          持ち物:{' '}
          {person.inventory.length === 0
            ? 'なし'
            : person.inventory.map((entry) => itemLabel(entry, tables).trim()).join('、')}
        </p>
        <Menu
          key="Sheet"
          name="viewer/Sheet"
          title="どうしますか？"
          items={VIEWER_ITEMS}
          onChoose={() => {
            go({ at: 'Rename', target })
          }}
          onBack={() => {
            go({ at: 'Who' })
          }}
          onMessage={onMessage}
        />
      </>
    )
  }
  return <Windows path={membersPath(place).filter(isRosterPlace)} render={render} />
}
const VIEWER_ITEMS = [{ id: RENAME, key: 'n', label: '名前を変える' }]

/** キャラクターの詳しい情報 */
function Sheet({ person, tables }: { readonly person: Game['roster'][number]; readonly tables: Tables }) {
  const known = tables.spellLearning.spells.filter((spell) => knownBy(person).has(spell.id))
  const years = Math.floor(person.age / tables.races.aging.weeksPerYear)
  const points = (school: 'Mage' | 'Priest') =>
    person.mp[school].map((left, level) => `${left}/${person.maxMp[school][level] ?? 0}`).join(' ')
  return (
    <section>
      <h2>{titledName(person)}</h2>
      <p>
        {rowOf(tables.races.races, person.race).name} {ALIGNMENTS[person.alignment]}{' '}
        {classNameOf(person.class, tables)} Lv{person.level} {conditionOf(person)}
      </p>
      <p>
        AC {armorClass(person, tables)} / HP {person.hp}/{person.maxHp} / {person.gold} G / 経験値 {person.xp}{' '}
        / {years} 歳
      </p>
      <p>{ATTRIBUTES.map((key) => `${ATTRIBUTE_NAMES[key]} ${person.attributes[key]}`).join('  ')}</p>
      <p>魔術師の MP {points('Mage')}</p>
      <p>僧侶の MP {points('Priest')}</p>
      <p>呪文: {known.length === 0 ? 'なし' : known.map((spell) => spell.name).join('、')}</p>
    </section>
  )
}
