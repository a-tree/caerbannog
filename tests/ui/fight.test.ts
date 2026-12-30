import { expect, test } from 'vitest'
import type { Game } from '../../src/domain/game.ts'
import type { MonsterParty } from '../../src/generated/save-data.ts'
import {
  actionItems,
  aimItems,
  allyItems,
  summonedLabel,
  combatItems,
  combatSpellItems,
  commanders,
  foeGroups,
  friendlyItems,
  orderTexts,
  recipientItems,
  wishItems,
} from '../../src/ui/fight.ts'
import { CURSOR_KEYS } from '../../src/ui/menu.ts'
import { newsOf } from '../../src/ui/news.ts'
import { usableItems } from '../../src/ui/itemMenu.ts'
import { patientItems, spellItems, spellLevelItems } from '../../src/ui/spellMenu.ts'
import { character } from '../schema/sample.ts'
import { gameIn, tables } from '../domain/games.ts'

type Group = MonsterParty['groups'][number]
const orcs = (identified: boolean, ...statuses: Group['members'][number]['status'][]): Group => ({
  ...{ monsterId: 'orc', identified },
  members: statuses.map((status) => ({ hp: 3, status, silenced: false })),
})
const fighting = (groups: Group[], members = 1, spells: string[] = []): Game =>
  gameIn('Combat', (save) => {
    const foe = save.dungeon?.floors[0]?.monsters[0]
    if (!foe) throw new Error('見本に敵がいない')
    foe.groups = groups
    for (let id = 2; id <= members; id++) {
      save.roster.push(character(id, `${id}人目`))
      save.party.members.push(id)
    }
    save.party.activeEffects = spells.map((spell) => ({
      ...{ spell, duration: 'WholeExpedition' as const, remainingTurns: null },
    }))
  })
const orc = tables.monsters.monsters.find(({ id }) => id === 'orc')

