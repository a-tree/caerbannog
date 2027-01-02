/** docs/books/ の本に載せる表を、データ表から作る。数値を本に手で写すと、調整したときにずれるため */
import { xpToReach } from '../src/domain/level.ts'
import { ATTRIBUTES } from '../src/domain/roster.ts'
import { rowOf, type Tables } from '../src/domain/tables.ts'
import type { Rules } from '../src/generated/rules.ts'
import type { ResistanceCategory } from '../src/generated/t03-class-abilities.ts'
import { SYMBOLS } from '../src/ui/help.ts'
import { ALIGNMENTS, ATTRIBUTE_NAMES } from '../src/ui/labels.ts'
import { MONSTER_NOTES } from './monsterNotes.ts'

export interface BookData {
  readonly rules: Rules
  readonly tables: Pick<
    Tables,
    | 'races'
    | 'classRequirements'
    | 'classAbilities'
    | 'combat'
    | 'experience'
    | 'exploration'
    | 'items'
    | 'monsters'
    | 'scenarioParts'
    | 'spellLearning'
    | 'spells'
    | 'townServices'
    | 'traps'
    | 'treasures'
  >
}
type Table = (data: BookData) => string
type Cell = string | number

/** 経験値の表に載せる、最も高いレベル。この次からは、1レベルごとの値が同じ */
const LAST_LEVEL = 13

/** 使われていない「杖」の区分は載せない（docs/design/data-tables.md） */
const DANGERS: readonly (readonly [ResistanceCategory, string])[] = [
  ['Poison', '毒・麻痺・首切り'],
  ['Petrify', '石化'],
  ['Breath', 'ブレス・ガス'],
  ['Silence', '呪文使いを狙う罠'],
]

const SCHOOLS = { Mage: '魔法使い', Priest: '僧侶' } as const

/** 何も決めなければ、最初の列は左に、ほかは中央に揃える */
function markdown(
  header: readonly string[],
  rows: readonly (readonly Cell[])[],
  aligns: readonly ('left' | 'center')[] = header.map((_, i) => (i === 0 ? 'left' : 'center')),
): string {
  const line = (cells: readonly Cell[]) => `| ${cells.join(' | ')} |`
  return [
    line(header),
    line(aligns.map((align) => (align === 'left' ? '---' : ':-:'))),
    ...rows.map(line),
  ].join('\n')
}

const stars = (count: number): string => (count === 0 ? '—' : '★'.repeat(count))
const comma = (value: number): string => value.toLocaleString('en-US')

/** かわしやすさ。修正の大きさを、3段階にする */
const guard = (bonus: number | undefined): string =>
  bonus === undefined || bonus <= 0 ? '—' : bonus >= 3 ? '◎' : '○'

const races: Table = ({ tables: { races, classAbilities } }) =>
  markdown(
    ['種族', ...ATTRIBUTES.map((key) => ATTRIBUTE_NAMES[key]), 'かわすのが得意なもの'],
    races.races.map(({ id, name, attributes }) => {
      const good = DANGERS.filter(([category]) =>
        rowOf(classAbilities.resistance.categories, category).races.some((race) => race.id === id),
      )
      return [
        name,
        ...ATTRIBUTES.map((key) => attributes[key]),
        good.map(([, label]) => label).join('、') || '—',
      ]
    }),
  )

const generations: Table = ({ tables: { races } }) => {
  const yearsOf = (weeks: number) => Math.floor(weeks / races.aging.weeksPerYear)
  return markdown(
    ['年代', '始めるときの年齢', '加わるボーナス点'],
    races.generations.map(({ name, bonus, startWeeks: { count, sides, bonus: base } }) => [
      name,
      `${yearsOf(count + base)}〜${yearsOf(count * sides + base)}歳`,
      bonus === 0 ? '—' : `+${bonus}`,
    ]),
  )
}

const requirements: Table = ({ tables: { classRequirements } }) =>
  markdown(
    ['職業', ...ATTRIBUTES.map((key) => ATTRIBUTE_NAMES[key]), '属性'],
    classRequirements.classes.map(({ name, minimum, alignments }) => [
      name,
      ...ATTRIBUTES.map((key) => minimum[key] || '—'),
      alignments.map((one) => ALIGNMENTS[one]).join('・'),
    ]),
  )

/** 種族の初めの能力値から、職業の条件に届くまでのボーナス点 */
const neededPoints: Table = ({ tables: { races, classRequirements } }) =>
  markdown(
    ['職業', ...races.races.map(({ name }) => name)],
    classRequirements.classes.map(({ name, minimum }) => [
      name,
      ...races.races.map(({ attributes }) =>
        ATTRIBUTES.reduce((sum, key) => sum + Math.max(0, minimum[key] - attributes[key]), 0),
      ),
    ]),
  )

