import { useState } from 'react'
import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import type { Reason } from '../domain/turn.ts'
import type { WarpTarget } from '../domain/warp.ts'
import { CONFIRM_ITEMS, Menu } from './Menu.tsx'
import { messageOf } from './messages.ts'
import type { TownProps } from './Town.tsx'
import { confirmRemoval, isHere, targetName, warpTargetItems } from './warpMenu.ts'

interface PickerProps {
  readonly game: Game
  readonly tables: Tables
  readonly title: string
  /** その行き先へ飛べない理由 */
  readonly problemOf: (target: WarpTarget) => Reason | null
  readonly onPick: (target: WarpTarget) => void
  readonly onBack: () => void
  readonly onMessage: (text: string) => void
}

/** MALOR の行き先を選ぶ（REQ-97）。呪文と、転移の兜で使う */
export function DestinationPicker(props: PickerProps) {
  const { game, tables, title, problemOf, onPick, onBack, onMessage } = props
  const items = warpTargetItems(game, tables, problemOf)
  // 置いたばかりの足元の目印に合わせると、Enter の連打で MP を無駄にする
  const usable = items.filter(({ disabled }) => disabled === undefined)
  const first = usable.find(({ target }) => !isHere(target, game)) ?? usable[0]
  return (
    <Menu
      key="destination"
      initial={first?.id}
      {...{ title, items, onBack, onMessage }}
      onChoose={(id) => {
        const chosen = items.find((item) => item.id === id)
        if (chosen) onPick(chosen.target)
      }}
    />
  )
}

/** 目印か、登録済みのワープ先を消す（REQ-162） */
export function RemoveWarps(props: TownProps & { readonly onClose: () => void }) {
  const { game, session, tables, onMessage, onClose } = props
  const [chosen, setChosen] = useState<WarpTarget>()
  if (!chosen) {
    const items = warpTargetItems(game, tables)
    return (
      <Menu
        key="which"
        name="warps"
        title="MALOR の行き先のうち、どれを消しますか？"
        items={items}
        onChoose={(id) => {
          onMessage('')
          setChosen(items.find((item) => item.id === id)?.target)
        }}
        onBack={onClose}
        onMessage={onMessage}
      />
    )
  }
  const back = () => {
    setChosen(undefined)
  }
  return (
    <Menu
      key="confirm"
      title={confirmRemoval(chosen, game, tables)}
      items={CONFIRM_ITEMS}
      onChoose={(answer) => {
        if (answer === 'no') {
          back()
          return
        }
        const result = session.dispatch({ type: 'RemoveWarp', target: chosen })
        // 閉じるとメッセージが消えるので、先に閉じる
        onClose()
        onMessage(
          result.type === 'Accepted' ? `${targetName(chosen, game, tables)}を消しました` : messageOf(result),
        )
      }}
      onBack={back}
      onMessage={onMessage}
    />
  )
}
