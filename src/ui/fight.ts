import {
  groupsOf,
  strikeProblem,
  type CombatAction,
  type CombatCommand,
  type Target,
} from '../domain/combat.ts'
import { definitionOf } from '../domain/equipment.ts'
import type { Game } from '../domain/game.ts'
import { attackOf } from '../domain/melee.ts'
import { membersInOrder } from '../domain/party.ts'
import type { Foe, Reason } from '../domain/result.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import type { Command } from '../domain/turn.ts'
import type { MenuItem } from './menu.ts'
import { disabledBy } from './messages.ts'

// 戦闘画面の、敵の一覧と選択肢（docs/design/ui.md の「戦闘画面」）

/** 敵の正体が分かるようになる呪文（REQ-132） */
const REVEALS_FOES = 'latumapic'

/** 敵の名前。正体が分からなければ不確定名（REQ-132） */
export function foeName({ monsterId, identified }: Foe, { party }: Game, { monsters }: Tables): string {
  const { name, unidentifiedName } = rowOf(monsters.monsters, monsterId)
  return identified || party.activeEffects.some(({ spell }) => spell === REVEALS_FOES)
    ? name
    : unidentifiedName
}

export interface FoeGroup {
  readonly target: Target
  /** 数、名前、行動できる数 */
  readonly label: string
}
/** 参加している敵のグループ。前から順に並ぶ */
export const foeGroups = (game: Game, tables: Tables): FoeGroup[] =>
  groupsOf(game).map(({ monsterParty, group, found }) => {
    const able = found.members.filter(({ status }) => status === 'Ok').length
    return {
      target: { monsterParty, group },
      label: `${found.members.length} ${foeName(found, game, tables)} (${able})`,
    }
  })

export type Orders = Extract<CombatCommand, { type: 'ResolveRound' }>['actions']
type Member = Game['roster'][number]

/** 行動を選ぶ者。並び順 */
export const commanders = (game: Game): readonly Member[] =>
  membersInOrder(game).filter(({ status }) => status === 'Ok')

/** 1人の行動の選択肢。逃げるのは、パーティ全体（REQ-87） */
export function actionItems(
  game: Game,
  member: Member,
  tables: Tables,
): MenuItem<'fight' | 'defend' | 'flee'>[] {
  // 先頭のグループにも届かなければ、選べない
  const problem = strikeProblem(game, member, 1, { tables })
  const { ammo } = attackOf(member, tables)
  const disabled =
    problem === 'NoAmmo' && ammo !== null
      ? `${definitionOf(ammo, tables).name}を持っていません`
      : disabledBy(problem)
  return [
    { id: 'fight', key: 'f', label: '戦う', disabled },
    { id: 'defend', key: 'd', label: '防御' },
    { id: 'flee', key: 'r', label: '全員で逃げる' },
  ]
}

/** 狙うグループの選択肢。届かないものは、理由を付ける（REQ-195） */
export const aimItems = (game: Game, member: Member, tables: Tables): MenuItem[] =>
  foeGroups(game, tables).map(({ label }, i) => ({
    ...{ id: String(i), key: String(i + 1), label },
    disabled: disabledBy(strikeProblem(game, member, i + 1, { tables })),
  }))

/** 選んだ行動の一覧。最後の確認に出す */
export function orderLines(game: Game, orders: Orders, tables: Tables): string[] {
  const groups = foeGroups(game, tables)
  const textOf = (action: CombatAction): string => {
    if (action.type === 'Defend') return '防御'
    const { monsterParty, group } = action.target
    const index = groups.findIndex(
      ({ target }) => target.monsterParty === monsterParty && target.group === group,
    )
    return groups.length > 1 ? `戦う → ${index + 1}` : '戦う'
  }
  return orders.map(({ character, action }) => {
    const name = game.roster.find(({ id }) => id === character)?.name ?? ''
    return `${name}: ${textOf(action)}`
  })
}

const FRIENDLY_COMMANDS = {
  leave: { type: 'LeaveFriendly' },
  pass: { type: 'PassFriendly' },
  fight: { type: 'FightFriendly' },
} as const satisfies Record<string, Command>

/** 友好的な相手への答え（REQ-131）。押し間違いで戦わないように、「やめる」を先頭に置く */
export function friendlyItems(
  check: (command: Command) => Reason | null,
): (MenuItem & { readonly command: Command })[] {
  const passable = check(FRIENDLY_COMMANDS.pass)
  // この理由は、ほかの場面では持ち物のことを表す
  const reason = passable === 'NoRoom' ? 'ここでは狭くて入れ替われません' : disabledBy(passable)
  return [
    { id: 'leave', key: 'q', label: 'やめる', goesBack: true, command: FRIENDLY_COMMANDS.leave },
    {
      id: 'pass',
      key: 'p',
      label: '見逃す（位置を入れ替える）',
      command: FRIENDLY_COMMANDS.pass,
      disabled: reason,
    },
    { id: 'fight', key: 'f', label: '戦う', command: FRIENDLY_COMMANDS.fight },
  ]
}