const fighting: Table = ({ tables: { classRequirements, classAbilities } }) => {
  const quickest = Math.min(...classAbilities.classes.map(({ hitLevelDivisor }) => hitLevelDivisor))
  return markdown(
    ['職業', '初めの HP', '1レベルごとの HP', '攻撃の回数', '武器の扱い', '弓と石弓', '投げる'],
    classRequirements.classes.map(({ id, name }) => {
      const job = rowOf(classAbilities.classes, id)
      const { attacksBase: base, attacksLevelDivisor: every, bowHit, throwDamagePercent: thrown } = job
      return [
        name,
        job.initialHp,
        `1〜${job.hpDie}`,
        every === null ? `${base}回` : `${base}回から、レベル${every}ごとに +1`,
        job.hitLevelDivisor === quickest ? '◎' : '△',
        bowHit > 0 ? '◎' : bowHit < 0 ? '△' : '○',
        thrown > 100 ? '◎◎' : thrown === 100 ? '◎' : thrown > 50 ? '○' : '△',
      ]
    }),
  )
}

const classGuards: Table = ({ tables: { classRequirements, classAbilities } }) => {
  const { resistance, spellResistance } = classAbilities
  const bases = [...new Set(spellResistance.classes.map(({ basePercent }) => basePercent))].sort(
    (a, b) => a - b,
  )
  return markdown(
    ['職業', ...DANGERS.map(([, label]) => label), '敵の呪文'],
    classRequirements.classes.map(({ id, name }) => [
      name,
      ...DANGERS.map(([category]) =>
        guard(rowOf(resistance.categories, category).classes.find((row) => row.id === id)?.bonus),
      ),
      stars(bases.indexOf(rowOf(spellResistance.classes, id).basePercent) + 1),
    ]),
  )
}

/** それぞれの呪文レベルを、初めて覚えるレベル */
const spellGrowth: Table = ({ tables: { classRequirements, spellLearning } }) => {
  const levels = [...new Set(spellLearning.spells.map(({ level }) => level))].sort((a, b) => a - b)
  return markdown(
    ['職業', '呪文', ...levels.map((level) => `LV${level}`)],
    spellLearning.growth.map(({ class: id, school, levelOffset, levelStep }) => [
      rowOf(classRequirements.classes, id).name,
      SCHOOLS[school],
      ...levels.map((level) => levelOffset + (level - 1) * levelStep + 1),
    ]),
  )
}

const experience: Table = ({ rules, tables }) => {
  const { classes } = tables.classRequirements
  const reach = (level: number) =>
    classes.map(({ id }) => xpToReach({ class: id, level }, { rules, tables: tables as Tables }))
  const last = reach(LAST_LEVEL)
  return markdown(
    ['レベル', ...classes.map(({ name }) => name)],
    [
      ...Array.from({ length: LAST_LEVEL - 1 }, (_, i) => [i + 2, ...reach(i + 2).map(comma)]),
      ['その後、1つごとに', ...reach(LAST_LEVEL + 1).map((total, i) => `+${comma(total - (last[i] ?? 0))}`)],
    ],
  )
}

const aging: Table = ({ tables }) => {
  const { ages } = tables.experience.attributeChange
  return markdown(
    ['年齢', '上がりやすさ', '下がりやすさ'],
    ages.map(({ fromYears, gain, loss }, i) => [
      i === 0
        ? `${ages[1]?.fromYears ?? 0}歳になるまで`
        : `${fromYears}代${i === ages.length - 1 ? '以上' : ''}`,
      stars(Math.round(gain / 16)),
      stars(Math.ceil(loss / 5)),
    ]),
  )
}

/** 範囲。同じなら1つだけ書く */
const span = (min: Cell, max: Cell): string => (min === max ? `${min}` : `${min}〜${max}`)

const minorCommissions: Table = ({ rules }) =>
  markdown(
    ['目安のレベル', '洞窟の深さ', '報酬のお金', '報酬の品'],
    rules.guild.minor.map(({ recommendedLevel, floors, gold, minItems, maxItems }) => [
      recommendedLevel,
      `${span(floors.min, floors.max)}階`,
      `${span(comma(gold.min * gold.unit), comma(gold.max * gold.unit))} G`,
      `${span(minItems, maxItems)}個`,
    ]),
  )

/** 品を装備したときの AC の変化。AC は小さいほど良いので、守りの固い品は負になる */
const acChangeOf = ({ ac }: { readonly ac: number }): string =>
  ac < 0 ? `+${-ac}` : ac === 0 ? '0' : `-${ac}`

/** 「最初の買い物」に載せる値段の上限。作ったばかりの6人で買える品だけにする */
const FIRST_PRICE = 100
const SLOTS: Readonly<Record<string, string>> = { Weapon: '武器', Armor: '鎧', Shield: '盾', Helmet: '兜' }

