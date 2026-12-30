import type { Alignment, Attributes, Character, CharacterClass, Race } from '../generated/save-data.ts'
import type { Races } from '../generated/t01-races.ts'
import { rollDice, type Dice } from './dice.ts'
import type { DeepReadonly, Game, Phase } from './game.ts'
import { maxPoints, noPoints } from './magic.ts'
import { isValidName, normalizeName } from './name.ts'
import { accept, reject, type Accepted, type Context, type Rejected } from './result.ts'
import { rowOf, type Tables } from './tables.ts'

/** 作成で選ぶ年代 */
export type Generation = Races['generations'][number]['id']

/** 訓練所と酒場の操作。規則は docs/design/town-rules.md の「作成と転職」 */
export type RosterCommand =
  | {
      readonly type: 'StartCreation'
      readonly name: string
      readonly race: Race
      readonly alignment: Alignment
      readonly generation: Generation
    }
  | { readonly type: 'ChangeClass'; readonly character: number; readonly class: CharacterClass }
  | { readonly type: 'DeleteCharacter'; readonly character: number; readonly confirmed: boolean }
  | { readonly type: 'RenameCharacter'; readonly character: number; readonly name: string }
  | { readonly type: 'AddToParty'; readonly character: number }
  | { readonly type: 'RemoveFromParty'; readonly character: number }

/** ボーナス点が決まった後の操作 */
export type CreationCommand =
  | {
      readonly type: 'CreateCharacter'
      readonly allocation: DeepReadonly<Attributes>
      readonly class: CharacterClass
    }
  | { readonly type: 'CancelCreation' }

type Creation = Extract<Phase, { kind: 'BonusAllocation' }>
type Result = Accepted | Rejected
type Member = Game['roster'][number]

export const ATTRIBUTES = ['strength', 'iq', 'piety', 'vitality', 'agility', 'luck'] as const

/** 街での操作。呼ぶ側が、街の入力待ちであることを確かめておく */
export function executeRoster(game: Game, command: RosterCommand, context: Context): Result {
  if (command.type === 'StartCreation') return startCreation(game, command, context)
  const { members } = game.party
  if (command.type === 'RemoveFromParty') {
    if (!members.includes(command.character)) return reject('NotInParty')
    return accept(withMembers(game, (ids) => ids.filter((id) => id !== command.character)))
  }
  const target = game.roster.find((c) => c.id === command.character)
  if (!target) return reject('NoCharacter')
  switch (command.type) {
    case 'ChangeClass':
      return changeClass(game, target, command.class, context)
    case 'DeleteCharacter':
      if (members.includes(target.id)) return reject('InParty')
      if (!command.confirmed) return reject('NeedsConfirmation')
      return accept({ ...game, roster: game.roster.filter((c) => c !== target) })
    case 'RenameCharacter':
      return rename(game, target, command.name)
    case 'AddToParty':
      if (members.includes(target.id)) return reject('AlreadyInParty')
      if (members.length >= context.rules.limits.party) return reject('PartyFull')
      if (conflicts(game, target)) return reject('AlignmentConflict')
      return accept(withMembers(game, (ids) => [...ids, target.id]))
  }
}

/** 名前だけを変える（REQ-188）。規則は作成と同じ */
function rename(game: Game, target: Member, input: string): Result {
  const name = normalizeName(input)
  const problem = nameProblem(
    name,
    game.roster.filter((c) => c !== target),
  )
  if (problem) return reject(problem)
  return accept({ ...game, roster: game.roster.map((c) => (c === target ? { ...c, name } : c)) })
}

/** 揃えた名前を使えない理由（REQ-21）。others は、同じ名前にできない者 */
function nameProblem(name: string, others: readonly Member[]): 'InvalidName' | 'NameTaken' | null {
  if (!isValidName(name)) return 'InvalidName'
  return others.some((c) => c.name === name) ? 'NameTaken' : null
}

const withMembers = (game: Game, change: (ids: readonly number[]) => readonly number[]): Game => ({
  ...game,
  party: { ...game.party, members: change(game.party.members) },
})

/** Good と Evil は同じパーティに入れない（REQ-10） */
function conflicts({ roster, party }: Game, { alignment }: Member): boolean {
  if (alignment === 'Neutral') return false
  const opposite = alignment === 'Good' ? 'Evil' : 'Good'
  return roster.some((c) => party.members.includes(c.id) && c.alignment === opposite)
}

function startCreation(
  game: Game,
  command: Extract<RosterCommand, { type: 'StartCreation' }>,
  { dice, rules, tables }: Context,
): Result {
  if (game.roster.length >= rules.limits.roster) return reject('RosterFull')
  const name = normalizeName(command.name)
  const problem = nameProblem(name, game.roster)
  if (problem) return reject(problem)
  const { race, alignment, generation } = command
  const bonus = rollBonus(race, generation, dice, tables)
  return accept({ ...game, phase: { kind: 'BonusAllocation', name, race, alignment, generation, bonus } })
}

/** 年代の分は、抽選が終わった後に足す。使い切れるように、配分できる分で止める */
function rollBonus(race: Race, generation: Generation, dice: Dice, { races }: Tables): number {
  const { creation, generations } = races
  let bonus = rollDice(dice, { kind: 'BonusPoints' }, creation.bonus)
  while (
    bonus < creation.extraBonusBelow &&
    dice.chance({ kind: 'ExtraBonusPoints' }, 1 / creation.extraBonusOneIn)
  ) {
    bonus += creation.extraBonus
  }
  const { attributes } = rowOf(races.races, race)
  const room = ATTRIBUTES.reduce((total, key) => total + creation.attributeMax - attributes[key], 0)
  return Math.min(room, bonus + rowOf(generations, generation).bonus)
}

