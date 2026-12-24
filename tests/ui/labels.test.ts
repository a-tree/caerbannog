import { expect, test } from 'vitest'
import type { Character } from '../../src/generated/save-data.ts'
import { conditionOf, shortClass } from '../../src/ui/labels.ts'
import { tables } from '../domain/games.ts'
import { character } from '../schema/sample.ts'

const member = (change: Partial<Character>): Character => ({ ...character(1, '勇者'), ...change })

// docs/design/ui.md の「パーティの状態」
test.each<[Character['alignment'], Character['class'], string]>([
  ['Good', 'Fighter', 'G-FIG'],
  ['Neutral', 'Mage', 'N-MAG'],
  ['Good', 'Priest', 'G-PRI'],
  ['Neutral', 'Thief', 'N-THI'],
  ['Evil', 'Bishop', 'E-BIS'],
  ['Good', 'Samurai', 'G-SAM'],
  ['Good', 'Lord', 'G-LOR'],
  ['Evil', 'Ninja', 'E-NIN'],
])('%s の %s は %s', (alignment, chosen, expected) => {
  expect(shortClass(member({ alignment, class: chosen }))).toBe(expected)
})
test('短縮名は、全てのクラスで違う', () => {
  const names = tables.classRequirements.classes.map((row) => shortClass(member({ class: row.id })))
  expect(new Set(names).size).toBe(8)
})
test('毒と沈黙は、状態に続けて示す', () => {
  expect(conditionOf(member({}))).toBe('OK')
  expect(conditionOf(member({ poisoned: true, silenced: true }))).toBe('OK 毒 沈黙')
})