const firstShopping: Table = ({ tables: { items, classRequirements } }) =>
  markdown(
    ['品', '値段', '種類', '強さ', '後列から', '装備できる職業'],
    items.items
      .filter(({ slot, stock, price }) => slot !== null && stock === null && price <= FIRST_PRICE)
      .map(({ name, price, slot, damage, ac, range, classes }) => {
        const kind = SLOTS[slot ?? '']
        if (kind === undefined) throw new Error(`${name}: 種類の名前がありません`)
        return [
          name,
          `${price} G`,
          kind,
          damage
            ? `ダメージ ${span(damage.count + damage.bonus, damage.count * damage.sides + damage.bonus)}`
            : `AC ${acChangeOf({ ac })}`,
          damage ? (range && range.back > 0 ? '届く' : '届かない') : '—',
          classes.length === classRequirements.classes.length
            ? '誰でも'
            : classRequirements.classes
                .filter(({ id }) => classes.includes(id))
                .map((row) => row.name)
                .join('・'),
        ]
      }),
  )

const TREATED: Readonly<Record<string, string>> = {
  Paralyzed: '麻痺',
  Petrified: '石化',
  Dead: '死亡',
  Ashes: '灰',
}
/** 蘇生の成功率を示す、生命力の例 */
const VITALITIES = [6, 10, 14, 18]

const temple: Table = ({ tables: { townServices } }) =>
  markdown(
    ['状態', 'レベル1ごとの料金', ...VITALITIES.map((value) => `生命力 ${value}`)],
    townServices.temple.map(({ id, costPerLevel, success }) => [
      TREATED[id] ?? id,
      `${costPerLevel} G`,
      ...VITALITIES.map((value) =>
        success ? `${Math.min(100, success.base + success.perVitality * value)}%` : '必ず治る',
      ),
    ]),
  )

const rooms: Table = ({ tables: { townServices } }) =>
  markdown(
    ['部屋', '1週の料金', '1週に回復する HP', '年'],
    townServices.rooms.map(({ name, cost, hp, ageWeeks }) => [
      name,
      cost === 0 ? '無料' : `${cost} G`,
      hp === 0 ? '回復しない' : hp,
      ageWeeks === 0 ? '取らない' : '泊まった分だけ取る',
    ]),
  )

/** `|` は、表の区切りと間違えないように逃がす */
const symbols: Table = () =>
  markdown(
    ['記号', '意味'],
    SYMBOLS.map(({ symbols: marks, text }) => [
      marks === ' '
        ? '（空白）'
        : Array.from(marks)
            .map((mark) => `\`${mark === '|' ? '\\|' : mark}\``)
            .join(' '),
      marks === '@' ? 'あなたたちのパーティ' : text,
    ]),
    ['left', 'left'],
  )

/** 効き方の例を示すレベルと素早さ */
const SAMPLE_LEVELS = [1, 7, 13]
const SAMPLE_AGILITY = 15

const scouting: Table = ({ rules, tables: { exploration, classRequirements } }) => {
  const { classes, disarming } = exploration
  const experts = classes.filter(({ unlock }) => unlock !== null)
  const [other, ...rest] = classes.filter(({ unlock }) => unlock === null)
  if (!other) throw new Error('盗賊と忍者のほかの職業がありません')
  const skillOf = ({ id: _id, sources: _sources, ...skill }: typeof other) => JSON.stringify(skill)
  if (rest.some((row) => skillOf(row) !== skillOf(other))) {
    throw new Error('ほかの職業の探索の力が同じではないので、1行にまとめられません')
  }
  const percent = (value: number) => `${Math.min(rules.exploration.maxPercent, Math.round(value))}%`
  const growth = (valueAt: (level: number) => number) => SAMPLE_LEVELS.map((level) => percent(valueAt(level)))
  const rows = [...experts, other].map((row) => {
    const { sight, search, unlock, disarm, inspect } = row
    const reach = (level: number) =>
      1 + (search.levelsPerRange === null ? 0 : Math.floor(level / search.levelsPerRange))
    return [
      `${sight}マス`,
      [...new Set(SAMPLE_LEVELS.map(reach))].join(' → ') + 'マス',
      [...new Set(growth((level) => search.percent + search.perLevel * level))].join(' → '),
      unlock === null ? '—' : growth((level) => unlock.percent + unlock.perLevel * level).join(' → '),
      growth((level) => (100 * Math.max(0, level - 1 + disarm)) / disarming.die).join(' → '),
      percent(SAMPLE_AGILITY * inspect),
    ]
  })
  return markdown(
    ['できること', ...experts.map(({ id }) => rowOf(classRequirements.classes, id).name), 'ほかの職業'],
    [
      '暗い所で見える広さ',
      '罠と隠しドアを探す広さ',
      '罠と隠しドアを見つける',
      '鍵を開ける',
      '罠を外す（1階）',
      '宝箱の罠を見破る',
    ].map((label, i) => [label, ...rows.map((row) => row[i] ?? '')]),
  )
}

const fieldRange: Table = ({ rules: { range } }) =>
  markdown(
    ['攻撃', '届く距離'],
    [
      ['武器を投げる', `${range.throwing}マス`],
      ['弓と石弓', `${range.shooting}マス`],
      ...[...SAMPLE_LEVELS, 20].map((level) => [
        `呪文や巻物（使う者がレベル ${level}）`,
        `${range.spellBase + Math.floor(level / range.spellLevelDivisor)}マス`,
      ]),
    ],
  )

