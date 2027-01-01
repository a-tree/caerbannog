import { readdir, readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { expect, test } from 'vitest'
import races from '../../src/data/t01-races.json' with { type: 'json' }
import requirements from '../../src/data/t02-class-requirements.json' with { type: 'json' }
import abilities from '../../src/data/t03-class-abilities.json' with { type: 'json' }
import experience from '../../src/data/t04-experience.json' with { type: 'json' }
import items from '../../src/data/t05-items.json' with { type: 'json' }
import spells from '../../src/data/t07-spell-learning.json' with { type: 'json' }
import effects from '../../src/data/t08-spells.json' with { type: 'json' }
import combat from '../../src/data/t12-combat.json' with { type: 'json' }
import monsters from '../../src/data/t09-monsters.json' with { type: 'json' }
import traps from '../../src/data/t10-traps.json' with { type: 'json' }
import town from '../../src/data/t11-town-services.json' with { type: 'json' }
import treasures from '../../src/data/t13-treasures.json' with { type: 'json' }
import rules from '../../src/data/rules.json' with { type: 'json' }
import parts from '../../src/data/t14-scenario-parts.json' with { type: 'json' }
import exploration from '../../src/data/t15-exploration.json' with { type: 'json' }
import priesthood from '../../src/data/t16-priesthood.json' with { type: 'json' }

// 全てのデータ表が、同じ名前のスキーマに合うことを確かめる（docs/design/data-tables.md）

const files = (await readdir('src/data')).filter((name) => name.endsWith('.json'))

test('データ表がある', () => {
  expect(files).not.toEqual([])
})

test.each(files)('%s がスキーマに合う', async (file) => {
  const module = (await import(`../../src/generated/validate-${basename(file, '.json')}.js`)) as {
    default: { (data: unknown): boolean; errors?: unknown }
  }
  const valid = module.default(JSON.parse(await readFile(`src/data/${file}`, 'utf8')))
  expect(valid, JSON.stringify(module.default.errors)).toBe(true)
})

type Table = Record<string, unknown>
interface Sourced {
  readonly label: string
  readonly row: Table & { sources: { fields: string[]; kind: string }[] }
}
const table = async (name: string): Promise<Table> =>
  JSON.parse(await readFile(`src/data/${name}.json`, 'utf8')) as Table

/** 表の中で sources を持つ全ての値。rows の要素と、全体に効く決まり */
async function sourcedRows(): Promise<Sourced[]> {
  const found: Sourced[] = []
  const visit = (value: unknown, label: string): void => {
    if (typeof value !== 'object' || value === null) return
    if ('sources' in value) found.push({ label, row: value as Sourced['row'] })
    else for (const [key, child] of Object.entries(value)) visit(child, `${label}.${key}`)
  }
  for (const file of files.filter((name) => /^t\d\d-/.test(name)))
    visit(await table(basename(file, '.json')), file)
  return found
}

test('全ての項目に、出典がちょうど1つある', async () => {
  const rows = await sourcedRows()
  expect(rows.length).toBeGreaterThan(100)
  for (const { label, row } of rows) {
    const sourced = row.sources.flatMap((source) => source.fields).sort()
    const fields = Object.keys(row).filter((key) => key !== 'id' && key !== 'sources')
    expect(sourced, label).toEqual(fields.sort())
  }
})

test('sources を持つ値のほかに、出典のない値がない', async () => {
  const visit = (value: unknown, label: string): void => {
    if (typeof value === 'object' && value !== null) {
      if ('sources' in value) return
      for (const [key, child] of Object.entries(value)) visit(child, `${label}.${key}`)
    } else throw new Error(`出典がない: ${label}`)
  }
  for (const file of files.filter((name) => /^t\d\d-/.test(name)))
    visit(await table(basename(file, '.json')), file)
})

const RACES = ['Human', 'Elf', 'Dwarf', 'Gnome', 'Halfling']
const CLASSES = ['Fighter', 'Mage', 'Priest', 'Thief', 'Bishop', 'Samurai', 'Lord', 'Ninja']

test('REQ-19: 5種族と8クラスがそろう', () => {
  expect(races.races.map((r) => r.id)).toEqual(RACES)
  for (const rows of [requirements.classes, abilities.classes, experience.classes]) {
    expect(rows.map((r) => r.id)).toEqual(CLASSES)
  }
})

test('REQ-18, 20: どの種族も、10代でも、最大のボーナス点なら LORD と NINJA 以外のクラスになれる', () => {
  const { extraBonus, extraBonusBelow } = races.creation
  // 上限の1つ手前から、もう一度だけ足されたとき
  const most = extraBonusBelow - 1 + extraBonus
  for (const race of races.races) {
    for (const { id, minimum } of requirements.classes) {
      // この2つは、10代では届かない（原典と同じ）
      if (id === 'Lord' || id === 'Ninja') continue
      const needed = Object.entries(minimum).map(([key, value]) =>
        Math.max(0, value - race.attributes[key as keyof typeof race.attributes]),
      )
      expect(
        needed.reduce((a, b) => a + b),
        `${race.id} ${id}`,
      ).toBeLessThanOrEqual(most)
    }
  }
})

test('REQ-15: 能力値の変化の年代は、0 歳から若い順に並び、確率の合計は 100% まで', () => {
  const { ages } = experience.attributeChange
  expect(ages.map((row) => row.fromYears)).toEqual([0, 20, 30, 40, 50, 60])
  for (const { gain, loss } of ages) expect(gain + loss).toBeLessThanOrEqual(100)
})

test('REQ-18, 20: 40代なら、どの種族も、最小のボーナス点で LORD に、最大で NINJA になれる', () => {
  const { bonus, extraBonus, extraBonusBelow } = races.creation
  const forties = races.generations.find(({ id }) => id === 'Forties')?.bonus ?? 0
  const least = bonus.count + bonus.bonus + forties
  const most = extraBonusBelow - 1 + extraBonus + forties
  for (const race of races.races) {
    const neededFor = (chosen: string) => {
      const minimum = requirements.classes.find(({ id }) => id === chosen)?.minimum
      return Object.entries(minimum ?? {}).reduce(
        (total, [key, value]) =>
          total + Math.max(0, value - race.attributes[key as keyof typeof race.attributes]),
        0,
      )
    }
    expect(neededFor('Lord'), race.id).toBeGreaterThan(0)
    expect(neededFor('Lord'), race.id).toBeLessThanOrEqual(least)
    expect(neededFor('Ninja'), race.id).toBeLessThanOrEqual(most)
  }
})

test('REQ-18: 作成で選ぶ年代は、10代から40代で、ボーナス点は年上ほど多い', () => {
  expect(races.generations.map(({ id, bonus }) => [id, bonus])).toEqual([
    ['Teens', 0],
    ['Twenties', 10],
    ['Thirties', 20],
    ['Forties', 30],
  ])
})

test('REQ-15: 経験値は、1段ごとに一定の倍率（端数切り捨て）で増える', () => {
  for (const { id, totals, beyond } of experience.classes) {
    const divisor = ['Bishop', 'Samurai', 'Lord', 'Ninja'].includes(id) ? 57 : 58
    const next = (value: number): number => Math.floor((value * 100) / divisor)
    totals.slice(1).forEach((total, i) => {
      expect(total, `${id} ${i + 3}`).toBe(next(totals[i] ?? 0))
    })
    const last = totals.at(-1) ?? 0
    expect(beyond, id).toBe(next(last) - last)
  }
})

test('REQ-92: 呪文が、要求の一覧から KANDI を除いたものと一致する', async () => {
  const request = await readFile('docs/request.md', 'utf8')
  const section = request.slice(request.indexOf('\nMAGE\n'), request.indexOf('\n移動中のキャンプ'))
  const expected: string[] = []
  let school = ''
  let level = 0
  for (const line of section.split('\n')) {
    if (line === 'MAGE' || line === 'PRIEST') school = line === 'MAGE' ? 'Mage' : 'Priest'
    level = Number(/^- LV(\d)/.exec(line)?.[1] ?? level)
    const name = /^ {2}- ([A-Z]+)\s*$/.exec(line)?.[1]
    if (name && name !== 'KANDI') {
      expected.push(
        `${school} ${level} ${name.replace('KADOLTO', 'KADORTO').replace('MABALIKO', 'MABARIKO')}`,
      )
    }
  }
  expect(spells.spells.map((s) => `${s.school} ${s.level} ${s.name}`)).toEqual(expected)
  expect(spells.spells.map((s) => s.id)).toEqual(spells.spells.map((s) => s.name.toLowerCase()))
})

test('REQ-15: 最初に覚えている呪文と ABRIEL の扱い', () => {
  const known = new Map(spells.spells.map((s) => [s.id, s]))
  expect(spells.starting.map((s) => s.id)).toEqual(CLASSES)
  for (const { id, spells: starting, classChangeSpells } of spells.starting) {
    const school = id === 'Priest' ? 'Priest' : 'Mage'
    for (const spell of [...starting, ...classChangeSpells]) {
      expect(known.get(spell), `${id} ${spell}`).toMatchObject({ level: 1, school })
    }
    expect(starting.length > 0, id).toBe(['Mage', 'Priest', 'Bishop'].includes(id))
    expect(classChangeSpells.length > 0, id).toBe(['Mage', 'Priest'].includes(id))
  }
  // ABRIEL は達成でだけ使えるようになる（REQ-141）
  expect(spells.spells.filter((s) => !s.learnable).map((s) => s.id)).toEqual(['abriel'])
})

test('アイテムの ID が重複せず、参照先がある', () => {
  const ids = items.items.map((i) => i.id)
  expect(new Set(ids).size).toBe(ids.length)
  // 品だけの効果（REQ-261〜263）は、T-07 になく、T-08 にだけある
  const spellIds = [...spells.spells, ...effects.spells].map((s) => s.id)
  for (const { id, spell, breaks, looksLike } of items.items) {
    if (spell) expect(spellIds, id).toContain(spell)
    if (breaks) expect(ids, id).toContain(breaks.becomes)
    if (looksLike) expect(ids, id).toContain(looksLike)
  }
})

test('REQ-120: 呪われた品は、呪われていない同じ部位の品と同じ名前で、店に並ばない', () => {
  const byId = new Map(items.items.map((i) => [i.id, i]))
  for (const item of items.items) {
    expect(item.looksLike !== null, item.id).toBe(item.cursed)
    if (!item.cursed) continue
    const normal = byId.get(item.looksLike ?? '')
    const { name, slot, kind, price, classes, alignment, maxStack, range, ammo, throwing } = item
    expect(normal, item.id).toMatchObject({
      name,
      slot,
      kind,
      price,
      classes,
      alignment,
      maxStack,
      range,
      ammo,
      throwing,
      cursed: false,
    })
    expect(item.stock, item.id).toBe(0)
  }
  // 呪いのほかに、同じ名前の品はない
  const names = items.items.filter((i) => !i.cursed).map((i) => i.name)
  expect(new Set(names).size).toBe(names.length)
})

test('種別と部位、使える者、効果が対応する', () => {
  for (const item of items.items) {
    const slots = {
      Weapon: ['Weapon'],
      Armor: ['Armor', 'Shield', 'Helmet', 'Gauntlets'],
      MagicItem: ['Accessory'],
    }[item.kind]
    // 壊れたアイテムだけは、使えない
    if (item.id === 'broken-item') expect(item).toMatchObject({ slot: null, classes: [], spell: null })
    else {
      if (slots) expect(slots, item.id).toContain(item.slot)
      else expect(item.slot, item.id).toBeNull()
      expect(item.classes, item.id).not.toEqual([])
    }
    // 薬と巻物は、使うと効果があり、壊れることがある
    if (item.kind === 'Potion' || item.kind === 'Scroll') {
      expect(item.spell, item.id).not.toBeNull()
      // 毒の瓶は、壊れたアイテムを残さずになくなる（REQ-269, 271）
      if (item.id !== 'poison-vial') expect(item.breaks, item.id).not.toBeNull()
    }
    expect(item.breaks?.becomes, item.id).not.toBe(item.id)
    expect(item.damage !== null, item.id).toBe(item.slot === 'Weapon')
  }
})

test('REQ-195: 武器だけに射程があり、弾を使う武器の持ち主は、店でその弾を買える', () => {
  const byId = new Map(items.items.map((i) => [i.id, i]))
  for (const { id, slot, range, ammo, classes } of items.items) {
    expect(range !== null, id).toBe(slot === 'Weapon')
    if (range) expect(range.back, id).toBeLessThanOrEqual(range.front)
    if (ammo === null) continue
    expect(slot, id).toBe('Weapon')
    const used = byId.get(ammo)
    expect(used, id).toMatchObject({ kind: 'Ammo', stock: null })
    expect(used?.maxStack, id).toBeGreaterThan(1)
    expect(used?.classes, id).toEqual(expect.arrayContaining(classes))
  }
  const reaching = (kinds: string[]) => items.items.filter(({ range }) => kinds.includes(String(range?.back)))
  // どのクラスにも、後列から届く武器がある
  expect(new Set(reaching(['2', '3', '4']).flatMap(({ classes }) => classes))).toEqual(new Set(CLASSES))
  const ammo = items.items.filter(({ kind }) => kind === 'Ammo').map(({ id }) => id)
  expect(new Set(items.items.flatMap((i) => i.ammo ?? []))).toEqual(new Set(ammo))
})

test('REQ-128: 弓の命中は、同じレベルなら SAMURAI > FIGHTER = NINJA >> その他', () => {
  for (let level = 1; level <= 50; level++) {
    const hit = Object.fromEntries(
      abilities.classes.map((c) => [c.id, c.hitBase + Math.floor(level / c.hitLevelDivisor) + c.bowHit]),
    )
    const { Samurai: samurai = 0, Fighter: fighter = 0, Ninja: ninja, ...others } = hit
    expect(samurai).toBeGreaterThan(fighter)
    expect(ninja).toBe(fighter)
    expect(fighter - Math.max(...Object.values(others))).toBeGreaterThan(samurai - fighter)
  }
})

test('REQ-259: 投擲の命中は、同じレベルなら NINJA > THIEF > FIGHTER = LORD = SAMURAI >> その他', () => {
  for (let level = 1; level <= 50; level++) {
    const hit = Object.fromEntries(
      abilities.classes.map((c) => [c.id, c.throwHitBase + Math.floor(level / c.throwHitLevelDivisor)]),
    )
    const { Ninja: ninja = 0, Thief: thief = 0, Fighter: fighter = 0, Lord, Samurai, ...others } = hit
    expect(ninja).toBeGreaterThan(thief)
    expect(thief).toBeGreaterThan(fighter)
    expect([Lord, Samurai]).toEqual([fighter, fighter])
    expect(fighter - Math.max(...Object.values(others))).toBeGreaterThan(thief - fighter)
  }
  const percents = abilities.classes.map((c) => [c.id, c.throwDamagePercent])
  expect(Object.fromEntries(percents)).toEqual({
    ...{ Ninja: 120, Thief: 100, Fighter: 80, Lord: 80, Samurai: 80, Mage: 50, Priest: 50, Bishop: 50 },
  })
})

test('REQ-63, 260: 投げられる武器は、呪われておらず、後列からも全てのグループに届く', () => {
  const thrown = items.items.filter(({ throwing }) => throwing !== null)
  for (const item of thrown)
    expect(item, item.id).toMatchObject({
      ...{ slot: 'Weapon', cursed: false, ammo: null, range: { front: 4, back: 4 } },
    })
  const idsOf = (mode: string) => thrown.filter(({ throwing }) => throwing === mode).map(({ id }) => id)
  expect(idsOf('Spent')).toEqual(['dagger', 'dart'])
  expect(idsOf('Returns').toSorted()).toEqual([
    ...['dagger-of-speed', 'dagger-plus-2', 'shuriken', 'thieves-dagger'],
  ])
  const dart = items.items.find(({ id }) => id === 'dart')
  expect(dart).toMatchObject({ price: 2, stock: null, maxStack: 20, hit: 2, damage: { count: 1, sides: 3 } })
  expect(dart?.classes.toSorted()).toEqual(CLASSES.toSorted())
})

test('REQ-13〜15, 136: 街の値と目印', () => {
  expect(town.temple.map((t) => t.id)).toEqual(['Paralyzed', 'Petrified', 'Dead', 'Ashes'])
  for (const { id, success, hp } of town.temple) {
    const revives = id === 'Dead' || id === 'Ashes'
    expect(success !== null, id).toBe(revives)
    // 死亡と灰は hp = 0 なので、必ず回復させる（INV-03）
    expect(hp !== 'Unchanged', id).toBe(revives)
  }
  const paid = town.rooms.filter((r) => r.cost > 0)
  expect(paid.length).toBeGreaterThan(0)
  for (const room of paid) {
    expect(room.hp, room.id).toBeGreaterThan(0)
    expect(room.ageWeeks, room.id).toBe(1)
  }
  // 無料の部屋では HP が回復せず、年も取らない
  expect(town.rooms.filter((r) => r.cost === 0)).toMatchObject([{ hp: 0, ageWeeks: 0 }])
  expect(items.items.filter((i) => i.kind === 'Marker')).toMatchObject([{ id: 'marker', stock: null }])
})

test('REQ-93: 呪文を使うクラスと系統の組ごとに、MP の増え方が1つある', () => {
  expect(spells.growth.map((g) => `${g.class} ${g.school}`).sort()).toEqual([
    'Bishop Mage',
    'Bishop Priest',
    'Lord Priest',
    'Mage Mage',
    'Priest Priest',
    'Samurai Mage',
  ])
})

test('REQ-18: 生命力 3〜18 のどれにも、HP の修正が1つだけある', () => {
  for (let vitality = 3; vitality <= races.creation.attributeMax; vitality++) {
    const matched = abilities.vitalityHp.modifiers.filter((m) => m.from <= vitality && vitality <= m.to)
    expect(matched.length, String(vitality)).toBe(1)
  }
  for (const race of races.races) {
    for (const value of Object.values(race.attributes)) {
      expect(value, race.id).toBeGreaterThanOrEqual(3)
      expect(value, race.id).toBeLessThanOrEqual(races.creation.attributeMax)
    }
  }
})

test('REQ-150: LORD だけ AC が良い', () => {
  expect(abilities.classes.filter((c) => c.acBonus > 0).map((c) => c.id)).toEqual(['Lord'])
})

test('T-05: 専用品がある', () => {
  const byId = new Map(items.items.map((i) => [i.id, i]))
  expect(byId.get('muramasa-blade')).toMatchObject({ classes: ['Samurai'], invoke: 'GainStrength' })
  expect(byId.get('lords-garb')).toMatchObject({ classes: ['Lord'], invoke: 'HealPartyFully' })
})

test('REQ-52, 127: 暗い所で見える距離は THIEF > NINJA > ほかのクラス = 隣のマスまで', () => {
  expect(exploration.classes.map((c) => c.id)).toEqual(CLASSES)
  const sight = Object.fromEntries(exploration.classes.map((c) => [c.id, c.sight]))
  const { Thief: thief = 0, Ninja: ninja = 0, ...others } = sight
  expect(thief).toBeGreaterThan(ninja)
  expect(ninja).toBeGreaterThan(1)
  expect(new Set(Object.values(others))).toEqual(new Set([1]))
})

test('REQ-53, 54, 59: 探すのも鍵を開けるのも THIEF > NINJA > ほかのクラス。上限に達するまで、どのレベルでも変わらない', () => {
  const rowOf = (id: string) => {
    const row = exploration.classes.find((c) => c.id === id)
    if (!row) throw new Error(id)
    return row
  }
  const [thief, ninja] = [rowOf('Thief'), rowOf('Ninja')]
  const others = exploration.classes.filter(({ id }) => id !== 'Thief' && id !== 'Ninja')
  for (const { id, search, unlock } of others) {
    // レベルで変わるのは THIEF と NINJA だけ
    expect(search, id).toMatchObject({ perLevel: 0, levelsPerRange: null })
    expect(unlock, id).toBeNull()
    expect(ninja.search.percent, id).toBeGreaterThan(search.percent)
  }
  expect(thief.search.percent).toBeGreaterThan(ninja.search.percent)
  expect(thief.search.perLevel).toBeGreaterThanOrEqual(ninja.search.perLevel)
  expect(ninja.search.perLevel).toBeGreaterThan(0)
  expect(thief.search.levelsPerRange).toBeLessThan(ninja.search.levelsPerRange ?? 0)
  expect(thief.unlock?.percent).toBeGreaterThan(ninja.unlock?.percent ?? Infinity)
  expect(thief.unlock?.perLevel).toBeGreaterThanOrEqual(ninja.unlock?.perLevel ?? Infinity)
  expect(ninja.unlock?.perLevel).toBeGreaterThan(0)
})

test('T-14: ID が重複せず、参照先があり、形状の生成が使うイベントB がある', () => {
  for (const [name, rows] of Object.entries(parts)) {
    const ids = rows.map(({ id }) => id)
    expect(new Set(ids).size, name).toBe(ids.length)
  }
  const treasures = parts.treasures.map(({ id }) => id)
  const collected = parts.collectionItems.map(({ id }) => id)
  for (const {
    id,
    rank,
    kind,
    collects,
    boss,
    request,
    name,
    fulfilled,
    thanks,
    backgrounds,
    omen,
  } of parts.goals) {
    expect(collects !== null, id).toBe(kind === 'Collection')
    if (collects !== null) expect(collected, id).toContain(collects)
    // 依頼文の印は、置き換えられる依頼でだけ使う
    const texts = [name, request, fulfilled, thanks, ...backgrounds.map(({ text }) => text)].join()
    expect(texts.includes('{count}') && kind !== 'Collection', id).toBe(false)
    expect(texts.includes('{target}') && !(kind === 'Slaying' && boss === null), id).toBe(false)
    expect(texts.replaceAll('{count}', '').replaceAll('{target}', ''), id).not.toMatch(/[{}]/)
    if (kind === 'Collection') expect(request, id).toContain('{count}')
    if (kind === 'Slaying' && boss === null)
      for (const text of [name, request]) expect(text, id).toContain('{target}')
    if (rank === 'Minor' || rank === 'Main') expect(boss, id).toBeNull()
    expect(omen !== null, id).toBe(rank === 'Omen')
    // 「〜も、〜も、全て悪い魔法使いの仕業だった」と続ける（REQ-298）
    if (omen) expect(omen.deed, id).toMatch(/こと$/)
  }
  // 一覧に、違う目的の小さな依頼を3件まで並べる（INV-35）
  const count = (rank: string) => parts.goals.filter((goal) => goal.rank === rank).length
  expect(count('Minor')).toBeGreaterThanOrEqual(3)
  expect(count('Main')).toBeGreaterThanOrEqual(1)
  // 解決した予兆は出ないので、次の段階に進む数だけ要る（REQ-297）
  expect(count('Omen')).toBeGreaterThanOrEqual(rules.guild.advance.omenReports)
  for (const rank of ['EvilWizard', 'RabbitSlaying', 'BeastSlaying']) expect(count(rank), rank).toBe(1)
  // 最後の3つのボスは、ほかの新しい依頼に出ない（INV-42）
  const active = parts.goals
    .filter(({ rank }) => rank !== 'Retired')
    .flatMap(({ boss }) => boss?.monster ?? [])
  expect(new Set(active).size).toBe(active.length)
  for (const { id, treasure } of parts.goals) if (treasure !== null) expect(treasures, id).toContain(treasure)
  const clients = parts.clients.map(({ id }) => id)
  for (const { id, clients: fitting, backgrounds } of parts.goals) {
    expect(clients, id).toEqual(expect.arrayContaining(fitting))
    expect(new Set(backgrounds.map((row) => row.id)).size, id).toBe(backgrounds.length)
  }
  const known = monsters.monsters.map(({ id }) => id)
  const bosses = parts.goals.flatMap(({ boss }) => boss ?? [])
  // 同じボスは、どの行でも同じ文字。違うボスは、違う文字
  const pairs = new Set(bosses.map(({ monster, letter }) => `${monster}/${letter}`))
  for (const of of ['monster', 'letter'] as const)
    expect(new Set(bosses.map((row) => row[of])).size).toBe(pairs.size)
  for (const { monster, minions } of bosses) {
    expect(known).toEqual(expect.arrayContaining([monster, minions.monster]))
    // ボスは種類で見分ける
    expect(minions.monster).not.toBe(monster)
    // ABRIEL の全快で、元の値に戻る
    expect(monsters.monsters.find(({ id }) => id === monster)?.hp.sides).toBe(1)
  }
  expect(parts.repeatableEvents.map(({ id }) => id)).toEqual(
    expect.arrayContaining(['town-warp', 'warp-registration']),
  )
})

test('rules.json: モンスターの数と、強い徘徊者の深さは、最少が最多を超えない', () => {
  expect(rules.placement.minMonsters).toBeLessThanOrEqual(rules.placement.maxMonsters)
  expect(rules.strongWanderer.minDeeper).toBeLessThanOrEqual(rules.strongWanderer.maxDeeper)
})

test('rules.json: 依頼の数の範囲が逆さでなく、報酬の品を1人で持てる', () => {
  const { guild, limits } = rules
  const { minor, collection } = guild
  const { main, omen, evilWizard, rabbitSlaying, beastSlaying } = guild
  for (const { strengthRange, gold, floors, minItems, maxItems } of [
    main,
    omen,
    evilWizard,
    rabbitSlaying,
    beastSlaying,
    ...minor,
  ]) {
    expect(strengthRange.shallowest).toBeLessThanOrEqual(strengthRange.deepest)
    expect(strengthRange.deepest).toBeLessThanOrEqual(treasures.chests.length)
    expect(gold.min).toBeLessThanOrEqual(gold.max)
    expect(floors.min).toBeLessThanOrEqual(floors.max)
    expect(minItems).toBeLessThanOrEqual(maxItems)
    expect(maxItems).toBeLessThanOrEqual(limits.inventory)
  }
  expect(collection.min).toBeLessThanOrEqual(collection.max)
})
test('rules.json: 小さな依頼の難易度は、目安のレベルの低い順で、最初は 1。階数は 1〜4（INV-07）', () => {
  const { main, omen, evilWizard, rabbitSlaying, beastSlaying, minor } = rules.guild
  const levels = minor.map(({ recommendedLevel }) => recommendedLevel)
  expect(levels[0]).toBe(1)
  expect(levels).toEqual([...new Set(levels)].sort((a, b) => a - b))
  for (const { floors } of minor) expect(floors.max).toBeLessThanOrEqual(4)
  expect([main.floors, main.strengthRange]).toEqual([
    { min: 5, max: 10 },
    { shallowest: 1, deepest: 10 },
  ])
  // 階数は 5〜10、おまけは決まっている（REQ-300, 301）
  for (const { floors } of [omen, evilWizard]) expect(floors).toEqual({ min: 5, max: 10 })
  expect([rabbitSlaying.floors, beastSlaying.floors]).toEqual([
    { min: 3, max: 3 },
    { min: 6, max: 6 },
  ])
})

test('T-14: どの抽選になっても、部品が足りる', () => {
  const { scenario, generation, limits } = rules
  expect(scenario.minConditions).toBeLessThanOrEqual(scenario.maxConditions)
  expect(scenario.maxConditions).toBeLessThanOrEqual(generation.maxConditions)
  expect(scenario.minWarps).toBeLessThanOrEqual(scenario.maxWarps)
  expect(scenario.maxWarps).toBeLessThanOrEqual(Math.min(limits.warpSlots, parts.warpDestinations.length))
  const plain = parts.events.filter(({ givesKeyItem }) => !givesKeyItem).length
  expect(parts.keyItems.length + plain).toBeGreaterThanOrEqual(generation.maxElements)
})

test('T-10: 床の罠が7種あり、形状の生成が使う落とし穴は1つだけ', () => {
  const { floorTraps } = traps
  const ids = floorTraps.map(({ id }) => id)
  expect(new Set(ids).size).toBe(ids.length)
  expect(floorTraps.filter(({ effect }) => effect === 'Fall').map(({ id }) => id)).toEqual(['pit'])
  expect(floorTraps.map(({ name }) => name)).toEqual([
    '落とし穴',
    'ピット',
    '矢の罠',
    '毒矢の罠',
    '眠りガスの罠',
    'トラバサミ',
    'テレポーター',
  ])
})

test('T-10: 宝箱の罠が11種あり、ID は床の罠とも重複しない', () => {
  const { floorTraps, chestTraps } = traps
  expect(chestTraps).toHaveLength(11)
  const ids = [...floorTraps, ...chestTraps].map(({ id }) => id)
  expect(new Set(ids).size).toBe(ids.length)
})

test('T-03: 耐性は、原作の5種類が番号の順に並ぶ', () => {
  const { categories } = abilities.resistance
  expect(categories.map(({ id }) => id)).toEqual(['Poison', 'Petrify', 'Wand', 'Breath', 'Silence'])
})

test('T-13: ID が重複せず、参照先があり、使わない区分がない', () => {
  const { chests, trapKinds, itemGroups } = treasures
  for (const rows of [chests, trapKinds, itemGroups]) {
    const ids = rows.map(({ id }) => id)
    expect(new Set(ids).size).toBe(ids.length)
  }
  const used = {
    trapKinds: new Set(chests.flatMap((chest) => chest.trapKinds)),
    itemGroups: new Set(chests.flatMap((chest) => chest.items.map(({ group }) => group))),
  }
  expect([...used.trapKinds].sort()).toEqual(trapKinds.map(({ id }) => id).sort())
  expect([...used.itemGroups].sort()).toEqual(itemGroups.map(({ id }) => id).sort())
  // 11種の罠が全て、どれかの区分に入る
  const listed = new Set(trapKinds.flatMap((kind) => kind.traps))
  expect([...listed].sort()).toEqual(traps.chestTraps.map(({ id }) => id).sort())
  const itemIds = items.items.map(({ id }) => id)
  for (const { id, items: group } of itemGroups) expect(itemIds, id).toEqual(expect.arrayContaining(group))
})

test('T-13: 段階ごとの、お金と品の確率は原典の報酬 10〜19 と同じ。罠の区分は、浅い6段階だけ人間が決めた（Issue #153）', () => {
  const rows = treasures.chests.map(({ id, gold, trapKinds, items: chances }) => {
    const { count, sides, multiplierSides, unit } = gold
    const won = chances.map(({ percent, group }) => `${percent}% ${group}`).join(', ')
    return `${id}: ${count}d${sides}*1d${multiplierSides}*${unit} | ${trapKinds.join(' ')} | ${won}`
  })
  expect(rows).toEqual([
    'reward-10: 2d5*1d1*10 | none poison-needle bolt | 10% common',
    'reward-11: 4d5*1d1*10 | none poison-needle gas-bomb mechanical-light | 20% common, 10% fine',
    'reward-12: 6d5*1d1*10 | none poison-needle gas-bomb mechanical-light | 30% common, 15% fine',
    'reward-13: 8d5*1d1*10 | none poison-needle gas-bomb mechanical-middle teleporter | 40% common, 20% fine',
    'reward-14: 10d5*1d1*10 | none poison-needle gas-bomb mechanical-middle teleporter | 50% common, 30% fine, 10% superior',
    'reward-15: 12d5*1d1*10 | none poison-needle gas-bomb mechanical-middle teleporter | 100% common, 50% fine, 20% superior',
    'reward-16: 10d10*1d1*10 | none mechanical teleporter anti-mage anti-priest | 75% fine, 25% superior, 10% rare',
    'reward-17: 10d10*1d2*10 | none poison-needle gas-bomb teleporter alarm | 100% fine, 50% superior, 15% rare',
    'reward-18: 10d10*1d4*10 | poison-needle gas-bomb anti-mage anti-priest | 70% superior, 25% rare, 5% legendary-guarded',
    'reward-19: 10d10*1d8*10 | none poison-needle gas-bomb mechanical teleporter anti-mage anti-priest alarm | 100% superior, 50% rare, 10% legendary-deepest',
  ])
})

test('T-13: 罠の区分の中身が、決めたとおりで、抜けがない（Issue #153）', () => {
  const light = ['crossbow-bolt', 'splinters']
  const middle = ['crossbow-bolt', 'exploding-box', 'splinters', 'stunner']
  expect(
    Object.fromEntries(treasures.trapKinds.map(({ id, traps: listed }) => [id, [...listed].sort()])),
  ).toEqual({
    none: [],
    'poison-needle': ['poison-needle'],
    'gas-bomb': ['gas-bomb'],
    bolt: ['crossbow-bolt'],
    'mechanical-light': light,
    'mechanical-middle': middle,
    mechanical: ['blades', ...middle],
    teleporter: ['teleporting-chest'],
    'anti-mage': ['anti-mage'],
    'anti-priest': ['anti-priest'],
    alarm: ['alarm'],
  })
})

test('T-13: 重い罠は、決まった段階より浅い宝箱から出ない（Issue #153）', () => {
  const kindOf = new Map(treasures.trapKinds.map(({ id, traps: listed }) => [id, listed]))
  const trapsAt = treasures.chests.map(
    ({ trapKinds }) => new Set(trapKinds.flatMap((id) => kindOf.get(id) ?? [])),
  )
  const firstTier = Object.fromEntries(
    traps.chestTraps.map(({ id }) => [id, trapsAt.findIndex((listed) => listed.has(id)) + 1]),
  )
  expect(firstTier).toEqual({
    ...{ 'poison-needle': 1, 'crossbow-bolt': 1 },
    ...{ splinters: 2, 'gas-bomb': 2 },
    ...{ 'exploding-box': 4, stunner: 4, 'teleporting-chest': 4 },
    ...{ blades: 7, 'anti-mage': 7, 'anti-priest': 7, alarm: 8 },
  })
})

test('REQ-258: 床の品は消耗品だけで、宝箱のどの段階にも1つの区分が対応し、割合の合計が 100 になる', () => {
  const { chests, floorItems } = treasures
  // 宝箱の段階と同じ順に、漏れも重なりもなく並ぶ
  expect(floorItems.flatMap(({ tiers }) => tiers)).toEqual(chests.map(({ id }) => id))
  expect(floorItems.map(({ id }) => id)).toEqual(['shallow', 'middle', 'deep'])
  const byId = new Map(items.items.map((i) => [i.id, i]))
  for (const { id, kinds } of floorItems) {
    expect(
      kinds.reduce((sum, { percent }) => sum + percent, 0),
      id,
    ).toBe(100)
    for (const { items: group, quantity } of kinds) {
      expect(quantity.min).toBeLessThanOrEqual(quantity.max)
      for (const itemId of group) {
        const item = byId.get(itemId)
        if (item?.throwing !== 'Spent') expect(['Ammo', 'Potion', 'Scroll'], itemId).toContain(item?.kind)
        expect(item?.cursed, itemId).toBe(false)
        // 高い品は、宝箱と戦闘の報酬に限る
        expect(item?.price, itemId).toBeLessThan(5000)
        expect(quantity.max, itemId).toBeLessThanOrEqual(item?.maxStack ?? 0)
      }
    }
  }
})

test('REQ-258: 床の品の割合は、人間が決めた値と同じ（Issue #129, #9, #130。毒の瓶は仮の値 #131）', () => {
  const rows = treasures.floorItems.map(({ id, kinds }) => {
    const shares = kinds.map(({ percent, items: group, quantity: { min, max } }) => {
      return `${percent}% ${min === max ? '' : `${min}-${max} `}${group.join('/')}`
    })
    return `${id}: ${shares.join(', ')}`
  })
  const cheap = 'katino-scroll/halito-scroll/badios-scroll/kalki-scroll'
  const fair = 'manifo-scroll/basopic-scroll/sopic-potion/quicken-potion'
  const dear = 'morlis-scroll/kantios-scroll/lomilwa-scroll/sharpen-scroll'
  expect(rows).toEqual([
    `shallow: 30% 5-10 arrow, 10% 5-10 bolt, 15% 5-10 dart, 15% dios-potion, 10% latumofis-potion, 10% poison-vial, 10% ${cheap}`,
    `middle: 15% 5-10 arrow, 10% 5-10 bolt, 10% 5-10 dart, 15% dios-potion, 10% latumofis-potion, 10% poison-vial, 15% ${cheap}, 15% ${fair}`,
    `deep: 15% 5-10 arrow, 10% 5-10 bolt, 5% 5-10 dart, 10% dios-potion, 20% ${cheap}, 25% ${fair}, 15% ${dear}`,
  ])
})

test('REQ-102: Issue #129 の巻物の、呪文・価格・在庫・宝箱の区分', () => {
  const groupOf = (id: string) => treasures.itemGroups.filter((g) => g.items.includes(id)).map((g) => g.id)
  const ids = ['kalki', 'manifo', 'basopic', 'morlis', 'kantios', 'litofeit', 'loktofeit', 'socordi']
  const rows = ids.map((spell) => {
    const item = items.items.find(({ id }) => id === `${spell}-scroll`)
    expect(item).toMatchObject({ kind: 'Scroll', spell, breaks: { chance: 100, becomes: 'broken-item' } })
    expect(item?.classes.toSorted()).toEqual(CLASSES.toSorted())
    return [item?.name, item?.price, item?.stock, ...groupOf(`${spell}-scroll`)]
  })
  expect(rows).toEqual([
    ['祝福の巻物', 500, 5, 'fine'],
    ['麻痺の巻物', 1500, 0, 'fine'],
    ['透明看破の巻物', 1500, 1, 'fine'],
    ['萎縮の巻物', 2500, 0, 'superior'],
    ['混乱の巻物', 2500, 0, 'superior'],
    ['浮遊の巻物', 5000, 0, 'superior'],
    ['緊急避難の巻物', 5000, 1, 'superior'],
    ['召喚の巻物', 8000, 0, 'rare'],
  ])
})

test('REQ-261〜263: Issue #130 の品の、効果・価格・在庫・宝箱の区分は、人間が決めた値と同じ', () => {
  const groupOf = (id: string) => treasures.itemGroups.filter((g) => g.items.includes(id)).map((g) => g.id)
  const rows = ['quicken-potion', 'sharpen-scroll', 'unbind-scroll'].map((id) => {
    const item = items.items.find((other) => other.id === id)
    expect(item?.breaks).toEqual({ chance: 100, becomes: 'broken-item' })
    expect(item?.classes.toSorted()).toEqual(CLASSES.toSorted())
    const effect = effects.spells.find((other) => other.id === item?.spell)?.effect
    return [item?.name, item?.price, item?.stock, ...groupOf(id), effect]
  })
  expect(rows).toEqual([
    ['迅速の薬', 1500, 1, 'fine', { type: 'Quicken', initiative: -4, agility: 1 }],
    ['武器強化の巻物', 2500, 0, 'superior', { type: 'Sharpen', hit: 2, damage: 4 }],
    ['呪いを解く巻物', 5000, 1, 'superior', { type: 'Unbind' }],
  ])
})

test('REQ-269, 271: 毒の瓶は、店に並ばず、浅い階の宝箱と、浅い階と中層の床にある（Issue #131）', () => {
  const vial = items.items.find(({ id }) => id === 'poison-vial')
  expect(vial).toMatchObject({ name: '毒の瓶', stock: 0, spell: 'envenom', breaks: null })
  expect(vial?.classes.toSorted()).toEqual(CLASSES.toSorted())
  const has = (row: { items: string[] }) => row.items.includes('poison-vial')
  expect(treasures.itemGroups.filter(has).map(({ id }) => id)).toEqual(['common'])
  expect(treasures.floorItems.filter(({ kinds }) => kinds.some(has)).map(({ id }) => id)).toEqual([
    'shallow',
    'middle',
  ])
})

test('REQ-271, 272: 敵の毒の値は、人間が決めた値と同じで、効かない種類は T-09 にある（Issue #131）', () => {
  expect(rules.foePoison).toEqual({
    ...{ damage: 1, turns: 10, resistPercentPerLevel: 5, maxResistPercent: 95 },
    immuneKinds: ['Undead', 'Enchanted'],
  })
  const kinds = monsters.kinds.map(({ id }) => id)
  for (const kind of rules.foePoison.immuneKinds) expect(kinds).toContain(kind)
})

test('T-05, T-13: 壊れたアイテムのほかは、どの品も店か宝箱で手に入る', () => {
  const found = new Set(treasures.itemGroups.flatMap((group) => group.items))
  const missing = items.items.filter(({ id, stock }) => stock === 0 && !found.has(id)).map(({ id }) => id)
  expect(missing).toEqual(['broken-item'])
  // 原典の不具合で、宝箱から出なくなっていた品
  for (const id of ['short-sword-plus-1', 'helm-plus-1', 'dial-potion']) expect(found.has(id), id).toBe(true)
})

test('T-09, REQ-246: ID が重複せず、後続と出現階の参照先があり、ボスとミミックのほかのどのモンスターも先頭か後続で現れる', () => {
  const ids = monsters.monsters.map(({ id }) => id)
  expect(new Set(ids).size).toBe(ids.length)
  const appearing = new Set(
    monsters.floors.flatMap(({ encounters }) => encounters.flatMap((e) => e.monsters)),
  )
  for (const { companion } of monsters.monsters) if (companion) appearing.add(companion.monster)
  const bosses = new Set(parts.goals.flatMap(({ boss }) => boss?.monster ?? []))
  // Legendary Black Beast of Arrrghhh 討伐の編成は、後続も含めて、ほかの編成と重ならない（INV-42）
  const special = new Set(monsters.beastTier.encounters.flatMap((e) => e.monsters))
  for (const { id, companion } of monsters.monsters)
    if (companion && id !== companion.monster)
      expect(special.has(companion.monster), id).toBe(special.has(id))
  expect([...special].filter((id) => bosses.has(id))).toEqual([])
  for (const { id, rank, boss } of parts.goals)
    if (boss && rank !== 'Retired' && rank !== 'BeastSlaying')
      expect(special.has(boss.minions.monster) || bosses.has(boss.minions.monster), id).toBe(false)
  const ordinary = monsters.floors.flatMap(({ encounters }) => encounters.flatMap((e) => e.monsters))
  expect(ordinary.filter((id) => special.has(id))).toEqual([])
  for (const id of special) appearing.add(id)
  const mimics = new Set(treasures.chests.flatMap(({ mimic }) => mimic ?? []))
  expect([...mimics]).toEqual(['mimic', 'greater-mimic'])
  expect([...appearing].sort()).toEqual(ids.filter((id) => !bosses.has(id) && !mimics.has(id)).sort())
  // 編成にもボスにも使わない文字（INV-13）
  expect(parts.goals.map(({ boss }) => boss?.letter)).not.toContain(treasures.mimic.letter)
})

test('T-09: 種類が全てそろい、T-05 の種類の名前がどれもある', () => {
  const kinds = monsters.kinds.map(({ id }) => id)
  expect(new Set(kinds).size).toBe(kinds.length)
  const used = [
    ...monsters.monsters.map(({ kind }) => kind),
    ...items.items.flatMap((item) => [...item.protectsFrom, ...item.doubleDamageTo]),
  ]
  expect(kinds).toEqual(expect.arrayContaining(used))
})

test('T-09: HP・ダメージ・数のダイスは、必ず1以上になる', () => {
  for (const { id, hp, attacks, count } of monsters.monsters) {
    for (const dice of [hp, count, ...attacks]) expect(dice.count + dice.bonus, id).toBeGreaterThanOrEqual(1)
  }
})

test('REQ-31: 出現階は原典の地下1〜10階で、確率の合計が 100%。グループと数の上限は深いほど減らない', () => {
  const { floors } = monsters
  expect(floors.map(({ id }) => id)).toEqual(Array.from({ length: 10 }, (_, i) => `b${i + 1}`))
  for (const { id, encounters } of floors) {
    expect(
      encounters.reduce((sum, { percent }) => sum + percent, 0),
      id,
    ).toBeCloseTo(100, 3)
  }
  // 範囲ごとの「確率 先頭のモンスター 数」。浅い階、途中の階、最も深い階を照合する
  const bands = (tier: string) =>
    floors
      .find(({ id }) => id === tier)
      ?.encounters.map((e) => `${e.percent} ${e.monsters[0] ?? ''} ${e.monsters.length}`)
  expect(bands('b1')).toEqual(['75 bubbly-slime 4', '18.75 orc 5', '6.25 undead-kobold 3'])
  expect(bands('b5')).toEqual([
    '65.3125 swordsman 10',
    '31.8281 lvl-5-mage 10',
    '2.69062 master-thief-a 10',
    '0.16875 nightstalker 10',
  ])
  expect(bands('b8')).toHaveLength(13)
  expect(bands('b10')).toEqual([
    '48.75 fire-giant 10',
    '12.1875 lvl-10-mage 10',
    '26.25 frost-giant 10',
    '6.5625 master-thief-c 10',
    '6.25 vampire 9',
  ])
  // 表は原典の番号順（弱い順）なので、平均の位置は深いほど後ろになる
  const order = new Map(monsters.monsters.map(({ id }, i) => [id, i]))
  const averages = floors.map(({ encounters }) =>
    encounters.reduce((sum, { percent, monsters: rows }) => {
      const places = rows.map((id) => order.get(id) ?? NaN)
      return sum + (percent * places.reduce((a, b) => a + b, 0)) / rows.length
    }, 0),
  )
  expect(averages).toEqual([...averages].sort((a, b) => a - b))
  expect(floors.map(({ maxGroups, maxCount }) => [maxGroups, maxCount])).toEqual([
    [2, 5],
    [3, 6],
    [4, 7],
    [4, 8],
    ...Array.from({ length: 6 }, () => [4, 9]),
  ])
})

test('T-09: 原典の値と同じ（特徴の違うモンスターを抜き出して照合）', () => {
  const byId = new Map<string, unknown>(monsters.monsters.map((m) => [m.id, m]))
  expect(byId.get('orc')).toMatchObject({
    name: 'オーク',
    unidentifiedName: '人間型の生き物',
    kind: 'Fighter',
    hp: { count: 1, sides: 4, bonus: 0 },
    ac: 10,
    attacks: [{ count: 1, sides: 4, bonus: 0 }],
    flees: true,
    resists: ['Fire'],
    sleepable: true,
    canBeFriendly: true,
    xp: 235,
    count: { count: 3, sides: 2, bonus: 0 },
    companion: { percent: 20, monster: 'kobold' },
  })
  expect(byId.get('vorpal-bunny')).toMatchObject({
    unidentifiedName: 'ウサギ',
    onHit: ['CriticalHit'],
    companion: { percent: 20, monster: 'capybara' },
  })
  expect(byId.get('vampire')).toMatchObject({
    kind: 'Undead',
    hp: { count: 11, sides: 8, bonus: 0 },
    ac: -1,
    attacks: [
      { count: 2, sides: 8, bonus: 0 },
      { count: 1, sides: 4, bonus: 0 },
      { count: 1, sides: 4, bonus: 0 },
    ],
    onHit: ['Paralyze'],
    drain: 2,
    mageSpells: 3,
    regeneration: 1,
    spellImmunity: 20,
    resists: ['Poison', 'LevelDrain', 'Petrify'],
    xp: 3330,
  })
  expect(byId.get('flack')).toMatchObject({ breath: 'Cold', canBeFriendly: false })
  // 原典で友好的にならない4種
  const bosses = new Set(parts.goals.flatMap(({ boss }) => boss?.monster ?? []))
  const special = monsters.beastTier.encounters.flatMap((e) => e.monsters)
  expect(new Set(monsters.monsters.filter((m) => !m.canBeFriendly).map(({ id }) => id))).toEqual(
    new Set([
      'bubbly-slime',
      'kobold',
      'bleeb',
      'flack',
      // 本作独自
      ...bosses,
      ...special,
      ...['mimic', 'greater-mimic'],
    ]),
  )
})

test('REQ-131: 種類ごとの友好的になる確率が、原典と同じ', () => {
  const percents = Object.fromEntries(monsters.kinds.map((k) => [k.id, k.friendlyPercent]))
  const { Fighter, Mage, Priest, Thief, Midget, Dragon, ...others } = percents
  expect([Fighter, Mage, Priest, Thief, Midget, Dragon]).toEqual([11, 6, 16, 4, 31, 26])
  expect(Object.values(others)).toEqual(Array.from({ length: 8 }, () => 1))
})

test('REQ-81: 透明なのは、正体の分からない霊の7体（Issue #65 の決定）', () => {
  expect(new Set(monsters.monsters.filter((m) => m.invisible).map(({ id }) => id))).toEqual(
    new Set([
      ...['shade', 'spirit', 'nightstalker', 'murphys-ghost'],
      ...['grave-mist', 'lifestealer', 'will-o-wisp'],
    ]),
  )
})

test('REQ-268: 遅い18種と速い13種（Issue #165 の決定。ミミックは #140、特別なモンスターは #185）', () => {
  const idsOf = (speed: string) =>
    new Set(monsters.monsters.filter((m) => m.speed === speed).map(({ id }) => id))
  expect(idsOf('Slow')).toEqual(
    new Set([
      ...['bubbly-slime', 'creeping-crud', 'gas-cloud', 'creeping-coin', 'zombie', 'undead-kobold'],
      ...['rotting-corpse', 'boring-beetle', 'giant-toad', 'dragon-zombie'],
      ...['earth-giant', 'fire-giant', 'frost-giant', 'poison-giant'],
      ...['mimic', 'greater-mimic', 'three-headed-knight', 'cave-hydra'],
    ]),
  )
  expect(idsOf('Fast')).toEqual(
    new Set([
      ...['coyote', 'attack-dog', 'killer-wolf', 'gaze-hound', 'werewolf', 'weretiger', 'vorpal-bunny'],
      ...['dragon-fly', 'wyvern', 'will-o-wisp', 'caerbannog-rabbit'],
      ...['vorpal-hare', 'legendary-black-beast'],
    ]),
  )
})

test('T-08: ID が重複せず、T-07 にあるか品だけの効果で、対象と効果と長さが対応する', () => {
  const ids = effects.spells.map(({ id }) => id)
  expect(new Set(ids).size).toBe(ids.length)
  const learnable = spells.spells.map(({ id }) => id)
  // T-07 にないものは、品だけの効果（REQ-261〜263, 269）
  expect(ids.filter((id) => !learnable.includes(id))).toEqual(['quicken', 'sharpen', 'envenom', 'unbind'])
  for (const { id, target, duration, effect, usableIn } of effects.spells) {
    if (effect.type === 'Lasting')
      expect(['ShortTurns', 'LongTurns', 'WholeExpedition'], id).toContain(duration)
    else
      expect(duration, id).toBe(
        ['ArmorClass', 'Haste', 'Quicken', 'Sharpen', 'Summon', 'Screen', 'Fizzle'].includes(effect.type)
          ? 'CombatOnly'
          : 'Instant',
      )
    // 地図の呪文は、階が対象で、キャンプだけで使う（REQ-95）
    if (effect.type === 'MapFloor') {
      expect({ target, usableIn }, id).toEqual({ target: 'Floor', usableIn: ['Camp'] })
      continue
    }
    // 施錠ドアを開ける呪文は、移動画面だけで使う（REQ-59）
    if (effect.type === 'Unlock') {
      expect({ target, usableIn }, id).toEqual({ target: 'Door', usableIn: ['Exploration'] })
      continue
    }
    // 宝箱の罠を見破る呪文も、移動画面だけで使う（REQ-215）
    if (effect.type === 'XRay') {
      expect({ target, usableIn }, id).toEqual({ target: 'Chest', usableIn: ['Exploration'] })
      continue
    }
    // 蘇生は、キャンプだけで使う（REQ-14）
    if (effect.type === 'Revive') {
      expect({ target, usableIn }, id).toEqual({ target: 'Ally', usableIn: ['Camp'] })
      continue
    }
    // 恩恵は、キャンプで1人に与える。若返っても、年齢が 0 を下回らない（REQ-231）
    if (effect.type === 'Boon') {
      expect({ target, usableIn }, id).toEqual({ target: 'Ally', usableIn: ['Camp'] })
      const { years, minYears } = effect.youth ?? {}
      expect(minYears, id).toBeGreaterThan(
        (years?.count ?? NaN) * (years?.sides ?? NaN) + (years?.bonus ?? NaN),
      )
      continue
    }
    // 抜ける呪文は、パーティを移す（REQ-98, 138）
    if (effect.type === 'Relocate') {
      expect(target, id).toBe('Party')
      expect(usableIn, id).not.toContain('Exploration')
      continue
    }
    // 召喚は、戦闘だけで使う（REQ-100）
    if (effect.type === 'Summon') {
      expect({ target, usableIn }, id).toEqual({ target: 'Party', usableIn: ['Combat'] })
      continue
    }
    // 願いは、戦闘だけで使う。相手のグループは、選んだ願いで決まる（REQ-232〜235）
    if (effect.type === 'Wish') {
      expect({ target, usableIn }, id).toEqual({ target: 'Party', usableIn: ['Combat'] })
      continue
    }
    // 呪いを解くのは、キャンプで1人に（REQ-263）
    if (effect.type === 'Unbind') {
      expect({ target, usableIn }, id).toEqual({ target: 'Ally', usableIn: ['Camp'] })
      continue
    }
    // 毒の瓶は、キャンプで仲間の武器に塗るか、移動画面で敵に投げる（REQ-269, 271）
    if (effect.type === 'Envenom') {
      expect({ target, usableIn }, id).toEqual({ target: 'Ally', usableIn: ['Camp', 'Exploration'] })
      continue
    }
    const isAid = ['Caster', 'Ally', 'Party'].includes(target)
    if (['Heal', 'Lasting', 'Haste', 'Quicken', 'Sharpen', 'Screen', 'Dissolve'].includes(effect.type))
      expect(isAid, id).toBe(true)
    else if (effect.type === 'ArmorClass') expect((effect.change ?? 0) < 0, id).toBe(isAid)
    else expect(isAid, id).toBe(false)
    // 敵にかける呪文は、キャンプでは使えない
    if (!isAid) expect(usableIn, id).not.toContain('Camp')
  }
})

test('REQ-230: 光線の数は一覧の数を超えず、敵が唱える値を持たない', () => {
  const rows = effects.spells.filter(({ effect }) => effect.type === 'Rays')
  expect(rows.map(({ id }) => id)).toEqual(['vaskyre', 'mawxiwtz'])
  for (const { effect } of rows) {
    const rays = effect.rays ?? []
    expect(effect.count).toBeLessThanOrEqual(rays.length)
    for (const ray of rays) if (ray.type === 'Inflict') expect(ray.memberResist).toBeNull()
  }
})

test('REQ-102: 品が起こす呪文は、全て T-08 にある', () => {
  // 願いの代償（レベル）を、品で払う決まりはない
  const known = effects.spells.flatMap(({ id, effect }) => (effect.type === 'Wish' ? [] : [id]))
  expect(items.items.flatMap(({ spell }) => (spell && !known.includes(spell) ? [spell] : []))).toEqual([])
})

test('REQ-94: T-08 の続く効果の長さは、要求の「短ターン」「長ターン」「冒険中」と一致する', async () => {
  const request = await readFile('docs/request.md', 'utf8')
  const marks = { 短ターン: 'ShortTurns', 長ターン: 'LongTurns', 冒険中: 'WholeExpedition' }
  const asked = Object.entries(marks).flatMap(([mark, duration]) =>
    [...request.matchAll(new RegExp(`^ {2}- ([A-Z]+)\\s*\\n(?: {4}.*\\n)*? {4}- ${mark}有効`, 'gm'))].map(
      ([, name]): [string, string] => [name?.toLowerCase() ?? '', duration],
    ),
  )
  const lasting = effects.spells.filter(({ effect }) => effect.type === 'Lasting')
  expect(asked.length).toBeGreaterThan(5)
  expect(Object.fromEntries(lasting.map(({ id, duration }) => [id, duration]))).toEqual(
    Object.fromEntries(asked),
  )
})

test('T-08: 移動画面で使える敵への呪文は、要求で「射程あり」のものと一致する', async () => {
  const lines = (await readFile('docs/request.md', 'utf8')).split('\n')
  const ranged = lines.flatMap((line, i) => {
    const name = /^ {2}- ([A-Z]+)\s*$/.exec(line)?.[1]
    const end = lines.findIndex((other, j) => j > i && !other.startsWith('    '))
    return name && lines.slice(i, end).some((note) => note.includes('射程あり'))
      ? [name.toLowerCase().replace('mabaliko', 'mabariko')]
      : []
  })
  for (const { id, target, usableIn } of effects.spells) {
    const isAtFoes = ['Foe', 'FoeGroup', 'AllFoes'].includes(target)
    if (isAtFoes || target === 'Door' || target === 'Chest')
      expect(usableIn.includes('Exploration'), id).toBe(ranged.includes(id))
  }
})

test('REQ-66, 67: T-08 の移動画面での対象は、KATINO のほかは戦闘と同じ。「範囲あり」は要求と一致する', async () => {
  const request = await readFile('docs/request.md', 'utf8')
  const areas = [...request.matchAll(/^ {2}- ([A-Z]+)\s*\n(?: {4}.*\n)*? {4}- 範囲あり/gm)].map(([, name]) =>
    name?.toLowerCase(),
  )
  expect(areas).toContain('makanito')
  for (const { id, target, usableIn, field } of effects.spells) {
    // ドアと宝箱への呪文は、敵にかけない
    const isAtThing = target === 'Door' || target === 'Chest'
    expect(field !== null, id).toBe(usableIn.includes('Exploration') && !isAtThing)
    if (!field) continue
    // 眠らせてやり過ごせるように、組の全体に効く（Issue #88 の決定）
    // 毒の瓶だけは、味方の武器に塗ることも、敵に投げることもできる
    const inCombat = id === 'envenom' ? 'Foe' : target
    expect(field.target, id).toBe(id === 'katino' ? 'AllFoes' : inCombat)
    expect(field.area, id).toBe(areas.includes(id))
  }
})

test('T-12: 敵の呪文が T-08 にあり、敵が唱えられる', () => {
  const rows = new Map(effects.spells.map((row) => [row.id, row]))
  for (const { barrier } of combat.foeSpells.mage)
    if (barrier) expect(['Screen', 'Fizzle']).toContain(rows.get(barrier)?.effect.type)
  for (const { favored, other } of [...combat.foeSpells.mage, ...combat.foeSpells.priest]) {
    for (const id of [favored, other]) {
      const effect = rows.get(id)?.effect
      expect(['Damage', 'LeaveHp', 'ArmorClass', 'Inflict'], id).toContain(effect?.type)
      if (effect?.type === 'Inflict') expect(effect.memberResist, id).not.toBeNull()
    }
  }
})

test('REQ-146: 呪文への耐性は PRIEST > LORD = MAGE > BISHOP = SAMURAI = NINJA >> FIGHTER = THIEF', () => {
  const { classes } = abilities.spellResistance
  expect(classes.map(({ id }) => id)).toEqual(CLASSES)
  const percent = (id: string) => classes.find((row) => row.id === id)?.basePercent ?? NaN
  expect(percent('Priest')).toBeGreaterThan(percent('Lord'))
  expect(percent('Lord')).toBe(percent('Mage'))
  expect(percent('Mage')).toBeGreaterThan(percent('Bishop'))
  expect([percent('Samurai'), percent('Ninja')]).toEqual([percent('Bishop'), percent('Bishop')])
  expect(percent('Fighter')).toBe(percent('Thief'))
  expect(percent('Bishop') - percent('Fighter')).toBeGreaterThan(percent('Priest') - percent('Bishop'))
})

test('REQ-148, 149: 退魔のクラスの差が、戦闘の解呪を使えるようになるレベルの差と同じ', () => {
  expect(priesthood.repel.classes).toEqual(
    combat.dispel.classes.map(({ id, minLevel }) => ({ id, levelPenalty: minLevel - 1 })),
  )
})
