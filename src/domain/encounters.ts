import type { Commission, FormationGroup, LetterAssignment } from '../generated/save-data.ts'
import { itemAt } from './arrays.ts'
import { shuffle, type Dice } from './dice.ts'
import type { Context } from './result.ts'
import { strengthAt, type Graded } from './strength.ts'
import { rowOf, type Tables } from './tables.ts'

// 階ごとの編成と、それを表す文字（REQ-30）。方法は docs/design/dungeon-generation.md の「編成と文字」

type FloorTier = Tables['monsters']['floors'][number]
interface Sized {
  readonly isLarge: boolean
  readonly formation: readonly FormationGroup[]
}

const LETTERS = Array.from('abcdefghijklmnopqrstuvwxyz')
/** 違う編成を選び直す回数の上限。T-09 の行が少なければ、編成を減らす */
const MAX_TRIES = 1000

/** ボスと、宝箱に化けたモンスターの文字。編成にも標的にも使わない（INV-13） */
const reservedLetters = ({ scenarioParts, treasures }: Tables): string[] => [
  treasures.mimic.letter,
  ...scenarioParts.goals.flatMap(({ boss }) => boss?.letter ?? []),
]

/** その強さの出現階 */
const tierFor = (strength: number, { monsters }: Tables): FloorTier => itemAt(monsters.floors, strength - 1)

/** 標的の組の編成（REQ-304） */
export function createTarget(
  strength: number,
  { dice, rules, tables }: Pick<Context, 'dice' | 'rules' | 'tables'>,
): NonNullable<Commission['target']> {
  const formations = createFormations(tierFor(strength, tables), rules.monster.formations, tables, dice)
  const { isLarge, formation } = dice.pick({ kind: 'TargetFormation' }, formations)
  return { isLarge, formation: [...formation] }
}

/** 標的の組を表す文字（REQ-309）。編成と同じく、少数は小文字、多数は大文字 */
export function pickTargetLetter(
  isLarge: boolean,
  { dice, tables }: Pick<Context, 'dice' | 'tables'>,
): string {
  const reserved = reservedLetters(tables)
  const letters = LETTERS.map((letter) => (isLarge ? letter.toUpperCase() : letter))
  return dice.pick(
    { kind: 'TargetLetter' },
    letters.filter((letter) => !reserved.includes(letter)),
  )
}

/** taken は、標的の文字で、どの階の編成にも使わない。only があれば、強さによらず、全ての階をその出現階の編成にする */
export function createLetterMap(
  graded: Graded,
  { dice, rules, tables }: Pick<Context, 'dice' | 'rules' | 'tables'>,
  { taken = [], only }: { readonly taken?: readonly string[]; readonly only?: FloorTier | undefined } = {},
): LetterAssignment[] {
  const { minDeeper, maxDeeper, formations: strongCount } = rules.strongWanderer
  const reserved = new Set([...reservedLetters(tables), ...taken])
  const tierOf = (strength: number) => only ?? tierFor(strength, tables)
  const floors = Array.from({ length: graded.floorCount }, (_, i) => {
    const tier = tierOf(strengthAt(graded, i + 1))
    return createFormations(tier, rules.monster.formations, tables, dice)
  })
  return floors.flatMap((own, i) => {
    const depth = i + 1
    // 強い徘徊者は、深い出現階の編成。階でなく出現階で数えるのは、階数が少ないときに、強くなりすぎないようにするため
    const tiers = Array.from({ length: strongCount > 0 ? maxDeeper - minDeeper + 1 : 0 }, (_, j) =>
      tierOf(strengthAt(graded, depth, minDeeper + j)),
    )
    const deeper = [...new Set(tiers)].flatMap((tier) =>
      createFormations(tier, rules.monster.formations, tables, dice),
    )
    // 隣り合う出現階には同じ並びの編成ができることもあるので、重なりと、この階のほかの組と同じものを除く
    const ordinary = new Set(own.map((row) => idsOf(row.formation)))
    const distinct = new Map(deeper.map((row) => [idsOf(row.formation), row]))
    const candidates = [...distinct].flatMap(([ids, row]) => (ordinary.has(ids) ? [] : [row]))
    const strong = shuffle({ kind: 'StrongOrder' }, candidates, dice).slice(0, strongCount)
    const small = shuffle({ kind: 'LetterOrder' }, LETTERS, dice)
    const large = shuffle(
      { kind: 'LetterOrder' },
      LETTERS.map((letter) => letter.toUpperCase()),
      dice,
    )
    const usable = (letters: readonly string[]) => letters.filter((letter) => !reserved.has(letter)).values()
    const letters = { small: usable(small), large: usable(large) }
    const assign = ({ isLarge, formation }: Sized, strongWanderer: boolean): LetterAssignment => {
      const { value: letter } = letters[isLarge ? 'large' : 'small'].next()
      if (letter === undefined) throw new Error('rules.json の編成の種類が多すぎて、文字が足りない')
      return { depth, letter, formation: formation.map((group) => ({ ...group })), strongWanderer }
    }
    return [...own.map((row) => assign(row, false)), ...strong.map((row) => assign(row, true))]
  })
}

