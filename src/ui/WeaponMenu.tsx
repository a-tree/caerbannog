import { useState } from 'react'
import type { Session } from '../application/session.ts'
import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import type { Command } from '../domain/turn.ts'
import { Menu } from './Menu.tsx'
import { firstEnabled } from './menu.ts'
import { commandOf, initialWeapon, weaponItems, wielderItems } from './weaponMenu.ts'

interface Props {
  readonly game: Game
  readonly session: Session
  readonly tables: Tables
  readonly onCommand: (command: Command) => void
  readonly onLeave: () => void
  readonly onMessage: (text: string) => void
}

/** 移動画面で武器を持ち替える者と武器（REQ-266） */
export function WeaponMenu({ game, session, tables, onCommand, onLeave, onMessage }: Props) {
  const [wielder, setWielder] = useState<number | null>(null)
  const member = game.roster.find(({ id }) => id === wielder)
  if (!member) {
    const wielders = wielderItems(game, session.check, tables)
    return (
      <Menu
        key="who"
        title="誰の武器を持ち替えますか？"
        initial={firstEnabled(wielders)}
        items={wielders}
        onChoose={(id) => {
          setWielder(Number(id))
        }}
        onBack={onLeave}
        onMessage={onMessage}
      />
    )
  }
  const weapons = weaponItems(member, session.check, tables)
  return (
    <Menu
      key="weapon"
      title={`${member.name}: どの武器に持ち替えますか？（E は装備中）`}
      initial={initialWeapon(member, weapons)}
      items={weapons}
      onChoose={(id) => {
        onCommand(commandOf(member.id, id))
      }}
      onBack={() => {
        setWielder(null)
      }}
      onMessage={onMessage}
    />
  )
}
