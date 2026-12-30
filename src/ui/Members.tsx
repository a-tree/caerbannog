import { useContext, useState } from 'react'
import { definitionOf, itemName } from '../domain/equipment.ts'
import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import type { Command, GameEvent } from '../domain/turn.ts'
import { choosesWarp } from '../domain/destination.ts'
import { warpTargets, type WarpTarget } from '../domain/warp.ts'
import { hasEffect, spellIn } from '../domain/itemUse.ts'
import { CastScreen } from './CastScreen.tsx'
import { ATTRIBUTE_NAMES, classNameOf, listKey, partyItems } from './labels.ts'
import {
  actionItems,
  gatherProblem,
  pickItems,
  questionOf,
  type ItemAction,
  type ItemContext,
} from './memberMenu.ts'
import { CONFIRM_ITEMS, Menu } from './Menu.tsx'
import { firstEnabled, type MenuItem } from './menu.ts'
import { disabledBy, messageOf } from './messages.ts'
import { Rename } from './Name.tsx'
import { newsOf } from './news.ts'
import { membersPath, type MembersPlace } from './paths.ts'
import { Book, Sheet } from './Sheet.tsx'
import {
  casterProblem,
  coatItems,
  patientItems,
  readSchoolItems,
  stuckItems,
  wearerItems,
} from './spellMenu.ts'
import type { TownProps } from './Town.tsx'
import { TrailContext } from './trail.ts'
import { DestinationPicker } from './WarpMenus.tsx'
import { Windows } from './Windows.tsx'

interface Props extends TownProps {
  readonly onClose: () => void
  /** 品か呪文でパーティが移り、キャンプを出た。街では起きない */
  readonly onDepart?: (events: readonly GameEvent[], after: Game) => void
}

