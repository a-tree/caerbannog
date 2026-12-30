import { describe, expect, test } from 'vitest'
import type { Character } from '../../src/generated/save-data.ts'
import {
  boonItems,
  casterItems,
  castSchoolItems,
  chaptersOf,
  coatItems,
  confirmRevival,
  effectItems,
  firstPage,
  menuName,
  noBoonReason,
  pagesAround,
  readSchoolItems,
  spellItems,
  spellLevelItems,
  wearerItems,
} from '../../src/ui/spellMenu.ts'
import { createTrail } from '../../src/ui/trail.ts'
import { addMember, gameIn, tables } from '../domain/games.ts'

// キャンプで唱える呪文の選択肢（戦闘のものは fight.test.ts）

const PRIEST: Partial<Character> = {
  knownSpells: ['katino', 'badios', 'dios', 'milwa', 'lomilwa'],
  mp: { Mage: [1, 0, 0, 0, 0, 0, 0], Priest: [1, 0, 0, 0, 0, 0, 0] },
}

test('REQ-49, 101: キャンプで使える呪文だけを出し、MP がなければ理由を示す', () => {
  const [priest] = gameIn('Camp', (save) => {
    Object.assign(save.roster[0] ?? {}, PRIEST)
  }).roster
  if (!priest) throw new Error('見本に人がいない')
  const levels = spellLevelItems(priest, 'Camp', tables)
  expect(levels.map(({ id, disabled }) => [id, disabled === undefined])).toEqual([
    ['Priest/1', true],
    ['Priest/3', false],
  ])
  expect(spellItems(priest, 'Camp', 'Priest/1', tables).map(({ id }) => id)).toEqual(['dios', 'milwa'])
})
describe('「仲間を見る」の呪文', () => {
  const personWith = (change: Partial<Character>) => {
    const [person] = gameIn('Camp', (save) => {
      Object.assign(save.roster[0] ?? {}, change)
    }).roster
    if (!person) throw new Error('見本に人がいない')
    return person
  }
  const enabled = (items: readonly { id: string; disabled?: string | undefined }[]) =>
    items.filter(({ disabled }) => disabled === undefined).map(({ id }) => id)

  test('使えない系統は選べない。唱えるときは、キャンプで使える呪文だけで決める', () => {
    const priest = personWith(PRIEST)
    expect(enabled(readSchoolItems(priest, tables))).toEqual(['Mage', 'Priest'])
    // KATINO は、キャンプでは唱えられない
    expect(enabled(castSchoolItems(priest, tables))).toEqual(['Priest'])
    expect(enabled(readSchoolItems(personWith({ knownSpells: [] }), tables))).toEqual([])
  })
  test('読む一覧は、覚えた呪文を説明と MP を付けてレベルごとに並べ、ほかのレベルは省く', () => {
    const maxMp = { Mage: [2, 0, 0, 0, 0, 0, 0], Priest: [3, 0, 1, 0, 0, 0, 0] }
    const chapters = chaptersOf(personWith({ ...PRIEST, maxMp }), 'Priest', tables)
    expect(chapters.map(({ level, points, spells }) => [level, points, spells.map((s) => s.name)])).toEqual([
      [1, '1/3', ['DIOS', 'MILWA', 'BADIOS']],
      [3, '0/1', ['LOMILWA']],
    ])
    expect(chapters[0]?.spells[0]?.summary).toBe('味方1人の HP を 1〜8 回復する')
  })
  test('ABRIEL も、使えるようになったら読める（REQ-141）', () => {
    const honored = personWith({ knownSpells: [], abrielUnlocked: true })
    expect(chaptersOf(honored, 'Mage', tables).flatMap(({ spells }) => spells.map((s) => s.name))).toEqual([
      'ABRIEL',
    ])
  })
  test('唱える一覧は、MP の残っている最も低いレベルから開き、使える呪文のないレベルを飛ばしてめくる', () => {
    const mp = { Mage: [0, 0, 0, 0, 0, 0, 0], Priest: [0, 0, 1, 0, 0, 0, 0] }
    const priest = personWith({ ...PRIEST, mp })
    expect(firstPage(priest, 'Priest', tables)).toBe('Priest/3')
    expect(firstPage(personWith({ ...PRIEST, mp: { ...mp, Priest: mp.Mage } }), 'Priest', tables)).toBe(
      'Priest/1',
    )
    expect(firstPage(priest, 'Mage', tables)).toBeUndefined()
    const [first, last] = [pagesAround(priest, 'Priest/1', tables), pagesAround(priest, 'Priest/3', tables)]
    expect([first.previous, first.next?.id]).toEqual([undefined, 'Priest/3'])
    expect([last.previous?.id, last.next]).toEqual(['Priest/1', undefined])
  })
})