test('REQ-132: 敵の数と行動できる数を、正体が分かるまでは不確定名で示す', () => {
  const groups = [orcs(false, 'Ok', 'Asleep'), orcs(true, 'Ok')]
  expect(foeGroups(fighting(groups), tables).map(({ label }) => label)).toEqual([
    `2 ${orc?.unidentifiedName} (1)`,
    `1 ${orc?.name} (1)`,
  ])
  const revealed = foeGroups(fighting(groups, 1, ['latumapic']), tables)
  expect(revealed[0]?.label).toBe(`2 ${orc?.name} (1)`)
})
test('REQ-83: 行動可能な者が並び順に選ぶ。4人目からは、戦えない理由を示す', () => {
  const game = fighting([orcs(true, 'Ok')], 5)
  const sleepy = {
    ...game,
    roster: game.roster.map((c) => (c.id === 2 ? { ...c, status: 'Asleep' as const } : c)),
  }
  expect(commanders(sleepy).map(({ id }) => id)).toEqual([1, 3, 4, 5])
  const canFight = commanders(game).map((c) => actionItems(game, c, tables)[0]?.disabled === undefined)
  expect(canFight).toEqual([true, true, true, false, false])
})
test('REQ-195: 届かないグループと、弾がなくて使えない弓は、理由を示す', () => {
  const game = fighting([1, 2, 3].map(() => orcs(true, 'Ok')))
  const [wielder] = commanders(game)
  if (!wielder) throw new Error('行動できる者がいない')
  expect(aimItems(game, wielder, tables).map(({ key, disabled }) => [key, disabled !== undefined])).toEqual([
    ['1', false],
    ['2', false],
    ['3', true],
  ])
  const item = { id: 2000, definitionId: 'long-bow', quantity: 1, curseKnown: false }
  const archer = { ...wielder, inventory: [{ item, equipped: true }] }
  expect(actionItems(game, archer, tables)[0]?.disabled).toBe('矢を持っていません')
})
test('確認の一覧に、狙うグループの番号を示す', () => {
  const orders = [
    { character: 1, action: { type: 'Fight' as const, target: { monsterParty: 101, group: 1 } } },
    { character: 2, action: { type: 'Defend' as const } },
  ]
  const game = fighting([orcs(true, 'Ok'), orcs(true, 'Ok')], 2)
  expect([...orderTexts(game, orders, tables)]).toEqual([
    [1, '戦う → 2'],
    [2, '防御'],
  ])
})
test('REQ-133〜135, 148, 151: クラスでできる行動だけを出す。隠れている間は、戦う代わりにバックスタブになる', () => {
  const game = fighting([orcs(true, 'Ok')], 4)
  const idsOf = (id: number, change: Partial<Game['roster'][number]>, hidden: number[] = []) => {
    const knownSpells = change.class === 'Mage' ? ['halito'] : []
    const roster = game.roster.map((c) => (c.id === id ? { ...c, knownSpells, ...change } : c))
    const combat = game.combat && { ...game.combat, hiddenCharacters: hidden }
    const member = roster.find((c) => c.id === id)
    if (!member) throw new Error(`${id} がいない`)
    return actionItems({ ...game, roster, combat }, member, tables).map((item) =>
      item.disabled === undefined ? item.id : `${item.id}×`,
    )
  }
  expect(idsOf(1, { class: 'Mage' })).toEqual(['fight', 'defend', 'cast', 'flee'])
  // 覚えた呪文は、転職しても使える。戦闘で使えない呪文だけなら、出さない
  expect(idsOf(1, { class: 'Mage', knownSpells: ['dumapic'] })).toEqual(['fight', 'defend', 'flee'])
  expect(idsOf(1, { class: 'Mage', silenced: true })).toEqual(['fight', 'defend', 'cast×', 'flee'])
  expect(idsOf(1, { class: 'Thief' })).toEqual(['fight', 'defend', 'hide', 'flee'])
  expect(idsOf(4, { class: 'Ninja' }, [4])).toEqual(['backstab', 'defend', 'flee'])
  expect(idsOf(1, { class: 'Fighter' })).toEqual(['fight', 'defend', 'cover', 'flee'])
  expect(idsOf(4, { class: 'Fighter' })).toEqual(['fight×', 'defend', 'cover×', 'flee'])
  expect(idsOf(4, { class: 'Priest' })).toEqual(['fight×', 'defend', 'dispel', 'flee'])
  expect(idsOf(1, { class: 'Bishop', level: 3 })).toEqual(['fight', 'defend', 'dispel×', 'flee'])
  // 防御は「戦う」の次、クラスの特殊な行動は「全員で逃げる」の前
  const priest = idsOf(4, { class: 'Priest', knownSpells: ['badios'] })
  expect(priest).toEqual(['fight×', 'defend', 'cast', 'dispel', 'flee'])
})
test('REQ-151: かばえるのは、死亡していない、自分以外の仲間', () => {
  const game = fighting([orcs(true, 'Ok')], 4)
  const roster = game.roster.map((c) => ({
    ...c,
    class: 'Fighter' as const,
    status: c.id === 3 ? ('Dead' as const) : c.status,
  }))
  const [first] = roster
  if (!first) throw new Error('誰もいない')
  expect(allyItems({ ...game, roster }, first, tables).map(({ id }) => id)).toEqual(['2', '4'])
  const five = fighting([orcs(true, 'Ok')], 5)
  const combat = five.combat && { ...five.combat, hiddenCharacters: [2], exposedCharacters: [5] }
  const [guard] = commanders(five)
  if (!guard) throw new Error('誰もいない')
  const labels = allyItems({ ...five, combat }, { ...guard, class: 'Fighter' }, tables).map((i) => i.label)
  expect(labels).toEqual(['2人目（隠れている）', '3人目', '4人目（後列）', '5人目'])
  const orders = [{ character: 1, action: { type: 'Cover' as const, ally: 2 } }]
  expect(orderTexts(game, orders, tables).get(1)).toBe('2人目をかばう')
})
test('REQ-131: 「やめる」を先頭に置く。入れ替われなければ、理由を示す', () => {
  expect(friendlyItems(() => null).map(({ command, disabled }) => [command.type, disabled])).toEqual([
    ['LeaveFriendly', undefined],
    ['PassFriendly', undefined],
    ['FightFriendly', undefined],
  ])
  const narrow = friendlyItems((command) => (command.type === 'PassFriendly' ? 'NoRoom' : null))
  expect(narrow[1]?.disabled).toContain('狭くて')
})
test('REQ-132: 攻撃の結果も、正体が分からなければ不確定名で知らせる', () => {
  const foe = { monsterId: 'orc', identified: false }
  const lines = newsOf(
    [
      { type: 'MemberAttacked', character: 1, foe, hits: 2, damage: 7, killed: true },
      { type: 'MonsterAttacked', foe, character: 1, hits: 0, damage: 0 },
    ],
    fighting([orcs(false, 'Ok')]),
    tables,
  )
  expect(lines[0]).toBe(
    `魔法使いティムは${orc?.unidentifiedName}を攻撃した。2回当たって 7 のダメージ。倒した！`,
  )
  expect(lines[1]).toContain('当たらなかった')
})