const FLOOR_TRAPS: Readonly<Record<string, string>> = {
  pit: '下の階へ落ちます。けがはしませんが、帰り道が分からなくなります',
  'shallow-pit': '全員が、それぞれ素早さで避けます。落ちるとけがをします',
  arrow: '誰か1人を狙います。守りが固いほど当たりません',
  'poison-arrow': '矢の罠と同じですが、当たると毒にもかかることがあります',
  'sleeping-gas': '吸った者が眠ります。眠っている間は動けません',
  'bear-trap': 'しばらく、その場から動けません',
  teleporter: '同じ階の、どこか別の場所へ飛ばされます',
}
const CHEST_TRAPS: Readonly<Record<string, readonly [string, string]>> = {
  'poison-needle': ['触った1人', '毒にかかります'],
  'gas-bomb': ['全員', '吸った者が毒にかかります'],
  'crossbow-bolt': ['触った1人', 'けがをします。深い階ほど、命に関わります'],
  'exploding-box': ['全員', 'けがをします'],
  splinters: ['全員', 'けがをします。当たりやすい代わりに、傷は浅めです'],
  blades: ['全員', 'けがをします。当たりにくい代わりに、傷は深めです'],
  stunner: ['触った1人', '麻痺します'],
  'teleporting-chest': ['全員', '同じ階の、どこか別の場所へ飛ばされます'],
  'anti-mage': ['魔法使いと侍', '麻痺します。魔法使いは、石化することもあります'],
  'anti-priest': ['僧侶と司教', '麻痺します。僧侶は、石化することもあります'],
  alarm: ['—', '近くの敵が全て目を覚まし、襲いに来ます'],
}
/** 説明のない行があれば、データが増えたのに本を直していない */
function described<T>(texts: Readonly<Record<string, T>>, { id, name }: { id: string; name: string }): T {
  const text = texts[id]
  if (text === undefined) throw new Error(`${name}: 説明がありません`)
  return text
}

const floorTraps: Table = ({ tables: { traps } }) =>
  markdown(
    ['罠', '起きること'],
    traps.floorTraps.map((row) => [row.name, described(FLOOR_TRAPS, row)]),
    ['left', 'left'],
  )

const chestTraps: Table = ({ tables: { traps } }) =>
  markdown(
    ['罠', '狙われる者', '起きること'],
    traps.chestTraps.map((row) => [row.name, ...described(CHEST_TRAPS, row)]),
    ['left', 'left', 'left'],
  )

/** 探索を助ける呪文。攻撃と治療の呪文は、第6章で扱う */
const SCOUTING_SPELLS = [
  ...['milwa', 'lomilwa', 'dumapic', 'calific', 'litofeit', 'desto', 'calfo'],
  ...['sopic', 'masopic', 'basopic', 'latumapic', 'maporfic', 'loktofeit', 'malor'],
]
const scoutingSpells: Table = ({ tables: { spellLearning, spells } }) =>
  markdown(
    ['呪文', '系統', 'LV', '効果'],
    SCOUTING_SPELLS.map((id) => {
      const { name, school, level } = rowOf(spellLearning.spells, id)
      return [name, SCHOOLS[school], level, rowOf(spells.spells, id).summary]
    }),
    ['left', 'center', 'center', 'left'],
  )

/** 武器の種類ごとの、前列と後列から届くグループの数。例は、店に並ぶ武器から挙げる */
const weaponReach: Table = ({ tables: { items } }) => {
  const kinds = new Map<string, { front: number; back: number; names: string[] }>()
  for (const { name, damage, range, stock } of items.items) {
    if (!damage || !range || stock === 0) continue
    const key = `${range.front}-${range.back}`
    const kind = kinds.get(key) ?? { front: range.front, back: range.back, names: [] }
    if (!kind.names.includes(name)) kind.names.push(name)
    kinds.set(key, kind)
  }
  const groups = (count: number) => (count === 0 ? '届かない' : `${count}番目まで`)
  return markdown(
    ['武器の例', '前列から', '後列から'],
    [...kinds.values()]
      .sort((a, b) => a.front - b.front || a.back - b.back)
      .map(({ names, front, back }) => [names.slice(0, 5).join('、'), groups(front), groups(back)]),
  )
}

/** 素早さが例の値の者が、自分と同じレベルの敵から隠れる割合と、バックスタブの威力 */
const sneaking: Table = ({ tables: { combat, classRequirements } }) => {
  const { hiding, backstab } = combat
  const chance = (level: number, bonus: number) => {
    const percent =
      hiding.basePercent +
      (hiding.percentPerLevel - hiding.percentPerFoeLevel) * level +
      hiding.percentPerAgility * (SAMPLE_AGILITY - hiding.agilityBase) +
      bonus
    return `${Math.min(hiding.maxPercent, Math.max(hiding.minPercent, percent))}%`
  }
  return markdown(
    ['職業', ...SAMPLE_LEVELS.map((level) => `隠れる（レベル ${level}）`), 'バックスタブ'],
    hiding.classes.map(({ id, bonusPercent }) => [
      classRequirements.classes.find((row) => row.id === id)?.name ?? id,
      ...SAMPLE_LEVELS.map((level) => chance(level, bonusPercent)),
      `ダメージ${rowOf(backstab.classes, id).damageMultiplier}倍`,
    ]),
  )
}