test('REQ-49: 唱えられない者には、理由を示す', () => {
  const reasons = [
    { ...PRIEST },
    { ...PRIEST, silenced: true },
    { ...PRIEST, status: 'Asleep' as const },
    {},
  ].map(
    (change) =>
      casterItems(
        gameIn('Camp', (save) => {
          addMember(save, change)
        }),
        'Camp',
        tables,
      )[1]?.disabled,
  )
  expect(reasons).toEqual([
    undefined,
    expect.stringContaining('沈黙'),
    expect.stringContaining('行動できない'),
    expect.stringContaining('覚えていません'),
  ])
})
test('REQ-64: 移動画面では、離れた敵にかける呪文だけを出す', () => {
  const game = gameIn('Exploration', (save) => {
    Object.assign(save.roster[0] ?? {}, PRIEST)
    addMember(save, { ...PRIEST, knownSpells: ['dios'] })
  })
  const [priest] = game.roster
  if (!priest) throw new Error('見本に人がいない')
  expect(spellLevelItems(priest, 'Exploration', tables).map(({ id }) => id)).toEqual(['Mage/1'])
  expect(spellItems(priest, 'Exploration', 'Mage/1', tables).map(({ id }) => id)).toEqual(['katino'])
  expect(casterItems(game, 'Exploration', tables).map(({ disabled }) => disabled)).toEqual([
    undefined,
    expect.stringContaining('覚えていません'),
  ])
})
test.each([
  ['di', 'Dead', 10, '成功率は 41%で、成功すると生命力が 1 下がります。失敗すると灰になります。'],
  ['kadorto', 'Ashes', 18, '成功率は 73%で、成功すると生命力が 1 下がります。失敗すると消失になります。'],
  ['di', 'Dead', 3, '生命力が低すぎて、必ず失敗します。灰か消失になります。'],
  ['kadorto', 'Ashes', 3, '生命力が低すぎて、必ず失敗します。消失になります。'],
] as const)('REQ-14: %s を唱える前に、%s で生命力 %i の者の見込みを示す', (spell, status, vitality, text) => {
  const [patient] = gameIn('Camp', (save) => {
    const [first] = save.roster
    if (first) Object.assign(first, { status, hp: 0, attributes: { ...first.attributes, vitality } })
  }).roster
  if (!patient) throw new Error('見本に人がいない')
  expect(confirmRevival(patient, spell, tables)).toContain(text)
})
test('REQ-59: DESTO は、移動画面の呪文に出る', () => {
  const [mage] = gameIn('Exploration', (save) => {
    Object.assign(save.roster[0] ?? {}, { ...PRIEST, knownSpells: ['desto', 'di'] })
  }).roster
  if (!mage) throw new Error('見本に人がいない')
  expect(spellLevelItems(mage, 'Exploration', tables).map(({ id }) => id)).toEqual(['Mage/2'])
  expect(spellLevelItems(mage, 'Camp', tables).map(({ id }) => id)).toEqual(['Priest/5'])
})
test('REQ-49: 有効な効果を、名前で選ぶ', () => {
  expect(effectItems(gameIn('Camp'), tables)).toEqual([{ id: 'milwa', key: 'a', label: 'MILWA' }])
})
test('REQ-64: 方向の入力から呪文の一覧に戻り、別のレベルへ進んでも、前のカーソルの位置を持ち込まない', () => {
  const trail = createTrail()
  const spells = (page: string) => menuName({ at: 'Spell', caster: 1, page })
  const levels = menuName({ at: 'Level', caster: 1 })
  // 奥の一覧から開き直して、レベルの一覧に戻る
  trail.enter(spells('Mage/3'), 1)
  trail.enter(levels, 2)
  trail.point(levels, 0)
  expect(trail.cursorOf(spells('Mage/1'))).toBeUndefined()
  trail.enter(spells('Mage/1'))
  expect(trail.cursorOf(levels)).toBe(0)
  expect(trail.cursorOf(menuName({ at: 'Level', caster: 2 }))).toBeUndefined()
})

