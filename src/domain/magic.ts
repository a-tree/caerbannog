import type { Character, SpellPoints } from '../generated/save-data.ts'
import type { DeepReadonly } from './game.ts'
import type { Tables } from './tables.ts'

const SPELL_LEVELS = [1, 2, 3, 4, 5, 6, 7]

export const noPoints = (): SpellPoints => ({
  Mage: SPELL_LEVELS.map(() => 0),
  Priest: SPELL_LEVELS.map(() => 0),
})

type Caster = DeepReadonly<Pick<Character, 'class' | 'level' | 'knownSpells' | 'abrielUnlocked'>>

/** 唱えられる呪文。使えるようになった ABRIEL も数える（REQ-141） */
export const knownBy = ({ knownSpells, abrielUnlocked }: Pick<Caster, 'knownSpells' | 'abrielUnlocked'>) =>
  new Set([...knownSpells, ...(abrielUnlocked ? ['abriel'] : [])])

/** MP の上限（docs/design/town-rules.md）。T-07 の式の値と、覚えている呪文の数の、大きい方 */
export function maxPoints(caster: Caster, { spellLearning }: Tables): SpellPoints {
  const { spells, growth, learning } = spellLearning
  const known = knownBy(caster)
  const pointsOf = (school: 'Mage' | 'Priest') => {
    const row = growth.find((g) => g.class === caster.class && g.school === school)
    return SPELL_LEVELS.map((level) => {
      const grown = row ? caster.level - row.levelOffset - (level - 1) * row.levelStep : 0
      const count = spells.filter((s) => s.school === school && s.level === level && known.has(s.id)).length
      return Math.min(learning.maxPoints, Math.max(0, grown, count))
    })
  }
  return { Mage: pointsOf('Mage'), Priest: pointsOf('Priest') }
}
