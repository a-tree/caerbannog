import { backstabProblem, strikeProblem, type CombatAction, type CombatCommand } from '../domain/combat.ts'
import { frontRow, groupsOf, type Target } from '../domain/engagement.ts'
import { definitionOf } from '../domain/equipment.ts'
import type { Game } from '../domain/game.ts'
import { attackOf } from '../domain/melee.ts'
import { isDead, isDown, membersInOrder } from '../domain/party.ts'
import type { Foe, Reason } from '../domain/result.ts'
import { coverProblem, dispelProblem, guardProblem, isHidden } from '../domain/skills.ts'
import { castProblem, combatSpells } from '../domain/spells.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import type { Command } from '../domain/turn.ts'
import type { MenuItem } from './menu.ts'
import type { School } from '../generated/t07-spell-learning.ts'
import { conditionOf } from './labels.ts'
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

export type ActionId = 'fight' | 'cast' | 'backstab' | 'hide' | 'cover' | 'dispel' | 'defend' | 'flee'
/** 1人の行動の選択肢。クラスでできないことは出さない。逃げるのは、パーティ全体（REQ-87） */
export function actionItems(game: Game, member: Member, tables: Tables): MenuItem<ActionId>[] {
  const hiding = isHidden(game, member.id)
  // 先頭のグループにも届かなければ、選べない
  const problem = hiding
    ? backstabProblem(game, member, { tables })
    : strikeProblem(game, member, 1, { tables })
  const { ammo } = attackOf(member, tables)
  const disabled =
    problem === 'NoAmmo' && ammo !== null
      ? `${definitionOf(ammo, tables).name}を持っていません`
      : disabledBy(problem)
  const canHide = tables.combat.hiding.classes.some(({ id }) => id === member.class)
  const guard = guardProblem(game, member, { tables })
  const blessing = dispelProblem(member, { tables })
  const hasAlly = allyItems(game, member, tables).length > 0
  return [
    hiding
      ? { id: 'backstab', key: 'b', label: 'バックスタブ', disabled }
      : { id: 'fight', key: 'f', label: '戦う', disabled },
    ...(spellBook(member, tables).length > 0
      ? [
          {
            ...{ id: 'cast' as const, key: 'm', label: '呪文' },
            disabled: member.silenced ? disabledBy('Silenced') : undefined,
          },
        ]
      : []),
    ...(canHide && !hiding ? [{ id: 'hide' as const, key: 's', label: '隠れる' }] : []),
    ...(guard === 'WrongClass'
      ? []
      : [
          {
            ...{ id: 'cover' as const, key: 'c', label: '仲間をかばう' },
            disabled: disabledBy(guard) ?? (hasAlly ? undefined : 'かばう仲間がいません'),
          },
        ]),
    ...(blessing === 'WrongClass'
      ? []
      : [{ id: 'dispel' as const, key: 't', label: '解呪', disabled: disabledBy(blessing) }]),
    { id: 'defend', key: 'd', label: hiding ? '防御（隠れたまま）' : '防御' },
    { id: 'flee', key: 'r', label: '全員で逃げる' },
  ]
}

/** 狙うグループの選択肢。届かないものは、理由を付ける（REQ-195） */
export const aimItems = (game: Game, member: Member, tables: Tables): MenuItem[] =>
  foeGroups(game, tables).map(({ label }, i) => ({
    ...{ id: String(i), key: String(i + 1), label },
    disabled: disabledBy(strikeProblem(game, member, i + 1, { tables })),
  }))

/** 解呪とバックスタブの、相手のグループの選択肢。どこにでも届く */
export const groupItems = (game: Game, tables: Tables): MenuItem[] =>
  foeGroups(game, tables).map(({ label }, i) => ({ id: String(i), key: String(i + 1), label }))