const PLACES = { Combat: '戦闘', Exploration: '移動中', Camp: 'キャンプ' } as const
const SPELL_LEVELS = [1, 2, 3, 4, 5, 6, 7]

/** 1つの系統の、1つの呪文レベルの一覧。覚えられない呪文は載せない（最後に知る楽しみのため） */
const spellList =
  (school: keyof typeof SCHOOLS, level: number): Table =>
  ({ tables: { spellLearning, spells } }) =>
    markdown(
      ['呪文', '使える場面', '効果'],
      spellLearning.spells
        .filter((row) => row.school === school && row.level === level && row.learnable)
        .map(({ id, name }) => {
          const { usableIn, summary } = rowOf(spells.spells, id)
          return [name, usableIn.map((place) => PLACES[place]).join('・'), summary]
        }),
      ['left', 'left', 'left'],
    )

/** `mage-1`〜`mage-7` と `priest-1`〜`priest-7` */
const SPELL_LISTS: Readonly<Record<string, Table>> = Object.fromEntries(
  (['Mage', 'Priest'] as const).flatMap((school) =>
    SPELL_LEVELS.map((level) => [`${school.toLowerCase()}-${level}`, spellList(school, level)]),
  ),
)

type Item = BookData['tables']['items']['items'][number]
type Kind = Item['doubleDamageTo'][number]

const KIND_NAMES: Readonly<Partial<Record<Kind, string>>> = {
  Mage: '魔法使い',
  Giant: '巨人',
  Mythical: '幻獣',
  Dragon: '竜',
  Were: '獣人',
  Undead: 'アンデッド',
  Demon: '悪魔',
  Insect: '虫',
  Enchanted: '魔法の生き物',
}
const kindNames = (kinds: readonly Kind[]): string =>
  kinds
    .map((kind) => {
      const name = KIND_NAMES[kind]
      if (name === undefined) throw new Error(`${kind}: 種類の名前がありません`)
      return name
    })
    .join('と')

const RESISTS: Readonly<Partial<Record<Item['resists'][number], string>>> = {
  Poison: '毒にかからない',
  LevelDrain: 'レベルを下げられない',
  Fire: '炎に強くなる',
}
const SHORT_CLASSES = {
  Fighter: '戦',
  Mage: '魔',
  Priest: '僧',
  Thief: '盗',
  Bishop: '司',
  Samurai: '侍',
  Lord: '君',
  Ninja: '忍',
} as const

const wearers = ({ classes }: Item, { tables }: BookData): string =>
  classes.length === tables.classRequirements.classes.length
    ? '誰でも'
    : classes.map((id) => SHORT_CLASSES[id]).join('')
const stockMark = ({ stock }: Item): string => (stock === null ? '◎' : stock > 0 ? '○' : '—')
const priceOf = ({ price }: Item): string => `${comma(price)} G`
const damageOf = ({ damage }: Item): string =>
  damage ? span(damage.count + damage.bonus, damage.count * damage.sides + damage.bonus) : '—'

/** 使った後の品 */
function afterUse({ breaks, kind }: Item, { tables }: BookData): string {
  if (!breaks) return kind === 'Potion' ? 'なくなる' : '何度でも使える'
  const { chance, becomes } = breaks
  const turned =
    becomes === 'broken-item' ? '壊れる' : `普通の${rowOf(tables.items.items, becomes).name}になる`
  return chance === 100 ? turned : `${chance}% で${turned}`
}

/** 持ち味。秘めた力は、何が起きるかを明かさない */
function traitsOf(item: Item, data: BookData): string {
  const { slot, ammo, throwing, criticalHit, doubleDamageTo, protectsFrom, resists, regeneration } = item
  const spell =
    item.spell === null ? undefined : data.tables.spellLearning.spells.find(({ id }) => id === item.spell)
  const traits = [
    ...(item.alignment === null ? [] : [`${ALIGNMENTS[item.alignment]}の者だけ`]),
    ...(ammo === null ? [] : [`${rowOf(data.tables.items.items, ammo).name}が要る`]),
    ...(throwing === null ? [] : [throwing === 'Returns' ? '投げても手元に戻る' : '投げられる']),
    ...(slot === 'Weapon' && item.ac !== 0 ? [`AC ${acChangeOf(item)}`] : []),
    ...(criticalHit ? ['首をはねることがある'] : []),
    ...(doubleDamageTo.length > 0 ? [`${kindNames(doubleDamageTo)}に2倍のダメージ`] : []),
    ...(protectsFrom.length > 0 ? [`${kindNames(protectsFrom)}の打撃を防ぐことがある`] : []),
    ...resists.map((element) => {
      const text = RESISTS[element]
      if (text === undefined) throw new Error(`${element}: 防ぐものの説明がありません`)
      return text
    }),
    ...(regeneration > 0 ? ['HP が少しずつ戻る'] : []),
    ...(spell ? [`使うと ${spell.name}（${afterUse(item, data)}）`] : []),
    ...(item.invoke === null ? [] : ['秘めた力がある']),
  ]
  return traits.join('。') || '—'
}

