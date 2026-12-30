import { areFoesImmune } from '../domain/barriers.ts'
import { backstabProblem, strikeProblem, type CombatAction, type CombatCommand } from '../domain/combat.ts'
import { frontRow, groupsOf, type Target } from '../domain/engagement.ts'
import { definitionOf, itemName } from '../domain/equipment.ts'
import type { Game } from '../domain/game.ts'
import { spellIn } from '../domain/itemUse.ts'
import { attackOf } from '../domain/melee.ts'
import { isDown, membersInOrder } from '../domain/party.ts'
import type { Foe, Reason } from '../domain/result.ts'
import { coverProblem, dispelProblem, guardProblem, isHidden } from '../domain/skills.ts'
import { allyProblem, levelProblem, spellsFor, voiceProblem } from '../domain/spells.ts'
import { summonedGroup, summonProblem } from '../domain/summoning.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import { hasPatient, type WishName } from '../domain/wishes.ts'
import type { Command } from '../domain/turn.ts'
import { usableItems } from './itemMenu.ts'
import { listKey } from './labels.ts'
import type { MenuItem } from './menu.ts'
import { disabledBy } from './messages.ts'
import { patientItems, spellItems } from './spellMenu.ts'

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
  groupsOf(game).map(({ monsterParty, group, found, entry }) => ({
    target: { monsterParty, group },
    label: `${groupLabel(found, game, tables)}${entry.fizzle ? ' 呪文を妨げる場' : ''}`,
  }))
/** 魔法の壁と、パーティにかかった呪文を妨げる場。かかっている側ごとに分ける。強さは示さない */
export function barrierLabels(game: Game): Record<'foes' | 'party', string[]> {
  const { combat } = game
  if (!combat) return { foes: [], party: [] }
  const { partyScreen, partyFizzle, foeScreen } = combat.barriers
  return {
    foes: [...(areFoesImmune(game) ? ['呪文無効化'] : []), ...(foeScreen > 0 ? ['魔法の壁'] : [])],
    party: [...(partyScreen > 0 ? ['魔法の壁'] : []), ...(partyFizzle > 0 ? ['呪文を妨げる場'] : [])],
  }
}
/** 召喚したモンスターの組。いなければ undefined */
export function summonedLabel(game: Game, tables: Tables): string | undefined {
  const group = summonedGroup(game)
  return group && groupLabel(group, game, tables)
}
function groupLabel(group: ReturnType<typeof groupsOf>[number]['found'], game: Game, tables: Tables): string {
  const able = group.members.filter(({ status }) => status === 'Ok').length
  const count = (label: string, has: (member: (typeof group.members)[number]) => boolean) => {
    const found = group.members.filter(has).length
    return found > 0 ? ` ${label} ${found}` : ''
  }
  const hindered = [
    count('毒', ({ poison }) => poison !== undefined),
    count('魅了', ({ status }) => status === 'Charmed'),
    count('気が散っている', ({ distracted }) => distracted !== undefined),
    count('魔力低下', ({ sapped }) => sapped !== undefined),
  ].join('')
  return `${group.members.length} ${foeName(group, game, tables)} (${able})${hindered}`
}
/** 戦闘で唱える呪文の選択肢。前に呼び出した組が残っていれば召喚を（REQ-216）、レベル1なら願いを（REQ-233）選べなくする */
export const combatSpellItems = (game: Game, caster: Member, page: string, tables: Tables): MenuItem[] =>
  spellItems(caster, 'Combat', page, tables).map((item) => {
    const row = rowOf(tables.spells.spells, item.id)
    if (item.disabled !== undefined) return item
    const problem = row.effect.type === 'Summon' ? summonProblem(game) : levelProblem(caster, item.id, tables)
    return { ...item, disabled: disabledBy(problem) }
  })

/** 戦闘で使う品の選択肢。前に呼び出した組が残っていれば、召喚の品を選べなくする（REQ-216） */
export const combatItems = (game: Game, user: Member, tables: Tables): MenuItem[] =>
  usableItems(user, 'Combat', tables).map((item) => {
    const isSummon = spellIn(user, Number(item.id), tables)?.effect.type === 'Summon'
    return isSummon && item.disabled === undefined
      ? { ...item, disabled: disabledBy(summonProblem(game)) }
      : item
  })

/** 品か呪文をかける仲間の選択肢。もう打撃を強めた者に、重ねて使えないことも示す（REQ-262） */
export const recipientItems = (
  game: Game,
  effect: Tables['spells']['spells'][number]['effect'],
): MenuItem[] =>
  patientItems(game).map((item) => ({
    ...item,
    disabled: item.disabled ?? disabledBy(allyProblem(game, Number(item.id), effect)),
  }))

