import { expect, test } from 'vitest'
import type { Game } from '../../src/domain/game.ts'
import { execute, type Command, type Reason } from '../../src/domain/turn.ts'
import type { Character } from '../../src/generated/save-data.ts'
import { BACK } from '../../src/ui/menu.ts'
import { BARE_HANDS, commandOf, initialWeapon, weaponItems, wielderItems } from '../../src/ui/weaponMenu.ts'
import { HERO } from '../domain/fights.ts'
import { addMember, freeze, gameIn, noDice, noDungeon, rules, tables } from '../domain/games.ts'

// 武器を持ち替える者と武器の選択肢（docs/design/ui.md の `w`）

const item = (id: number, definitionId: string, equipped = false, curseKnown = false) => ({
  item: { id, definitionId, quantity: 1, curseKnown },
  equipped,
})
/** 並び順に 1, 2, … の者 */
const gameOf = (...members: Partial<Character>[]): Game =>
  gameIn('Exploration', (save) => {
    Object.assign(save.roster[0] ?? {}, HERO, members[0])
    members.slice(1).forEach((change, i) => {
      addMember(save, { ...HERO, ...change, id: i + 2 })
    })
    save.party.members = members.map((_, i) => i + 1)
  })
const checkIn =
  (game: Game) =>
  (command: Command): Reason | null => {
    const context = { dice: noDice, rules, tables, createDungeon: noDungeon }
    const result = execute(freeze(game), command, context)
    return result.type === 'Rejected' ? result.reason : null
  }
const menuOf = (change: Partial<Character>) => {
  const game = gameOf(change)
  const [member] = game.roster
  if (!member) throw new Error('見本に人がいない')
  const items = weaponItems(member, checkIn(game), tables)
  return { items, initial: initialWeapon(member, items) }
}
const weaponsOf = (change: Partial<Character>) => menuOf(change).items

test('REQ-266, 267: 替える者に今の武器を添え、替えられない者には理由を示す', () => {
  const game = gameOf(
    { inventory: [item(11, 'long-bow', true), item(12, 'long-sword')] },
    { inventory: [item(21, 'long-sword')] },
    { inventory: [item(31, 'long-sword', true)] },
    { inventory: [item(41, 'long-sword-minus-1', true, true), item(42, 'long-sword')] },
    { inventory: [item(51, 'chain-mail', true)] },
    { status: 'Asleep', inventory: [item(61, 'long-bow', true), item(62, 'long-sword')] },
  )
  const items = wielderItems(game, checkIn(game), tables)
  expect(items.map(({ id, key }) => [id, key])).toEqual([1, 2, 3, 4, 5, 6].map((n) => [String(n), String(n)]))
  const [bow, bare] = items.map(({ label }) => label)
  expect(bow).toContain('長弓')
  expect(bare).toContain('素手')
  expect(items.map(({ disabled }) => disabled)).toEqual([
    undefined,
    undefined,
    // 素手になれる
    undefined,
    expect.stringContaining('呪われていて'),
    expect.stringContaining('持っていません'),
    expect.stringContaining('行動できない'),
  ])
})
test('REQ-266, 267: 武器だけを射程と一緒に出し、選べない武器には理由を示す。最後に「素手になる」を置く', () => {
  const items = weaponsOf({
    class: 'Mage',
    inventory: [
      item(11, 'staff', true),
      item(12, 'robes', true),
      item(13, 'long-sword'),
      item(14, 'dagger'),
      item(15, 'dios-potion'),
    ],
  })
  expect(items.map(({ id, disabled }) => [id, disabled])).toEqual([
    ['11', 'すでに装備しています'],
    ['13', 'そのクラスは装備できません'],
    ['14', undefined],
    [BARE_HANDS, undefined],
  ])
  expect(items[0]?.label).toMatch(/^E /)
  expect(items[2]?.label).toContain('射程')
  expect(new Set(items.map(({ key }) => key)).size).toBe(items.length)
})
test('REQ-267: 素手なら「素手になる」は選べない', () => {
  const items = weaponsOf({ inventory: [item(11, 'long-sword')] })
  expect(items.at(-1)).toMatchObject({ id: BARE_HANDS, disabled: '装備していません' })
})
test('カーソルは選べる先頭の武器に置く。素手と、呪いが判明している武器には合わせず、ほかになければ「戻る」にする', () => {
  const bow = item(11, 'long-bow', true)
  const cursed = item(12, 'long-sword-minus-1', false, true)
  const initialOf = (...inventory: Character['inventory']) => menuOf({ inventory }).initial
  expect(initialOf(bow, item(13, 'staff-of-mogref'), item(14, 'long-sword'))).toBe('14')
  expect(initialOf(bow, cursed, item(14, 'long-sword'))).toBe('14')
  expect(initialOf(bow, cursed)).toBe(BACK)
  expect(initialOf(bow)).toBe(BACK)
  // 判明していない呪いは、カーソルの位置でも明かさない（REQ-120）
  expect(initialOf(bow, item(12, 'long-sword-minus-1'), item(14, 'long-sword'))).toBe('12')
})
test('REQ-120: 呪いは、判明しているときだけ「(呪)」で示す', () => {
  const labelOf = (known: boolean) =>
    weaponsOf({ inventory: [item(11, 'long-sword-minus-1', false, known)] })[0]?.label
  expect(labelOf(true)).toContain('(呪)')
  expect(labelOf(false)).not.toContain('呪')
})
test('弓の弾を持っていなければ、それを示す', () => {
  const labelOf = (...inventory: Character['inventory']) => weaponsOf({ inventory })[0]?.label
  expect(labelOf(item(11, 'long-bow'))).toContain('弾を持っていない')
  expect(labelOf(item(11, 'long-bow'), item(12, 'bolt'))).toContain('弾を持っていない')
  expect(labelOf(item(11, 'long-bow'), item(12, 'arrow'))).not.toContain('弾を持っていない')
  expect(labelOf(item(11, 'long-sword'))).not.toContain('弾を持っていない')
})
test('素手で、クラスの合わない武器だけを持つ者も、替えられない', () => {
  const game = gameOf({ class: 'Mage', inventory: [item(11, 'long-sword')] })
  expect(wielderItems(game, checkIn(game), tables)[0]?.disabled).toBe('装備できる武器を持っていません')
})
test('選択肢から、操作を作る', () => {
  expect(commandOf(1, '14')).toEqual({ type: 'WieldWeapon', character: 1, item: 14 })
  expect(commandOf(1, BARE_HANDS)).toEqual({ type: 'WieldWeapon', character: 1, item: null })
})