/** 1つの階の編成。モンスターの並びは、どれも違う。平均の数の少ない半分を「少数」、残りを「多数」にする */
function createFormations(tier: FloorTier, count: number, tables: Tables, dice: Dice): Sized[] {
  const found = new Map<string, FormationGroup[]>()
  for (let i = 0; i < MAX_TRIES && found.size < count; i++) {
    const ids = rollGroups(tier, tables, dice)
    found.set(
      ids.join(),
      ids.map((monsterId) => ({ monsterId, ...sizeOf(monsterId, tier, tables) })),
    )
  }
  const ranked = [...found.values()].toSorted((a, b) => total(a) - total(b))
  return ranked.map((formation, i) => {
    const isLarge = i >= Math.floor(ranked.length / 2)
    return { isLarge, formation: formation.map((group) => halfOf(group, isLarge)) }
  })
}

/** 先頭のグループと、続くグループのモンスター */
function rollGroups({ encounters, maxGroups }: FloorTier, { monsters }: Tables, dice: Dice): string[] {
  const lead = dice.pick({ kind: 'EncounterLead' }, pickEncounter(encounters, dice).monsters)
  const ids = [lead]
  let { companion } = rowOf(monsters.monsters, lead)
  while (companion && ids.length < maxGroups) {
    if (!dice.chance({ kind: 'Companion' }, companion.percent / 100)) break
    ids.push(companion.monster)
    companion = rowOf(monsters.monsters, companion.monster).companion
  }
  return ids
}

/** percent の合計は、丸めのため 100 にならないので、残りの合計を分母にして、上から順に判定する */
function pickEncounter(rows: FloorTier['encounters'], dice: Dice): FloorTier['encounters'][number] {
  let left = rows.reduce((sum, { percent }) => sum + percent, 0)
  for (const row of rows.slice(0, -1)) {
    if (dice.chance({ kind: 'EncounterTier' }, row.percent / left)) return row
    left -= row.percent
  }
  return itemAt(rows, rows.length - 1)
}

/** 1グループの数の範囲。最少が階の上限を超えることもある */
function sizeOf(id: string, { maxCount }: FloorTier, { monsters }: Tables): { min: number; max: number } {
  const { count, sides, bonus } = rowOf(monsters.monsters, id).count
  return { min: Math.min(maxCount, count + bonus), max: Math.min(maxCount, count * sides + bonus) }
}

/** 少数なら範囲の小さい方の半分、多数なら大きい方の半分 */
function halfOf({ monsterId, min, max }: FormationGroup, isLarge: boolean): FormationGroup {
  const middle = (min + max) / 2
  return isLarge ? { monsterId, min: Math.ceil(middle), max } : { monsterId, min, max: Math.floor(middle) }
}

const idsOf = (formation: readonly FormationGroup[]): string =>
  formation.map(({ monsterId }) => monsterId).join()
const total = (formation: readonly FormationGroup[]): number =>
  formation.reduce((sum, { min, max }) => sum + min + max, 0)