/** 覚えていて戦闘で使える呪文を、系統とレベルごとにまとめたもの */
interface SpellPage {
  /** 系統とレベル */
  readonly id: string
  readonly school: School
  readonly level: number
  readonly spells: ReturnType<typeof combatSpells>
}
export function spellBook(member: Member, tables: Tables): readonly SpellPage[] {
  const pages = new Map<string, SpellPage>()
  for (const row of combatSpells(member, tables)) {
    const { school, level } = rowOf(tables.spellLearning.spells, row.id)
    const id = `${school}/${level}`
    pages.set(id, { id, school, level, spells: [...(pages.get(id)?.spells ?? []), row] })
  }
  return [...pages.values()]
}
const SCHOOL_NAMES: Record<School, string> = { Mage: '魔術師', Priest: '僧侶' }
/** 僧侶の呪文のキー。カーソルのキー（h j k l）と「戻る」（q）を避ける */
const PRIEST_KEYS = ['a', 'b', 'c', 'd', 'e', 'f', 'g']

/** 呪文のレベルの選択肢 */
export const spellLevelItems = (member: Member, tables: Tables): MenuItem[] =>
  spellBook(member, tables).map(({ id, school, level }) => {
    const points = member.mp[school][level - 1] ?? 0
    return {
      id,
      key: (school === 'Mage' ? String(level) : PRIEST_KEYS[level - 1]) ?? '',
      label: `${SCHOOL_NAMES[school]}の呪文 レベル${level}（残り ${points}）`,
      disabled: points === 0 ? disabledBy('NoPoints') : undefined,
    }
  })

/** 選んだレベルの、呪文の選択肢 */
export const spellItems = (member: Member, page: string, tables: Tables): MenuItem[] =>
  (spellBook(member, tables).find(({ id }) => id === page)?.spells ?? []).map(({ id, summary }, i) => ({
    ...{ id, key: String(i + 1), label: `${rowOf(tables.spellLearning.spells, id).name}: ${summary}` },
    disabled: disabledBy(castProblem(member, id, { tables })),
  }))

/** 呪文をかける仲間の選択肢。id はキャラクターの番号 */
export const patientItems = (game: Game): MenuItem[] =>
  membersInOrder(game).map((ally, i) => ({
    ...{ id: String(ally.id), key: String(i + 1) },
    label: `${ally.name} HP ${ally.hp}/${ally.maxHp} ${conditionOf(ally)}`,
    disabled: isDead(ally) ? disabledBy('AllyDead') : undefined,
  }))

/** 今は敵に狙われない者の、その理由（REQ-202）。かばっても無駄になることを知らせる */
function safetyOf(game: Game, member: Member, tables: Tables): string {
  if (isDown(member)) return '（倒れている）'
  if (isHidden(game, member.id)) return '（隠れている）'
  const isTarget =
    frontRow(game, { tables }).includes(member) || game.combat?.exposedCharacters.includes(member.id)
  return isTarget ? '' : '（後列）'
}

/** かばう仲間の選択肢。id はキャラクターの番号 */
export const allyItems = (game: Game, member: Member, tables: Tables): MenuItem[] =>
  membersInOrder(game).flatMap((ally, i) =>
    coverProblem(game, member, ally.id, { tables }) === null
      ? [{ id: String(ally.id), key: String(i + 1), label: `${ally.name}${safetyOf(game, ally, tables)}` }]
      : [],
  )

const ACTION_NAMES = {
  Fight: '戦う',
  Backstab: 'バックスタブ',
  Dispel: '解呪',
  Hide: '隠れる',
  Defend: '防御',
} as const

/** 選んだ行動の一覧。最後の確認に出す */
export function orderLines(game: Game, orders: Orders, tables: Tables): string[] {
  const groups = foeGroups(game, tables)
  const nameOf = (character: number) => game.roster.find(({ id }) => id === character)?.name ?? ''
  const spellName = (spell: string) => rowOf(tables.spellLearning.spells, spell).name
  const textOf = (action: CombatAction): string => {
    if (action.type === 'Cover') return `${nameOf(action.ally)}をかばう`
    if (action.type === 'Cast' && action.ally !== undefined)
      return `${spellName(action.spell)} → ${nameOf(action.ally)}`
    const name = action.type === 'Cast' ? spellName(action.spell) : ACTION_NAMES[action.type]
    if (action.type === 'Defend' || action.type === 'Hide') return name
    if (!action.target) return name
    const { monsterParty, group } = action.target
    const index = groups.findIndex(
      ({ target }) => target.monsterParty === monsterParty && target.group === group,
    )
    return groups.length > 1 ? `${name} → ${index + 1}` : name
  }
  return orders.map(({ character, action }) => `${nameOf(character)}: ${textOf(action)}`)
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