test('REQ-83, 101: 呪文は、系統とレベル、呪文、相手の順に選ぶ。唱えられないものは理由を示す', () => {
  const game = fighting([orcs(true, 'Ok')], 2)
  const [first] = commanders(game)
  if (!first) throw new Error('行動できる者がいない')
  const points = (level1: number) => [level1, 2, 0, 0, 0, 0, 0]
  const bishop = {
    ...first,
    knownSpells: ['halito', 'dumapic', 'katino', 'molito', 'dios'],
    mp: { Mage: points(1), Priest: points(0) },
  }
  const levels = spellLevelItems(bishop, 'Combat', tables)
  expect(levels.map(({ id, key, disabled }) => [id, key, disabled === undefined])).toEqual([
    ['Mage/1', '1', true],
    ['Mage/3', '3', false],
    ['Priest/1', 'a', false],
  ])
  // DUMAPIC は、戦闘では使えない
  expect(spellItems(bishop, 'Combat', 'Mage/1', tables).map(({ id }) => id)).toEqual(['katino', 'halito'])
  const dead = {
    ...game,
    roster: game.roster.map((c) => (c.id === 2 ? { ...c, status: 'Dead' as const, hp: 0 } : c)),
  }
  expect(patientItems(dead).map(({ id, disabled }) => [id, disabled === undefined])).toEqual([
    ['1', true],
    ['2', false],
  ])
  expect(
    orderTexts(game, [{ character: 1, action: { type: 'Cast', spell: 'dios', ally: 2 } }], tables).get(1),
  ).toMatch(/DIOS → 2人目$/)
})

test('REQ-83, 101: 呪文のキーは重ならず、カーソルと「戻る」のキーを使わない。唱えられない理由を示す', () => {
  const game = fighting([orcs(true, 'Ok')])
  const [first] = commanders(game)
  if (!first) throw new Error('行動できる者がいない')
  const full = Array.from({ length: 7 }, () => 1)
  const sage = {
    ...first,
    knownSpells: tables.spellLearning.spells.map(({ id }) => id),
    mp: { Mage: full, Priest: full },
  }
  const levels = spellLevelItems(sage, 'Combat', tables)
  expect(levels.length).toBeGreaterThan(7)
  for (const items of [levels, ...levels.map(({ id }) => spellItems(sage, 'Combat', id, tables))]) {
    const keys = items.map(({ key }) => key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys.filter((key) => CURSOR_KEYS.has(key) || key === 'q' || key === '')).toEqual([])
  }
  expect(spellItems({ ...sage, silenced: true }, 'Combat', 'Mage/1', tables)[0]?.disabled).toContain('沈黙')
  const spent = { ...sage, mp: { Mage: full.map(() => 0), Priest: full } }
  expect(spellItems(spent, 'Combat', 'Mage/1', tables)[0]?.disabled).toContain('MP')
  const sudden = { ...game, combat: game.combat && { ...game.combat, surprised: true } }
  expect(actionItems(sudden, sage, tables).find(({ id }) => id === 'cast')?.disabled).toContain('不意')
  expect(actionItems(game, sage, tables).find(({ id }) => id === 'cast')?.disabled).toBeUndefined()
})