/** 能力値と属性が、クラスの条件を満たすか（REQ-20） */
export function meetsRequirements(
  { attributes, alignment }: DeepReadonly<Pick<Character, 'attributes' | 'alignment'>>,
  chosen: CharacterClass,
  { classRequirements }: Tables,
): boolean {
  const { minimum, alignments } = rowOf(classRequirements.classes, chosen)
  return alignments.includes(alignment) && ATTRIBUTES.every((key) => attributes[key] >= minimum[key])
}

/** ボーナス点を配分した後の能力値。配分がおかしければ null。点が余っていてもよい */
export function allocate(
  { race, bonus }: Creation,
  allocation: DeepReadonly<Attributes>,
  { races }: Tables,
): { readonly attributes: Attributes; readonly left: number } | null {
  const attributes = { ...rowOf(races.races, race).attributes }
  let left = bonus
  for (const key of ATTRIBUTES) {
    const points = allocation[key]
    attributes[key] += points
    left -= points
    if (!Number.isInteger(points) || points < 0 || attributes[key] > races.creation.attributeMax) return null
  }
  return left < 0 ? null : { attributes, left }
}

/** 作成の途中（BonusAllocation）の操作 */
export function executeCreation(
  game: Game,
  creation: Creation,
  command: CreationCommand,
  { dice, tables }: Context,
): Result {
  const idle: Game = { ...game, phase: { kind: 'Input' } }
  if (command.type === 'CancelCreation') return accept(idle)

  const allocated = allocate(creation, command.allocation, tables)
  if (allocated?.left !== 0) return reject('InvalidAllocation')
  const { name, race, alignment, generation } = creation
  const { attributes } = allocated
  if (!meetsRequirements({ attributes, alignment }, command.class, tables)) return reject('ClassUnavailable')

  const learned = {
    class: command.class,
    level: 1,
    knownSpells: [...rowOf(tables.spellLearning.starting, command.class).spells],
    abrielUnlocked: false,
    honored: false,
  }
  const hp = rollStartingHp(command.class, attributes.vitality, dice, tables)
  const points = maxPoints(learned, tables)
  const made: Character = {
    id: game.nextId,
    name,
    race,
    alignment,
    attributes,
    ...learned,
    age: rollDice(dice, { kind: 'StartingAge' }, rowOf(tables.races.generations, generation).startWeeks),
    xp: 0,
    hp,
    maxHp: hp,
    mp: points,
    maxMp: points,
    gold: rollDice(dice, { kind: 'StartingGold' }, tables.classAbilities.initialGold.amount),
    inventory: [],
    status: 'Ok',
    poisoned: false,
    silenced: false,
  }
  return accept({ ...idle, nextId: game.nextId + 1, roster: [...game.roster, made] })
}

/** 生命力による HP の修正（T-03） */
export const vitalityHp = (vitality: number, { classAbilities }: Tables): number =>
  classAbilities.vitalityHp.modifiers.find(({ from, to }) => from <= vitality && vitality <= to)?.hp ?? 0

function rollStartingHp(chosen: CharacterClass, vitality: number, dice: Dice, tables: Tables): number {
  const { reduceTries, reduceChance, reducePercent, minimum } = tables.classAbilities.initialHp
  let hp = rowOf(tables.classAbilities.classes, chosen).initialHp + vitalityHp(vitality, tables)
  for (let i = 0; i < reduceTries; i++) {
    if (dice.chance({ kind: 'StartingHpReduced' }, reduceChance / 100)) {
      hp = Math.floor((hp * reducePercent) / 100)
    }
  }
  return Math.max(minimum, hp)
}

/** 転職で進む年齢。years は、必ず進む週に足す年数（T-01） */
const ageAfterClassChange = (age: number, years: number, { aging }: Tables['races']): number =>
  age + aging.classChangeWeeks + years * aging.weeksPerYear

/** 転職した後の年齢（週）の、最小と最大 */
export function ageRangeAfterClassChange(age: number, { races }: Tables): readonly [number, number] {
  const { count, sides, bonus } = races.aging.classChangeYears
  return [
    ageAfterClassChange(age, count + bonus, races),
    ageAfterClassChange(age, count * sides + bonus, races),
  ]
}

function changeClass(game: Game, target: Member, chosen: CharacterClass, { dice, tables }: Context): Result {
  if (target.status !== 'Ok') return reject('NotOk')
  if (target.class === chosen) return reject('SameClass')
  if (!meetsRequirements(target, chosen, tables)) return reject('ClassUnavailable')

  const { aging, races } = tables.races
  const years = rollDice(dice, { kind: 'ClassChangeYears', character: target.id }, aging.classChangeYears)
  const { classChangeSpells } = rowOf(tables.spellLearning.starting, chosen)
  const changed = {
    ...target,
    class: chosen,
    level: 1,
    xp: 0,
    attributes: rowOf(races, target.race).attributes,
    age: ageAfterClassChange(target.age, years, tables.races),
    knownSpells: [...new Set([...target.knownSpells, ...classChangeSpells])],
    // 装備中に呪いが判明している品は、外せない（REQ-119）
    inventory: target.inventory.map((entry) => ({
      ...entry,
      equipped: entry.equipped && entry.item.curseKnown,
    })),
  }
  const next: Member = { ...changed, mp: noPoints(), maxMp: maxPoints(changed, tables) }
  return accept({ ...game, roster: game.roster.map((c) => (c === target ? next : c)) })
}