/** 呪われた品は、本物と並べて別の表に載せる */
const sound = ({ tables }: BookData): readonly Item[] => tables.items.items.filter(({ cursed }) => !cursed)
const byPrice = (items: readonly Item[]): Item[] => items.toSorted((a, b) => a.price - b.price)

const weaponList =
  (fits: (range: NonNullable<Item['range']>) => boolean): Table =>
  (data) =>
    markdown(
      ['品', '値段', '店', 'ダメージ', '命中', '回数', '職業', '持ち味'],
      byPrice(
        sound(data).filter(({ slot, range }) => slot === 'Weapon' && range !== null && fits(range)),
      ).map((item) => [
        item.name,
        priceOf(item),
        stockMark(item),
        damageOf(item),
        item.hit > 0 ? `+${item.hit}` : item.hit,
        item.attacks > 1 ? `${item.attacks}回` : '—',
        wearers(item, data),
        traitsOf(item, data),
      ]),
      ['left', 'center', 'center', 'center', 'center', 'center', 'center', 'left'],
    )

const armorList =
  (...slots: readonly Item['slot'][]): Table =>
  (data) =>
    markdown(
      ['品', '値段', '店', 'AC', '職業', '持ち味'],
      byPrice(sound(data).filter(({ slot }) => slots.includes(slot))).map((item) => [
        item.name,
        priceOf(item),
        stockMark(item),
        acChangeOf(item),
        wearers(item, data),
        traitsOf(item, data),
      ]),
      ['left', 'center', 'center', 'center', 'center', 'left'],
    )

const accessories: Table = (data) =>
  markdown(
    ['品', '値段', '店', '職業', '持ち味'],
    byPrice(sound(data).filter(({ slot }) => slot === 'Accessory')).map((item) => [
      item.name,
      priceOf(item),
      stockMark(item),
      wearers(item, data),
      traitsOf(item, data),
    ]),
    ['left', 'center', 'center', 'center', 'left'],
  )

const consumables =
  (kind: Item['kind']): Table =>
  (data) =>
    markdown(
      ['品', '値段', '店', '使える場面', '効果', '使った後'],
      byPrice(sound(data).filter((item) => item.kind === kind)).map((item) => {
        if (item.spell === null) throw new Error(`${item.name}: 使ったときの効果がありません`)
        const { usableIn, summary } = rowOf(data.tables.spells.spells, item.spell)
        return [
          item.name,
          priceOf(item),
          stockMark(item),
          usableIn.map((place) => PLACES[place]).join('・'),
          summary,
          afterUse(item, data),
        ]
      }),
      ['left', 'center', 'center', 'left', 'left', 'center'],
    )

/** 本物と同じ名前の、呪われた品 */
const fakes: Table = ({ tables: { items } }) => {
  const powerOf = (item: Item): string =>
    [
      ...(item.damage ? [`ダメージ ${damageOf(item)}`, `命中 ${item.hit > 0 ? '+' : ''}${item.hit}`] : []),
      ...(item.damage && item.attacks > 1 ? [`${item.attacks}回`] : []),
      ...(item.slot === 'Weapon' || item.slot === 'Accessory' ? [] : [`AC ${acChangeOf(item)}`]),
      ...(item.regeneration === 0 ? [] : [`HP が少しずつ${item.regeneration > 0 ? '戻る' : '減る'}`]),
    ].join('、')
  return markdown(
    ['品', '本物', '呪われた偽物'],
    items.items
      .filter(({ cursed }) => cursed)
      .map((item) => {
        if (item.looksLike === null) throw new Error(`${item.id}: 似ている本物がありません`)
        return [item.name, powerOf(rowOf(items.items, item.looksLike)), powerOf(item)]
      }),
  )
}

/** AC の見本にする身なり */
const OUTFITS: readonly (readonly string[])[] = [
  ['robes'],
  ['leather-armor', 'small-shield'],
  ['chain-mail', 'large-shield'],
  ['plate-mail', 'large-shield', 'helm'],
  ['plate-mail-plus-1', 'shield-plus-1', 'helm', 'copper-gloves'],
]
const outfits: Table = ({ tables: { items, classAbilities } }) =>
  markdown(
    ['身なり', 'AC'],
    [
      ['何も身に着けていない', classAbilities.limits.baseAc],
      ...OUTFITS.map((ids) => {
        const worn = ids.map((id) => rowOf(items.items, id))
        return [
          worn.map(({ name }) => name).join('、'),
          worn.reduce((ac, item) => ac - item.ac, classAbilities.limits.baseAc),
        ]
      }),
    ],
  )

