import { isWeapon, itemName, weaponOf, definitionOf, type WieldCommand } from '../domain/equipment.ts'
import type { Game } from '../domain/game.ts'
import { membersInOrder } from '../domain/party.ts'
import type { Tables } from '../domain/tables.ts'
import type { Command, Reason } from '../domain/turn.ts'
import { itemLabel, rangeLabel } from './labels.ts'
import { BACK, firstEnabled, type MenuItem } from './menu.ts'
import { disabledBy } from './messages.ts'

// 移動画面で武器を持ち替える者と、武器の選択肢（REQ-266, 267、docs/design/ui.md）

type Member = Game['roster'][number]
type Check = (command: Command) => Reason | null

/** 「素手になる」の id。武器の id はアイテムの番号 */
export const BARE_HANDS = 'bare'

export const commandOf = (character: number, id: string): WieldCommand => ({
  ...{ type: 'WieldWeapon', character },
  item: id === BARE_HANDS ? null : Number(id),
})

/** 武器の選択肢。選べない武器も、理由を付けて並べる */
export function weaponItems(member: Member, check: Check, tables: Tables): MenuItem[] {
  const problemOf = (id: string) => disabledBy(check(commandOf(member.id, id)))
  const weapons = member.inventory
    .filter((entry) => isWeapon(entry, tables))
    .map((entry, i) => {
      const id = String(entry.item.id)
      const definition = definitionOf(entry.item.definitionId, tables)
      const { ammo } = definition
      const lacksAmmo = ammo !== null && !member.inventory.some(({ item }) => item.definitionId === ammo)
      const note = `${rangeLabel(definition, tables) ?? ''}${lacksAmmo ? '。弾を持っていない' : ''}`
      return {
        ...{ id, key: String(i + 1), label: `${itemLabel(entry, tables)}（${note}）` },
        disabled: problemOf(id),
      }
    })
  return [...weapons, { id: BARE_HANDS, key: '0', label: '素手になる', disabled: problemOf(BARE_HANDS) }]
}

/** 初めに合わせる武器。Enter の連打で、武器を外したり、呪われていると分かっている武器を持ったりしないように、ほかになければ「戻る」 */
export function initialWeapon({ inventory }: Member, items: readonly MenuItem[]): string {
  const cursed = inventory.filter(({ item }) => item.curseKnown).map(({ item }) => String(item.id))
  return firstEnabled(items.filter(({ id }) => id !== BARE_HANDS && !cursed.includes(id))) ?? BACK
}

/** 持ち替える者の選択肢。今の武器を添え、替えられない者には理由を示す */
export const wielderItems = (game: Game, check: Check, tables: Tables): MenuItem[] =>
  membersInOrder(game).map((member, i) => {
    const weapon = weaponOf(member, tables)
    return {
      ...{ id: String(member.id), key: String(i + 1) },
      label: `${member.name}（${weapon ? itemName(weapon.item, tables) : '素手'}）`,
      disabled: problemOf(member, check, tables),
    }
  })

function problemOf(member: Member, check: Check, tables: Tables): string | undefined {
  if (weaponItems(member, check, tables).some(({ disabled }) => disabled === undefined)) return undefined
  // 素手になれない理由が、行動できないか呪いなら、どの武器にも替えられない
  const reason = check(commandOf(member.id, BARE_HANDS))
  return reason === 'NotEquipped' ? '装備できる武器を持っていません' : disabledBy(reason)
}