test('REQ-83, 102: 戦闘で使える品だけを出す。装備していなければ、理由を示す', () => {
  const game = fighting([orcs(true, 'Ok')], 2)
  const [first] = commanders(game)
  if (!first) throw new Error('行動できる者がいない')
  const held = ['long-sword', 'dios-potion', 'sopic-potion', 'muramasa-blade', 'ring-of-porfic']
  const user = {
    ...first,
    inventory: held.map((definitionId, i) => ({
      ...{ item: { id: 2000 + i, definitionId, quantity: 1, curseKnown: false }, equipped: false },
    })),
  }
  expect(usableItems(user, 'Combat', tables).map(({ id, key, disabled }) => [id, key, disabled])).toEqual([
    ['2001', '1', undefined],
    ['2004', '2', '装備していません'],
  ])
  const idsOf = (member: typeof user) => actionItems(game, member, tables).map(({ id }) => id)
  expect(idsOf(user)).toContain('use')
  expect(idsOf({ ...user, inventory: user.inventory.slice(2, 4) })).not.toContain('use')
  const roster = game.roster.map((c) => (c.id === user.id ? user : c))
  const orders = [{ character: 1, action: { type: 'Use' as const, item: 2001, ally: 2 } }]
  expect(orderTexts({ ...game, roster }, orders, tables).get(1)).toBe('治療の薬 → 2人目')
})
test('REQ-100, 216: 召喚したモンスターを示し、残っているうちは召喚の呪文を選べない', () => {
  const game = fighting([orcs(false, 'Ok')])
  if (!game.combat) throw new Error('戦闘でない')
  const allied: Game = { ...game, combat: { ...game.combat, summoned: [orcs(true, 'Ok', 'Paralyzed')] } }
  expect(summonedLabel(game, tables)).toBeUndefined()
  expect(summonedLabel(allied, tables)).toBe(`2 ${orc?.name} (1)`)
  const caster = {
    ...character(1, '術者'),
    knownSpells: ['socordi', 'madalto'],
    mp: { Mage: [0, 0, 0, 0, 1, 0, 0], Priest: [0, 0, 0, 0, 0, 0, 0] },
  }
  const choices = (state: Game) =>
    combatSpellItems(state, caster, 'Mage/5', tables).map(({ id, disabled }) => [id, disabled === undefined])
  expect(Object.fromEntries(choices(game))).toEqual({ madalto: true, socordi: true })
  expect(Object.fromEntries(choices(allied))).toEqual({ madalto: true, socordi: false })
  const item = (id: number, definitionId: string) => ({
    ...{ item: { id, definitionId, quantity: 1, curseKnown: false }, equipped: false },
  })
  const user = { ...caster, inventory: [item(2001, 'socordi-scroll'), item(2002, 'kalki-scroll')] }
  const usable = (state: Game) =>
    combatItems(state, user, tables).map(({ disabled }) => disabled === undefined)
  expect(usable(game)).toEqual([true, true])
  expect(usable(allied)).toEqual([false, true])
})

test('REQ-233, 234: MAHAMAN だけが願いを選ばせる。レベル1なら、願いの呪文を選べない', () => {
  const game = fighting([orcs(true, 'Ok'), orcs(true, 'Ok')])
  expect(wishItems(game, 'haman', tables)).toBeUndefined()
  expect(wishItems(game, 'halito', tables)).toBeUndefined()
  const wishes = wishItems(game, 'mahaman', tables) ?? []
  expect(wishes).toHaveLength(7)
  const keys = wishes.map(({ key }) => key)
  expect(new Set(keys).size).toBe(7)
  expect(keys.filter((key) => CURSOR_KEYS.has(key) || key === 'q')).toEqual([])
  // 死者がいないことだけを知らせ、選べるままにする
  const raise = wishes.find(({ id }) => id === 'RaiseAll')
  expect(raise?.label).toContain('今は、効く相手がいない')
  expect(raise?.disabled).toBeUndefined()
  const [first] = game.roster
  if (!first) throw new Error('見本に人がいない')
  const disabledAt = (level: number) => {
    const mage = { ...first, level, knownSpells: ['mahaman', 'tiltowait'], abrielUnlocked: true }
    const mp = { ...first.mp, Mage: [1, 1, 1, 1, 1, 1, 1] }
    return combatSpellItems(game, { ...mage, mp }, 'Mage/7', tables).map(({ id, disabled }) => [
      id,
      disabled !== undefined,
    ])
  }
  expect(disabledAt(1)).toEqual([
    ['tiltowait', false],
    ['mahaman', true],
    ['abriel', true],
  ])
  expect(disabledAt(2).every(([, disabled]) => disabled === false)).toBe(true)
  const [party] = game.combat?.line ?? []
  const target = { monsterParty: party?.monsterParty ?? 0, group: 1 }
  const action = { type: 'Cast', spell: 'mahaman', wish: 'SlayGroup', target } as const
  const line = orderTexts(game, [{ character: first.id, action }], tables).get(first.id)
  expect(line).toContain('MAHAMAN（敵の1グループを滅ぼす） → 2')
})

test('REQ-262: もう打撃の強まっている仲間は、武器強化の巻物の相手に選べない', () => {
  const game = fighting([orcs(true, 'Ok')], 2)
  if (!game.combat) throw new Error('戦闘になっていない')
  const sharpened = [{ character: 1, hit: 2, damage: 4 }]
  const strong = { ...game, combat: { ...game.combat, sharpened } }
  const disabledFor = (type: 'Sharpen' | 'Heal') => {
    const effect = tables.spells.spells.find((row) => row.effect.type === type)?.effect
    if (!effect) throw new Error(`${type} がない`)
    return recipientItems(strong, effect).map(({ disabled }) => disabled !== undefined)
  }
  expect(disabledFor('Sharpen')).toEqual([true, false])
  expect(disabledFor('Heal')).toEqual([false, false])
})
