import { expect, test } from 'vitest'
import type { Character } from '../../src/generated/save-data.ts'
import { definitionOf } from '../../src/domain/equipment.ts'
import {
  combatEffectLines,
  conditionOf,
  effectLabel,
  generationLabel,
  partyItems,
  rangeLabel,
  shortClass,
  summaryOf,
  titledName,
} from '../../src/ui/labels.ts'
import { addMember, gameIn, tables } from '../domain/games.ts'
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

test('REQ-18: 年代は、始めるときの年齢と、足されるボーナス点を示す', () => {
  expect(tables.races.generations.map((row) => generationLabel(row, tables))).toEqual([
    '10代（14〜19 歳）',
    '20代（20〜24 歳、ボーナス点 +10）',
    '30代（30〜34 歳、ボーナス点 +20）',
    '40代（40〜44 歳、ボーナス点 +30）',
  ])
})

test('REQ-94: 有効な効果は名前だけを示し、もうすぐ切れるなら、そう示す', () => {
  expect(effectLabel({ spell: 'milwa' }, false, tables)).toBe('効果: MILWA')
  expect(effectLabel({ spell: 'milwa' }, true, tables)).toBe('もうすぐ MILWA の効果が切れます')
})

test('REQ-195: 武器の射程を、前列と後列に分けて示す', () => {
  const textOf = (id: string) => rangeLabel(definitionOf(id, tables), tables)
  expect(textOf('long-sword')).toBe('射程 前列2 後列×')
  expect(textOf('pike')).toBe('射程 前列3 後列2')
  expect(textOf('heavy-crossbow')).toBe('射程 前列4 後列4 要 太矢')
  expect(textOf('dagger')).toBe('射程 前列4 後列4 投げられる（投げると手元を離れる）')
  expect(textOf('shuriken')).toBe('射程 前列4 後列4 投げても戻る')
  expect(textOf('robes')).toBeUndefined()
})

test('仲間の一覧は、名前・短縮名・レベル・HP・状態を短く示し、選べない理由を保つ', () => {
  const game = gameIn('Camp', (save) => {
    const change = { name: '侍', alignment: 'Good', class: 'Samurai', level: 3 } as const
    addMember(save, { ...change, hp: 4, maxHp: 21, poisoned: true, silenced: true })
  })
  const [, item] = partyItems(game, tables, game.party.members, () => '理由')
  expect(item).toMatchObject({ key: 'b', label: '侍  G-SAM  Lv3  HP 4/21  OK 毒 沈黙', disabled: '理由' })
})

test('REQ-257: 称号を持つ者は、名前の後に「>」を付けて示す', () => {
  expect(titledName(member({}))).toBe('勇者')
  expect(titledName(member({ honored: true }))).toBe('勇者 >')
  expect(summaryOf(member({ honored: true }), tables)).toMatch(/^勇者 > {2}/)
  const game = gameIn('Camp', (save) => {
    addMember(save, { name: '侍', honored: true })
  })
  expect(partyItems(game, tables, game.party.members)[1]?.label).toMatch(/^侍 > {2}/)
})

test('戦闘で効いている効果は、種類ごとに1行で、並び順に示す。重なっていれば数を付ける', () => {
  const game = gameIn('Combat', (save) => {
    addMember(save, { name: '侍' })
  })
  expect(combatEffectLines(game)).toEqual([])
  const [first = 0, second = 0] = game.party.members
  const quick = (character: number) => ({ character, initiative: -4, agility: 1 })
  const combat = game.combat && {
    ...game.combat,
    quickened: [quick(second), quick(first), quick(second)],
    sharpened: [{ character: second, hit: 2, damage: 4 }],
    hasted: [first],
  }
  const nameOf = (id: number) => game.roster.find((c) => c.id === id)?.name ?? ''
  expect(combatEffectLines({ ...game, combat })).toEqual([
    `迅速: ${nameOf(first)}、${nameOf(second)}×2`,
    `武器強化: ${nameOf(second)}`,
    `PONTI: ${nameOf(first)}`,
  ])
  // 街や移動画面には、戦闘の効果がない
  expect(combatEffectLines({ ...game, combat: null })).toEqual([])
})