/** 酒場とキャンプの「仲間を見る」。確認、アイテム、呪文、お金を集めること（REQ-49, 181, 182, 184, 211）。名前の変更は酒場だけ（REQ-188） */
export function Members({ game, session, tables, onMessage, onClose, onDepart }: Props) {
  const [place, setPlace] = useState<MembersPlace>({ at: 'Who' })
  /** 操作した回数。操作のたびに品の一覧を作り直し、ダブルクリックで続けて操作しないようにする */
  const [done, setDone] = useState(0)
  const inCamp = game.mode === 'Camp'
  const trail = useContext(TrailContext)
  const context: ItemContext = { game, tables, check: session.check }
  const go = (next: MembersPlace) => {
    onMessage('')
    setPlace(next)
  }
  const menuAt = <Id extends string>(
    at: MembersPlace['at'],
    title: string | undefined,
    items: readonly MenuItem<Id>[],
    onChoose: (id: Id) => void,
    back: () => void,
    initial?: Id,
  ) => (
    <Menu
      key={`${at}/${done}`}
      name={`members/${at}`}
      {...{ title, items, onChoose, onMessage, initial }}
      onBack={back}
    />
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

    if ('caster' in place) {
      return (
        <CastScreen
          {...{ game, session, tables, onMessage, place, go }}
          onBack={() => {
            go({ at: 'Spells', target: place.caster })
          }}
          onDepart={(events, after) => {
            onDepart?.(events, after)
          }}
        />
      )
    }

    const { target } = place
    const person = game.roster.find((c) => c.id === target)
    if (!person) throw new Error(`${target} が名簿にいない`)
    const toSheet = () => {
      go({ at: 'Sheet', target })
    }
    if (place.at === 'Sheet') {
      const readable = readSchoolItems(person, tables)
      const items = [
        { id: 'Items', key: 'i', label: 'アイテム' },
        {
          id: 'Spells',
          ...{ key: 's', label: '呪文' },
          disabled: firstEnabled(readable) === undefined ? '呪文を覚えていません' : undefined,
        },
        { id: 'gather', key: 'm', label: 'お金を集める', disabled: gatherProblem(game, target) },
        {
          id: 'Rename',
          ...{ key: 'n', label: '名前' },
          disabled: inCamp ? '名前は、街の酒場か訓練所で変えられます' : undefined,
        },
      ] as const
      return (
        <Sheet {...{ person, tables }}>
          {menuAt(
            place.at,
            undefined,
            items,
            (id) => {
              if (id !== 'gather') {
                go({ at: id, target })
                return
              }
              const result = session.dispatch({ type: 'GatherGold', character: target })
              setDone(done + 1)
              onMessage(result.type === 'Accepted' ? `${person.name}にお金を集めました` : messageOf(result))
            },
            () => {
              go({ at: 'Who' })
            },
          )}
        </Sheet>
      )
    }
    if (place.at === 'Rename') {
      return (
        <Rename
          name="members/Rename"
          {...{ target, game, session, onMessage }}
          onClose={() => {
            // 変えたことを知らせるメッセージを消さない
            setPlace({ at: 'Sheet', target })
          }}
        />
      )
    }
    if (place.at === 'Spells') {
      const items = [
        { id: 'ReadSchool', key: 'r', label: '読む' },
        {
          id: 'School',
          ...{ key: 'z', label: '唱える' },
          disabled: inCamp ? casterProblem(person, 'Camp', tables) : '街では、呪文を唱えられません',
        },
      ] as const
      return menuAt(
        place.at,
        '呪文をどうしますか？',
        items,
        (id) => {
          go(id === 'School' ? { at: id, caster: target } : { at: id, target })
        },
        toSheet,
      )
    }
    if (place.at === 'ReadSchool') {
      const items = readSchoolItems(person, tables)
      return menuAt(
        place.at,
        'どちらの呪文を読みますか？',
        items,
        (school) => {
          go({ at: 'Book', target, school })
        },
        () => {
          go({ at: 'Spells', target })
        },
        firstEnabled(items),
      )
    }
    if (place.at === 'Book') {
      return (
        <Book
          {...{ person, tables, onMessage }}
          school={place.school}
          onBack={() => {
            go({ at: 'ReadSchool', target })
          }}
        />
      )
    }
    if (place.at === 'Items') {
      const items = actionItems(context, person)
      return menuAt(
        place.at,
        'アイテムをどうしますか？',
        items,
        (action) => {
          go({ at: 'Pick', target, action })
        },
        toSheet,
        firstEnabled(items),
      )
    }

    /** 操作を終えて、品を選ぶ一覧に戻る。品を失う操作の後は「戻る」に合わせ、Enter の連打で次の品まで失わないようにする */
    const finish = (action: ItemAction) => {
      if (action !== 'equip' && action !== 'unequip') {
        const after = session.getState().game?.roster.find((c) => c.id === target)
        trail.point('members/Pick', after?.inventory.length ?? 0)
        // 行動の一覧でも「戻る」に合わせる。同じ行動のままだと、連打で次の品を選んでしまう
        trail.point('members/Items', actionItems(context, person).length)
      }
      setDone(done + 1)
      setPlace({ at: 'Pick', target, action })
    }
    /** 操作して、できたら品を選ぶ一覧に戻る */
    const perform = (action: ItemAction, item: number, command: Command, news = '') => {
      const result = session.dispatch(command)
      if (result.type === 'Rejected') {
        onMessage(messageOf(result))
        return
      }
      const { events, game: after } = session.getState()
      // 目印を置くと turn が進むので、襲われることがある（REQ-278）
      if (after && inCamp && after.mode !== 'Camp') {
        onDepart?.(events, after)
        return
      }
      finish(action)
      const cursed = events.some((event) => event.type === 'CursedItemEquipped')
      const told = after && command.type === 'PlaceMarker' ? newsOf(events, after, tables).join('。') : news
      onMessage(cursed ? `${nameOf(item)}は呪われていました！ はずせません` : told)
    }
    const entryOf = (item: number) => {
      const entry = person.inventory.find((e) => e.item.id === item)
      if (!entry) throw new Error(`${target} が ${item} を持っていない`)
      return entry
    }
    const nameOf = (item: number) => itemName(entryOf(item).item, tables)
    const usage = (item: number, aim: Aim = {}): Command => ({
      ...{ type: 'UseItem', character: target, item },
      ...aim,
    })
    /** 使う。結果を知らせて、品を選ぶ一覧に戻る */
    const use = (item: number, aim: Aim = {}) => {
      const result = session.dispatch(usage(item, aim))
      const { events, game: after } = session.getState()
      if (result.type === 'Rejected') onMessage(messageOf(result))
      else if (after && inCamp && after.mode !== 'Camp') onDepart?.(events, after)
      else if (after) {
        finish('use')
        onMessage(newsOf(events, after, tables).join('。'))
      }
    }
    if (place.at === 'Pick') {
      const { action } = place
      const items = pickItems(context, person, action)
      return menuAt(
        place.at,
        items.length === 0 ? '持ち物はありません' : `${questionOf(action)}（E は装備中）`,
        items,
        (id) => {
          const item = Number(id)
          const name = nameOf(item)
          const definition = definitionOf(entryOf(item).item.definitionId, tables)
          const on = { character: target, item }
          if (action === 'equip') {
            const { ammo } = definition
            const lacksAmmo = ammo !== null && !person.inventory.some((e) => e.item.definitionId === ammo)
            const warning = lacksAmmo
              ? `。${definitionOf(ammo, tables).name}を持っていないので、まだ使えません`
              : ''
            perform(action, item, { type: 'EquipItem', ...on }, `${name}を装備しました${warning}`)
          } else if (action === 'unequip') {
            perform(action, item, { type: 'UnequipItem', ...on }, `${name}をはずしました`)
          } else if (action === 'give') go({ at: 'GiveTo', target, item })
          else if (action === 'discard') {
            // 足元に落ちるだけで拾い直せるので、確かめない（REQ-184）
            if (inCamp)
              perform(
                action,
                item,
                { type: 'DiscardItem', ...on, confirmed: true },
                `${name}を足元に捨てました`,
              )
            else go({ at: 'ConfirmDiscard', target, item })
          } else {
            const spell = spellIn(person, item, tables)
            if (definition.kind === 'Marker') perform(action, item, { type: 'PlaceMarker', ...on })
            else if (definition.invoke !== null) go({ at: 'ConfirmUse', target, item })
            else if (spell?.target === 'Ally') go({ at: 'UseOn', target, item })
            else if (spell && choosesWarp(spell.effect) && warpTargets(game).length > 0)
              go({ at: 'UseTo', target, item })
            else use(item)
          }
        },
        () => {
          go({ at: 'Items', target })
        },
        firstEnabled(items),
      )
    }

    const { item } = place
    const entry = entryOf(item)
    const name = nameOf(item)
    if (place.at === 'UseOn') {
      const effect = spellIn(person, item, tables)?.effect.type
      const isUnbinding = effect === 'Unbind'
      const patients = isUnbinding
        ? wearerItems(game, tables)
        : effect === 'Envenom'
          ? coatItems(game, tables)
          : patientItems(game)
      return menuAt(
        place.at,
        `${name}を誰に使いますか？`,
        patients,
        (ally) => {
          if (isUnbinding) go({ at: 'Unbind', target, item, ally: Number(ally) })
          else use(item, { ally: Number(ally) })
        },
        () => {
          go({ at: 'Pick', target, action: 'use' })
        },
        firstEnabled(patients),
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
          use(item, { ally, bound: Number(bound) })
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
          problemOf={(destination) => session.check(usage(item, { destination }))}
          onPick={(destination) => {
            use(item, { destination })
          }}
          onBack={() => {
            go({ at: 'Pick', target, action: 'use' })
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
          if (answer === 'yes') use(item)
          else go({ at: 'Pick', target, action: 'use' })
        },
        () => {
          go({ at: 'Pick', target, action: 'use' })
        },
      )
    }
    if (place.at === 'ConfirmDiscard') {
      const count = entry.item.quantity > 1 ? ` ${entry.item.quantity} 個` : ''
      return menuAt(
        place.at,
        `${name}${count}を捨てます。元に戻せません。よろしいですか？`,
        CONFIRM_ITEMS,
        (answer) => {
          if (answer === 'yes')
            perform(
              'discard',
              item,
              { type: 'DiscardItem', character: target, item, confirmed: true },
              `${name}を捨てました`,
            )
          else go({ at: 'Pick', target, action: 'discard' })
        },
        () => {
          go({ at: 'Pick', target, action: 'discard' })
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
        (id) => disabledBy(session.check(give(id))),
      ),
      (id) => {
        const to = game.roster.find((c) => String(c.id) === id)
        perform('give', item, give(Number(id)), `${to?.name ?? ''}に${name}を渡しました`)
      },
      () => {
        go({ at: 'Pick', target, action: 'give' })
      },
    )
  }
  return <Windows path={membersPath(place)} render={render} />
}

/** 品を使う相手、外す装備、行き先 */
interface Aim {
  readonly ally?: number
  readonly bound?: number
  readonly destination?: WarpTarget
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
