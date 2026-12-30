import type { Game } from './game.ts'
import { maxPoints } from './magic.ts'
import type { Context, GameEvent } from './result.ts'
import { ATTRIBUTES, vitalityHp } from './roster.ts'
import { rowOf, type Tables } from './tables.ts'

type Member = Game['roster'][number]
interface Step {
  readonly character: Member
  readonly events: readonly GameEvent[]
}

/** 次のレベルに必要な、累計の経験値（T-04） */
export function xpForNextLevel(
  { class: chosen, level }: Pick<Member, 'class' | 'level'>,
  { rules, tables }: Pick<Context, 'rules' | 'tables'>,
): number {
  const { totals, beyond } = rowOf(tables.experience.classes, chosen)
  const listed = Math.min(level, totals.length)
  const total = (totals[listed - 1] ?? 0) + (level - listed) * beyond
  return Math.floor(total * rules.experience.multiplier)
}

/** そのレベルにちょうど届く、累計の経験値 */
export const xpToReach = (
  { class: chosen, level }: Pick<Member, 'class' | 'level'>,
  context: Pick<Context, 'rules' | 'tables'>,
): number => (level <= 1 ? 0 : xpForNextLevel({ class: chosen, level: level - 1 }, context))

/** レベルを1つ上げる。順序は docs/design/town-rules.md の「宿屋」。老衰すると Lost になる */
export function gainLevel(before: Member, context: Context): Step {
  const learned = learnSpells({ ...before, level: before.level + 1 }, context)
  const changed = changeAttributes(learned.character, context)
  const { character } = changed
  return {
    character: character.status === 'Lost' ? character : withMaxHp(character, rollMaxHp(character, context)),
    events: [
      { type: 'LeveledUp', character: before.id, level: before.level + 1 },
      ...learned.events,
      ...changed.events,
    ],
  }
}

/** MP のある呪文レベルの、覚えていない呪文を順に判定する（T-07） */
function learnSpells(caster: Member, { dice, tables }: Context): Step {
  const { spells, learning } = tables.spellLearning
  // ABRIEL の MP は数えない。数えると、レベルの低い者が LV7 の呪文を必ず覚える
  const points = maxPoints({ ...caster, abrielUnlocked: false }, tables)
  const known = new Set(caster.knownSpells)
  const learned: string[] = []
  for (const school of ['Mage', 'Priest'] as const) {
    const attribute = caster.attributes[school === 'Mage' ? learning.mageAttribute : learning.priestAttribute]
    for (const [index, count] of points[school].entries()) {
      if (count === 0) continue
      const listed = spells.filter((s) => s.school === school && s.level === index + 1 && s.learnable)
      for (const { id } of listed) {
        if (known.has(id)) continue
        // その呪文レベルの最初の1つは、必ず覚える
        const first = !listed.some((s) => known.has(s.id))
        const probability = Math.min(1, attribute / learning.die)
        if (first || dice.chance({ kind: 'SpellLearned', character: caster.id }, probability)) {
          known.add(id)
          learned.push(id)
        }
      }
    }
  }
  return {
    character: { ...caster, knownSpells: [...caster.knownSpells, ...learned] },
    events: learned.map((spell) => ({ type: 'SpellLearned', character: caster.id, spell })),
  }
}

/** その年齢での、能力値の変わり方（T-04） */
export function attributeChangeAt(age: number, { experience, races }: Tables) {
  const years = Math.floor(age / races.aging.weeksPerYear)
  const row = experience.attributeChange.ages.findLast(({ fromYears }) => fromYears <= years)
  if (!row) throw new Error(`能力値の変化の行がない: ${years} 歳`)
  return row
}

/** 能力値を1つずつ増減する（T-04）。減った数が年代の上限に達したら、もう減らない。生命力が老衰の値まで減ったら、そこで Lost になる */
function changeAttributes(character: Member, { dice, tables }: Context): Step {
  const { loseMaxOneIn, deathVitality } = tables.experience.attributeChange
  const { gain, loss, maxLosses } = attributeChangeAt(character.age, tables)
  const { creation } = tables.races
  const { id } = character
  const attributes = { ...character.attributes }
  const events: GameEvent[] = []
  let losses = 0

  const changeOf = (value: number): 1 | -1 | 0 => {
    if (!dice.chance({ kind: 'AttributeChanged', character: id }, (gain + loss) / 100)) return 0
    const atMax = value >= creation.attributeMax
    if (!dice.chance({ kind: 'AttributeLost', character: id }, loss / (gain + loss))) return atMax ? 0 : 1
    if (losses >= maxLosses) return 0
    if (atMax && !dice.chance({ kind: 'MaxAttributeLost', character: id }, 1 / loseMaxOneIn)) return 0
    return value > 0 ? -1 : 0
  }
  for (const attribute of ATTRIBUTES) {
    const change = changeOf(attributes[attribute])
    if (change === 0) continue
    attributes[attribute] += change
    if (change < 0) losses++
    events.push({ type: 'AttributeChanged', character: id, attribute, change })
    if (attribute === 'vitality' && change < 0 && attributes.vitality <= deathVitality) {
      events.push({ type: 'DiedOfOldAge', character: id })
      return { character: { ...character, attributes, status: 'Lost', hp: 0 }, events }
    }
  }
  return { character: { ...character, attributes }, events }
}

/** 上限を変え、今の HP も同じだけ増やす。減っていた分は、そのまま残る（REQ-15） */
const withMaxHp = (character: Member, maxHp: number): Member => ({
  ...character,
  maxHp,
  hp: character.hp + maxHp - character.maxHp,
})

/** レベルの数だけ HP のダイスを振り直す（T-03）。今の上限以下なら、上限を1だけ増やす */
function rollMaxHp(
  { id, class: chosen, level, attributes, maxHp }: Member,
  { dice, tables }: Context,
): number {
  const { hpDie, extraHpDice } = rowOf(tables.classAbilities.classes, chosen)
  const modifier = vitalityHp(attributes.vitality, tables)
  let total = 0
  for (let i = 0; i < level + extraHpDice; i++) {
    total += Math.max(1, dice.roll({ kind: 'LevelHp', character: id }, 1, hpDie) + modifier)
  }
  return Math.max(total, maxHp + 1)
}
