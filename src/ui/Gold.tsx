import { peopleOf } from './labels.ts'
import { Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { messageOf } from './messages.ts'
import type { TownProps } from './Town.tsx'

type GoldAction = 'GatherGold' | 'ShareGold'
/** 酒場・商店・宿屋のメニューに置く項目（REQ-182, 183） */
export const GOLD_ITEMS: readonly MenuItem<GoldAction>[] = [
  { id: 'GatherGold', key: 'g', label: 'お金を集める' },
  { id: 'ShareGold', key: 'd', label: 'お金を分ける' },
]

interface Props extends TownProps {
  readonly action: GoldAction
  readonly onClose: () => void
}

/** お金を集める者か、分ける者を選ぶ */
export function Gold({ game, session, tables, onMessage, action, onClose }: Props) {
  const gathering = action === 'GatherGold'
  const purse = (id: string) => game.roster.find((c) => String(c.id) === id)
  return (
    <Menu
      title={
        gathering
          ? '誰に集めますか？'
          : '誰のお金を全員に配りますか？（同じ額にするには、先に集めてください）'
      }
      items={peopleOf(game, tables, game.party.members).map((item) => ({
        ...item,
        label: `${item.label}  ${purse(item.id)?.gold ?? 0} G`,
      }))}
      onChoose={(id) => {
        const result = session.dispatch({ type: action, character: Number(id) })
        const name = purse(id)?.name ?? ''
        const done = gathering ? `${name}にお金を集めました` : `${name}のお金を分けました`
        if (result.type === 'Accepted') onClose()
        onMessage(result.type === 'Accepted' ? done : messageOf(result))
      }}
      onBack={() => {
        onMessage('')
        onClose()
      }}
      onMessage={onMessage}
    />
  )
}