/** 何も装備していない忍者の AC */
const bareNinja: Table = ({ tables: { classAbilities } }) => {
  const { limits, unarmoredNinja } = classAbilities
  const levels = [...SAMPLE_LEVELS, 21, 30]
  return markdown(
    ['レベル', ...levels.map(String)],
    [
      [
        '何も装備していない忍者の AC',
        ...levels.map(
          (level) => limits.baseAc - unarmoredNinja.base - Math.floor(level / unarmoredNinja.levelDivisor),
        ),
      ],
    ],
  )
}

type Monster = BookData['tables']['monsters']['monsters'][number]

/** 出会い始める頃。階の強さ（T-09 の floors の並び）の、その値までを、その名前で呼ぶ */
const STAGES: readonly (readonly [number, string])[] = [
  [2, '駆け出し'],
  [4, '中堅'],
  [7, '腕利き'],
  [10, '古強者'],
]
const AFFLICTIONS: readonly (readonly [Monster['onHit'][number], string])[] = [
  ['Poison', '毒'],
  ['Paralyze', '麻痺'],
  ['Petrify', '石化'],
  ['CriticalHit', '首切り'],
]
const BREATHS: Readonly<Record<NonNullable<Monster['breath']>, string>> = {
  Fire: '炎のブレス',
  Cold: '冷気のブレス',
  Poison: '毒のブレス',
  LevelDrain: '死のブレス',
  Petrify: '石のブレス',
}

/** ボスと、特別な討伐にだけ現れる怪物。本では名前も明かさない */
export const secretMonsters = ({ tables: { monsters, scenarioParts } }: BookData): readonly Monster[] => {
  const ids = new Set([
    ...scenarioParts.goals.flatMap(({ boss }) => boss?.monster ?? []),
    ...monsters.beastTier.encounters.flatMap((row) => row.monsters),
  ])
  return monsters.monsters.filter(({ id }) => ids.has(id))
}

interface Entry {
  readonly name: string
  readonly looks: string
  /** 出会い始める階の強さ。宝箱に化けているものは null */
  readonly strength: number | null
  /** 同じ名前の者。強さが違うことがある */
  readonly all: readonly Monster[]
}

/** 最も浅い、現れる階の強さ。用心棒としてだけ現れる者は、連れて来る者に合わせる */
function strengthOf({ id }: Monster, { monsters }: BookData['tables']): number | null {
  const floorOf = (monster: string): number =>
    monsters.floors.findIndex(({ encounters }) => encounters.some((row) => row.monsters.includes(monster))) +
    1
  const leaders = monsters.monsters
    .filter(({ companion }) => companion?.monster === id)
    .map((leader) => leader.id)
  const floors = [id, ...leaders].map(floorOf).filter((floor) => floor > 0)
  return floors.length === 0 ? null : Math.min(...floors)
}

/** 載せる怪物。同じ名前と見た目の者は、1つにまとめる */
export function bestiary(data: BookData): readonly Entry[] {
  const secrets = new Set(secretMonsters(data).map(({ id }) => id))
  const byName = Map.groupBy(
    data.tables.monsters.monsters.filter(({ id }) => !secrets.has(id)),
    ({ name, unidentifiedName }) => `${name}/${unidentifiedName}`,
  )
  return [...byName.values()].flatMap((all) => {
    const [first] = all
    if (!first) return []
    const strengths = all.flatMap((monster) => strengthOf(monster, data.tables) ?? [])
    return [
      {
        name: first.name,
        looks: first.unidentifiedName,
        strength: strengths.length === 0 ? null : Math.min(...strengths),
        all,
      },
    ]
  })
}

const stageOf = ({ strength }: Entry): string => {
  if (strength === null) return '宝箱の中'
  const stage = STAGES.find(([last]) => strength <= last)
  if (!stage) throw new Error(`強さ ${strength} の呼び名がありません`)
  return stage[1]
}

/** 危ないこと。数値は明かさず、あるかないかだけを示す。同じ名前の誰かが持っていれば挙げる */
function dangersOf({ all }: Entry): string {
  const some = (test: (monster: Monster) => boolean) => all.some(test)
  const spell = Math.max(...all.map(({ mageSpells, priestSpells }) => Math.max(mageSpells, priestSpells)))
  return (
    [
      ...AFFLICTIONS.filter(([effect]) => some(({ onHit }) => onHit.includes(effect))).map(
        ([, name]) => name,
      ),
      ...(some(({ drain }) => drain > 0) ? ['レベルの低下'] : []),
      ...new Set(all.flatMap(({ breath }) => (breath === null ? [] : [BREATHS[breath]]))),
      ...(spell >= 5 ? ['強い呪文'] : spell > 0 ? ['呪文'] : []),
      ...(some(({ callsHelp }) => callsHelp) ? ['仲間を呼ぶ'] : []),
      ...(some(({ invisible }) => invisible) ? ['姿が見えない'] : []),
      ...(some(({ regeneration }) => regeneration > 0) ? ['傷がふさがる'] : []),
      ...(some(({ speed }) => speed === 'Fast') ? ['足が速い'] : []),
    ].join('、') || '—'
  )
}