const hintOf = (game: Game, wish: WishName): string =>
  (wish === 'HealAll' || wish === 'CureAll' || wish === 'RaiseAll') && !hasPatient(game, wish)
    ? '（今は、効く相手がいない）'
    : ''
const WISHES: Record<WishName, string> = {
  HealAll: '死者を除く全員の HP を全快させる',
  CureAll: '死者を除く全員の、毒や麻痺などを治す',
  SilenceFoes: '全ての敵を、戦闘が終わるまで黙らせる',
  StripImmunity: '全ての敵の、呪文を無効にする力をなくす',
  Shield: '全員の AC を戦闘の間だけ良くする',
  SlayGroup: '敵の1グループを滅ぼす',
  RaiseAll: '死者と灰になった者を生き返らせる',
  FellFoes: '全ての敵を行動できなくする',
  SummonDemon: '最も強い悪魔を呼び出す',
  PerfectArmor: '全員の AC を最良にする',
}
/** 唱える者が選ぶ願い（REQ-234）。選ばない呪文なら undefined。癒やす相手がいなくても、順番までに変わることがあるので、選べるままにして知らせる。敵に効かないことは、正体が分かってしまうので知らせない */
export function wishItems(game: Game, spell: string, tables: Tables): MenuItem<WishName>[] | undefined {
  const { effect } = rowOf(tables.spells.spells, spell)
  if (effect.type !== 'Wish' || !effect.chosen) return undefined
  return effect.wishes.map((id, i) => ({ id, key: listKey(i), label: `${WISHES[id]}${hintOf(game, id)}` }))
}

export type Orders = Extract<CombatCommand, { type: 'ResolveRound' }>['actions']
type Member = Game['roster'][number]

/** 行動を選ぶ者。並び順 */
export const commanders = (game: Game): readonly Member[] =>
  membersInOrder(game).filter(({ status }) => status === 'Ok')

export type ActionId = 'fight' | 'cast' | 'use' | 'backstab' | 'hide' | 'cover' | 'dispel' | 'defend' | 'flee'
/** 1人の行動の選択肢。戦えない者がすぐ選べるように、防御を2番目に置く。クラスでできないことは出さない。逃げるのは、パーティ全体（REQ-87） */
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
    { id: 'defend', key: 'd', label: hiding ? '防御（隠れたまま）' : '防御' },
    ...(spellsFor(member, 'Combat', tables).length > 0
      ? [
          {
            ...{ id: 'cast' as const, key: 'm', label: '呪文' },
            disabled: disabledBy(voiceProblem(game, member)),
          },
        ]
      : []),
    ...(usableItems(member, 'Combat', tables).length > 0
      ? [{ id: 'use' as const, key: 'u', label: 'アイテムを使う' }]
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

/** 選んだ行動。キャラクターの番号から引く。一覧の状態の欄に出す */
export function orderTexts(game: Game, orders: Orders, tables: Tables): ReadonlyMap<number, string> {
  const groups = foeGroups(game, tables)
  const nameOf = (character: number) => game.roster.find(({ id }) => id === character)?.name ?? ''
  const spellName = (spell: string) => rowOf(tables.spellLearning.spells, spell).name
  const heldName = (character: number, id: number) => {
    const inventory = game.roster.find((c) => c.id === character)?.inventory ?? []
    const entry = inventory.find(({ item }) => item.id === id)
    return entry ? itemName(entry.item, tables) : ''
  }
  const textOf = (character: number, action: CombatAction): string => {
    if (action.type === 'Cover') return `${nameOf(action.ally)}をかばう`
    const name =
      action.type === 'Cast'
        ? spellName(action.spell)
        : action.type === 'Use'
          ? heldName(character, action.item)
          : ACTION_NAMES[action.type]
    if ('ally' in action) return `${name} → ${nameOf(action.ally)}`
    if (action.type === 'Defend' || action.type === 'Hide') return name
    const wish = action.type === 'Cast' && action.wish ? `（${WISHES[action.wish]}）` : ''
    if (!action.target) return `${name}${wish}`
    const { monsterParty, group } = action.target
    const index = groups.findIndex(
      ({ target }) => target.monsterParty === monsterParty && target.group === group,
    )
    return groups.length > 1 ? `${name}${wish} → ${index + 1}` : `${name}${wish}`
  }
  return new Map(orders.map(({ character, action }) => [character, textOf(character, action)]))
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
