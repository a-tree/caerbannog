import { useContext, useEffect } from 'react'
import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import {
  initialItem,
  initialUser,
  itemMenuName,
  usableItems,
  userItems,
  type ItemChoice,
  type ItemStep,
} from './itemMenu.ts'
import { Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { TrailContext } from './trail.ts'

interface Props {
  readonly game: Game
  readonly tables: Tables
  readonly step: ItemStep
  /** 前に選んだ品。続けて使えるように、初めに合わせておく */
  readonly last: ItemChoice | null
  readonly onStep: (step: ItemStep) => void
  readonly onPick: (choice: ItemChoice) => void
  readonly onLeave: () => void
  readonly onMessage: (text: string) => void
}

/** 移動画面で使う者と品（REQ-213）。選んだら、続けて方向を待つ */
export function FieldItems({ game, tables, step, last, onStep, onPick, onLeave, onMessage }: Props) {
  const trail = useContext(TrailContext)
  // 開き直したときは、最後に選んだ品から始める
  useEffect(
    () => () => {
      trail.clear()
    },
    [trail],
  )
  const menu = (
    title: string,
    items: readonly MenuItem[],
    initial: string | undefined,
    onChoose: (id: number) => void,
    onBack: () => void,
  ) => {
    return (
      <Menu
        key={itemMenuName(step)}
        name={itemMenuName(step)}
        initial={initial}
        onChoose={(id) => {
          onChoose(Number(id))
        }}
        {...{ title, items, onBack, onMessage }}
      />
    )
  }
  if (step.at === 'Who') {
    const users = userItems(game, 'Exploration', tables)
    return menu(
      '誰が使いますか？',
      users,
      initialUser(users, last),
      (user) => {
        onStep({ at: 'Item', user })
      },
      onLeave,
    )
  }
  const { user } = step
  const person = game.roster.find(({ id }) => id === user)
  if (!person) throw new Error(`${user} が名簿にいない`)
  const items = usableItems(person, 'Exploration', tables)
  return menu(
    `${person.name}: どの品を使いますか？`,
    items,
    initialItem(person, items, last),
    (item) => {
      const definitionId = person.inventory.find((e) => e.item.id === item)?.item.definitionId
      if (definitionId !== undefined) onPick({ user, item, definitionId })
    },
    () => {
      onStep({ at: 'Who' })
    },
  )
}