/** 攻め方の手がかり。同じ名前で違うなら、眠りは「眠る者もいる」とし、ほかは誰かが持っていれば挙げる */
function hintsOf({ all }: Entry): string {
  const sleepers = all.filter(({ sleepable }) => sleepable).length
  const immunity = Math.max(...all.map(({ spellImmunity }) => spellImmunity))
  const resists = (element: 'Fire' | 'Cold') => all.some((monster) => monster.resists.includes(element))
  return (
    [
      ...(sleepers === all.length ? ['眠る'] : sleepers > 0 ? ['眠る者もいる'] : []),
      ...(all.every(({ speed }) => speed === 'Slow') ? ['足が遅い'] : []),
      ...(all.some(({ flees }) => flees) ? ['逃げ出すことがある'] : []),
      ...(resists('Fire') ? ['炎に強い'] : []),
      ...(resists('Cold') ? ['冷気に強い'] : []),
      ...(immunity >= 80
        ? ['ダメージの呪文をほとんど弾く']
        : immunity >= 40
          ? ['ダメージの呪文をよく弾く']
          : immunity > 0
            ? ['ダメージの呪文をたまに弾く']
            : []),
    ].join('、') || '—'
  )
}

const foeList =
  (kind: Monster['kind']): Table =>
  (data) =>
    markdown(
      ['名前', '見た目', '出会う頃', '危ないこと', '手がかり', 'ひとこと'],
      bestiary(data)
        .filter(({ all }) => all[0]?.kind === kind)
        .toSorted((a, b) => (a.strength ?? Infinity) - (b.strength ?? Infinity))
        .map((entry) => {
          const note = MONSTER_NOTES[entry.name]
          if (note === undefined) throw new Error(`${entry.name}: ひとことの紹介がありません`)
          return [entry.name, entry.looks, stageOf(entry), dangersOf(entry), hintsOf(entry), note]
        }),
      ['left', 'left', 'center', 'left', 'left', 'left'],
    )

/** 見た目から、正体の候補を引く */
const looksIndex: Table = (data) =>
  markdown(
    ['見た目', '正体かもしれない怪物'],
    [...Map.groupBy(bestiary(data), ({ looks }) => looks)]
      .toSorted(([, a], [, b]) => b.length - a.length)
      .map(([looks, entries]) => [looks, entries.map(({ name }) => name).join('、')]),
    ['left', 'left'],
  )

const FOE_LISTS: Readonly<Record<string, Table>> = {
  'foes-fighter': foeList('Fighter'),
  'foes-mage': foeList('Mage'),
  'foes-priest': foeList('Priest'),
  'foes-thief': foeList('Thief'),
  'foes-animal': foeList('Animal'),
  'foes-insect': foeList('Insect'),
  'foes-were': foeList('Were'),
  'foes-undead': foeList('Undead'),
  'foes-giant': foeList('Giant'),
  'foes-dragon': foeList('Dragon'),
  'foes-demon': foeList('Demon'),
  'foes-mythical': foeList('Mythical'),
  'foes-enchanted': foeList('Enchanted'),
}

export const BOOK_TABLES: Readonly<Record<string, Table>> = {
  races,
  generations,
  requirements,
  'needed-points': neededPoints,
  fighting,
  'class-guards': classGuards,
  'spell-growth': spellGrowth,
  experience,
  aging,
  'minor-commissions': minorCommissions,
  'first-shopping': firstShopping,
  temple,
  rooms,
  symbols,
  scouting,
  'field-range': fieldRange,
  'floor-traps': floorTraps,
  'chest-traps': chestTraps,
  'scouting-spells': scoutingSpells,
  'weapon-reach': weaponReach,
  sneaking,
  ...SPELL_LISTS,
  outfits,
  ...FOE_LISTS,
  'foe-looks': looksIndex,
  'bare-ninja': bareNinja,
  'weapons-close': weaponList(({ back }) => back === 0),
  'weapons-pole': weaponList(({ front, back }) => back > 0 && front < 4),
  'weapons-far': weaponList(({ front }) => front === 4),
  'armor-body': armorList('Armor'),
  'armor-shield': armorList('Shield'),
  'armor-small': armorList('Helmet', 'Gauntlets'),
  accessories,
  potions: consumables('Potion'),
  scrolls: consumables('Scroll'),
  fakes,
}

const OPEN = '<!-- table: '
const CLOSE = '<!-- /table -->'
const BLOCK = /<!-- table: (\S+) -->\n[\s\S]*?<!-- \/table -->/g

/** 本の文章の、`<!-- table: 名前 -->` から `<!-- /table -->` までを、今のデータで作った表に替える */
export function fillTables(text: string, data: BookData): string {
  const count = (mark: string) => text.split(mark).length - 1
  const blocks = text.match(BLOCK)?.length ?? 0
  if (count(OPEN) !== blocks || count(CLOSE) !== blocks)
    throw new Error('表の始まりと終わりの印が揃っていません')
  return text.replace(BLOCK, (_block: string, name: string) => {
    const table = BOOK_TABLES[name]
    if (!table) throw new Error(`${name}: そのような表はありません`)
    return `${OPEN}${name} -->\n\n${table(data)}\n\n${CLOSE}`
  })
}
