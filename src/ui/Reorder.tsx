import { useState } from 'react'
import { partyItems } from './labels.ts'
import { Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { messageOf } from './messages.ts'
import { pickNext } from './order.ts'
import type { TownProps } from './Town.tsx'

/** 酒場とキャンプのメニューに置く項目 */
export const reorderItem = (members: readonly number[]): MenuItem<'Reorder'> => ({
  ...{ id: 'Reorder', key: 'o', label: '並べ替える' },
  disabled: members.length < 2 ? '並べ替える仲間がいません' : undefined,
})

/** 先頭から順に1人ずつ選び直す（REQ-190）。Esc で1人前に戻る */
export function Reorder(props: TownProps & { readonly onClose: () => void }) {
  const { game, session, tables, onMessage, onClose } = props
  const { members } = game.party
  const [picked, setPicked] = useState<readonly number[]>([])
  const nameOf = (id: number) => game.roster.find((c) => c.id === id)?.name ?? ''
  const soFar = picked.map((id, index) => `${index + 1} ${nameOf(id)}`).join('、')
  return (
    <Menu
      key={picked.length}
      name={`reorder/${picked.length}`}
      title={`${picked.length + 1}番目は誰ですか？${soFar && `（${soFar}）`}`}
      // 選んだ者を除いても、残りの者のキーは変えない
      items={partyItems(game, tables, members).filter(({ id }) => !picked.includes(Number(id)))}
      onChoose={(id) => {
        const next = pickNext(members, picked, Number(id))
        if (!next.order) {
          onMessage('')
          setPicked(next.picked)
          return
        }
        const result = session.dispatch({ type: 'ReorderParty', members: next.order })
        if (result.type === 'Accepted') onClose()
        onMessage(result.type === 'Accepted' ? '並べ替えました' : messageOf(result))
      }}
      onBack={() => {
        onMessage('')
        if (picked.length === 0) onClose()
        else setPicked(picked.slice(0, -1))
      }}
      onMessage={onMessage}
    />
  )
}