test('REQ-231: 恩恵の選択肢は、呪われた装備を1つずつ並べる', () => {
  const worn = (id: number, curseKnown: boolean) => ({
    ...{ item: { id, definitionId: 'staff', quantity: 1, curseKnown }, equipped: true },
  })
  const [patient] = gameIn('Camp', (save) => {
    Object.assign(save.roster[0] ?? {}, { inventory: [worn(1, true), worn(2, false), worn(3, true)] })
  }).roster
  if (!patient) throw new Error('見本に人がいない')
  const items = boonItems(patient, tables, ({ type }) => (type === 'Youth' ? 'TooYoung' : null))
  expect(items.map(({ id, disabled }) => [id, disabled === undefined])).toEqual([
    ['Attribute', true],
    ['Youth', false],
    ['Unbind/1', true],
    ['Unbind/3', true],
  ])
  expect(items[2]?.label).toContain('(呪)')
  expect(noBoonReason(items)).toBeUndefined()
  // 理由が揃っていればそれを、違っていれば、恩恵がないことを示す
  expect(noBoonReason(boonItems(patient, tables, () => 'NoPoints'))).toContain('MP')
  const none = boonItems(patient, tables, ({ type }) => (type === 'Youth' ? 'TooYoung' : 'AttributesAtMax'))
  expect(noBoonReason(none)).toContain('恩恵がありません')
})

test('REQ-263: 呪いを解く巻物は、外せる装備のある、死亡していない仲間にだけ使える', () => {
  const item = { id: 1800, definitionId: 'long-sword-minus-1', quantity: 1, curseKnown: true }
  const inventory = [{ item, equipped: true }]
  const game = gameIn('Camp', (save) => {
    Object.assign(save.roster[0] ?? {}, { inventory })
    addMember(save, { inventory: [{ item, equipped: false }] })
  })
  expect(wearerItems(game, tables).map(({ disabled }) => disabled)).toEqual([
    undefined,
    '呪いで外せない装備がありません',
  ])
  const fallen = { ...game, roster: game.roster.map((c) => ({ ...c, status: 'Dead' as const, hp: 0 })) }
  expect(wearerItems(fallen, tables)[0]?.disabled).toContain('死亡')
})

test('REQ-269: 毒の瓶は、塗れる武器を装備した者だけを選べる', () => {
  const armed = (coated: boolean): Character['inventory'] => [
    {
      item: { id: 1700, definitionId: 'dagger', quantity: 1, curseKnown: false, ...(coated && { coated }) },
      equipped: true,
    },
  ]
  const reasonsFor = (first: Character['inventory'], second: Character['inventory']) => {
    const game = gameIn('Camp', (save) => {
      Object.assign(save.roster[0] ?? {}, { inventory: first })
      addMember(save, { inventory: second })
    })
    expect(coatItems(game, tables)[0]?.label).toContain('短刀')
    return coatItems(game, tables).map(({ disabled }) => disabled)
  }
  expect(reasonsFor(armed(false), [])).toEqual([undefined, '毒を塗れる武器を装備していません'])
  expect(reasonsFor(armed(true), armed(false))).toEqual([
    '武器には、もう毒が塗ってあります。重ねられません',
    undefined,
  ])
})
