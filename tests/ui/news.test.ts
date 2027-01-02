import { expect, test } from 'vitest'
import { itemName } from '../../src/domain/equipment.ts'
import type { GameEvent } from '../../src/domain/turn.ts'
import { addLines, addOnce, homecomingNews, LOG_LINES, newsOf } from '../../src/ui/news.ts'
import { addMember, gameIn, tables } from '../domain/games.ts'

const game = gameIn('Exploration')
const news = (...events: GameEvent[]) => newsOf(events, game, tables)
const NAME = '魔法使いティム'

test('REQ-37: 拾った品と数を、拾った者の名前とともに知らせる', () => {
  expect(news({ type: 'ItemPickedUp', character: 1, definitionId: 'marker', quantity: 1 })).toEqual([
    `${NAME}は目印を拾った`,
  ])
  expect(news({ type: 'ItemPickedUp', character: 1, definitionId: 'marker', quantity: 3 })).toEqual([
    `${NAME}は目印 × 3 を拾った`,
  ])
})
test('REQ-41: 持てずに残した品を知らせる', () => {
  expect(news({ type: 'ItemLeft', definitionId: 'marker' })[0]).toContain('目印')
})
test('REQ-63, 81: 射撃の結果を知らせる。見えない相手の名前は伏せる', () => {
  const foe = { monsterId: 'orc', identified: true }
  const name = tables.monsters.monsters.find(({ id }) => id === 'orc')?.name ?? '?'
  const hit = { type: 'ShotHit', character: 1, thrown: null, damage: 3 } as const
  const lines = news(
    { ...hit, foe, killed: false },
    { ...hit, foe: null, killed: true },
    { ...hit, thrown: 'dagger', foe, killed: false },
    { type: 'ShotMissed', character: 1, thrown: null, seen: true },
    { type: 'ShotMissed', character: 1, thrown: 'shuriken', seen: false },
    { type: 'FoeBeheaded', character: 1, foe: null },
  )
  expect(lines).toEqual([
    `${NAME}の撃った弾が${name}に当たり、3 のダメージ`,
    `${NAME}の撃った弾が見えない何かに当たり、3 のダメージ。倒した！`,
    `${NAME}の投げた短刀が${name}に当たり、3 のダメージ`,
    `${NAME}の撃った弾は、モンスターに当たらなかった`,
    `${NAME}の投げた手裏剣は、何にも当たらなかった`,
    `${NAME}は見えない何かの首をはねた！`,
  ])
})
test('REQ-69, 70: 投げる武器がなくなったら、素手になったと知らせる', () => {
  expect(news({ type: 'WeaponSpent', character: 1, definitionId: 'dagger' })).toEqual([
    `${NAME}は短刀を投げ終え、素手になった`,
  ])
})
test('REQ-119, 266: 持ち替えた武器と、呪われて外せなくなったことを知らせる', () => {
  const [first] = game.roster
  if (!first) throw new Error('見本に人がいない')
  const inventory = [
    { item: { id: 11, definitionId: 'long-sword-minus-1', quantity: 1, curseKnown: true }, equipped: true },
  ]
  const after = { ...game, roster: [{ ...first, inventory }] }
  const wielded = { type: 'WeaponWielded', character: 1 } as const
  const events: GameEvent[] = [
    { ...wielded, definitionId: 'long-sword-minus-1' },
    { type: 'CursedItemEquipped', character: 1, item: 11 },
  ]
  const name = tables.items.items.find(({ id }) => id === 'long-sword-minus-1')?.name ?? '?'
  expect(newsOf(events, after, tables)).toEqual([
    `${NAME}は${name}に持ち替えた`,
    `${name}は呪われていた！ はずせない`,
  ])
  expect(news({ ...wielded, definitionId: null })).toEqual([`${NAME}は武器をはずし、素手になった`])
})
test('REQ-64, 81: 移動画面の呪文。見えない相手は、名前を伏せる', () => {
  const lines = news(
    { type: 'SpellMissed' },
    { type: 'AlreadyAsleep', seen: true },
    { type: 'AlreadyAsleep', seen: false },
    { type: 'Lulled', all: true },
    { type: 'Lulled', all: false },
    { type: 'FoesRecovered' },
    {
      type: 'FoesHurt',
      foe: null,
      damages: [
        { amount: 3, killed: true },
        { amount: 4, killed: false },
      ],
    },
    { type: 'FoesAfflicted', foe: null, status: 'Asleep', count: 2 },
    { type: 'FoesExposed', foe: null, change: 3 },
  )
  expect(lines).toEqual([
    '何にも当たらなかった',
    'モンスターは、もう眠っている',
    '見えない何かには効かなかった',
    'モンスターは全員眠っている',
    'まだ眠っていないモンスターがいる',
    '弱まっていたモンスターが、元に戻った',
    '見えない何かに 3 のダメージ。倒した！',
    '見えない何かに 4 のダメージ',
    '見えない何か 2体を眠らせた',
    '見えない何かの守りが 3 弱まった',
  ])
})
test('REQ-118: 呪いを見分けたら、その品の名前を知らせる', () => {
  const item = game.roster[0]?.inventory[0]?.item
  if (!item) throw new Error('見本に品がない')
  expect(news({ type: 'CurseDetected', character: 1, item: item.id })).toEqual([
    expect.stringContaining('呪われている'),
  ])
})
test('起きた順に、1つずつ知らせる。登録したワープ先と、目覚めた者も分かる', () => {
  const lines = news(
    { type: 'TrapSprung', trapType: 'pit' },
    { type: 'RepeatableEventOccurred', definitionId: 'warp-registration' },
    { type: 'WarpRegistered', warp: 'w1' },
    { type: 'WokeUp', character: 1 },
    { type: 'Noticed' },
  )
  expect(lines).toHaveLength(5)
  expect(lines[0]).toBe('落とし穴に落ちた！')
  expect(lines[2]).toContain('月の祭壇（地下2階）')
  expect(lines[3]).toContain(NAME)
  expect(lines[4]).toBe('モンスターに気づかれた！')
})
test('REQ-104, 187: 品、イベント、目的を、T-14 の文で知らせる', () => {
  const row = tables.scenarioParts.events.find(({ id }) => id === 'old-hermit')
  const goal = tables.scenarioParts.goals.find(({ id }) => id === game.scenario?.goal.definitionId)
  expect(
    news(
      { type: 'OneTimeEventOccurred', event: 'e1' },
      { type: 'KeyItemFound', keyItem: 'k1' },
      { type: 'GoalFulfilled' },
    ),
  ).toEqual([row?.text, '青銅の鍵を手に入れた', goal?.fulfilled])
})
test('REQ-187: 目的の場所で足りないものの名前を知らせる', () => {
  const lacking = gameIn('Exploration', ({ scenario }) => {
    if (scenario) scenario.goal.requires = ['k1']
  })
  expect(newsOf([{ type: 'GoalIncomplete' }], lacking, tables)[0]).toContain('青銅の鍵')
})
test('REQ-187: 宝のある目的では、宝の名前も知らせる', () => {
  const treasured = gameIn('Exploration', ({ scenario }) => {
    if (scenario) {
      scenario.goal.definitionId = 'stolen-relic'
      scenario.goal.treasure = { definitionId: 'temple-relic', taken: true }
    }
  })
  expect(newsOf([{ type: 'GoalFulfilled' }], treasured, tables)).toEqual([
    '秘宝を見つけた',
    '寺院の秘宝を手に入れた',
  ])
})
test('街に戻ったときは、きっかけ、帰還、達成の順に知らせる', () => {
  const lines = homecomingNews(
    [
      { type: 'RepeatableEventOccurred', definitionId: 'town-warp' },
      { type: 'ScenarioCompleted' },
      { type: 'AbrielUnlocked', character: 1 },
    ],
    game,
    tables,
  )
  expect(lines).toEqual([
    'town-warpの文',
    '街に戻りました',
    '依頼を果たした！ 冒険者ギルドに報告しましょう',
    expect.stringContaining('ABRIEL'),
  ])
})

test('直近の1000行だけを残す', () => {
  expect(LOG_LINES).toBe(1000)
  const many = Array.from({ length: LOG_LINES + 2 }, (_, i) => `${i}`)
  expect(addLines([], many)).toEqual(many.slice(2))
  expect(addLines(['a'], ['b'])).toEqual(['a', 'b'])
  expect(addLines(['a'], ['a'])).toEqual(['a', 'a'])
})
test('REQ-53, 59, 60: 探した結果と、解錠した者を知らせる', () => {
  expect(news({ type: 'HiddenDoorFound' }, { type: 'TrapFound', trapType: 'bear-trap' })).toEqual([
    '隠しドアを見つけた',
    'トラバサミを見つけた',
  ])
  expect(news({ type: 'NothingFound' })).toEqual(['何も見つからなかった'])
  expect(news({ type: 'DoorUnlocked', character: 1 })).toEqual([`${NAME}は鍵を開けた`])
  expect(news({ type: 'UnlockFailed', character: 1 })).toEqual([`${NAME}は鍵を開けられなかった`])
})
test('REQ-57, 58: 解除した者と罠、失敗した者を知らせる', () => {
  expect(news({ type: 'TrapDisarmed', character: 1, trapType: 'bear-trap' })).toEqual([
    `${NAME}はトラバサミを解除した`,
  ])
  expect(news({ type: 'DisarmFailed', character: 1 })).toEqual([`${NAME}は罠の解除に失敗した`])
})
test('REQ-61, 192: 宝箱を調べた結果、罠の結果、中身を知らせる', () => {
  expect(
    news(
      { type: 'ChestInspected', character: 1, trapType: 'gas-bomb' },
      { type: 'ChestInspected', character: 1, trapType: null },
      { type: 'InspectFailed', character: 1 },
      { type: 'TrapSprung', trapType: 'gas-bomb' },
      { type: 'TrapDisarmed', character: 1, trapType: 'gas-bomb' },
      { type: 'Paralyzed', characters: [1] },
      { type: 'Petrified', characters: [1] },
      { type: 'GoldFound', amount: 120 },
      { type: 'ChestEmpty' },
    ),
  ).toEqual([
    '宝箱の罠は、ガス爆弾だ',
    '宝箱に罠はかかっていない',
    `${NAME}には、罠があるか分からなかった`,
    '毒ガスが噴き出した！',
    `${NAME}はガス爆弾を解除した`,
    `${NAME}は麻痺した`,
    `${NAME}は石になった`,
    'お金を 120 手に入れ、分け合った',
    '宝箱は空だった',
  ])
})
test('REQ-89: 倒した組が宝箱を残したことを知らせる', () => {
  expect(news({ type: 'ChestLeft', count: 1 }, { type: 'ChestLeft', count: 2 })).toEqual([
    'モンスターは、近くに宝箱を残した',
    'モンスターは、近くに宝箱を 2 つ残した',
  ])
})
test('REQ-108, 174: 死亡した者と全滅を、街に戻った知らせの前に出す', () => {
  expect(homecomingNews([{ type: 'Died', character: 1 }, { type: 'PartyWiped' }], game, tables)).toEqual([
    `${NAME}は死亡した`,
    expect.stringContaining('全滅'),
    '街に戻りました',
  ])
})
test('REQ-55, 191: 罠の結果を、起きたことごとに1行で知らせる', () => {
  const two = gameIn('Exploration', (save) => {
    addMember(save, {})
  })
  const lines = (...events: GameEvent[]) => newsOf(events, two, tables)
  const damages = [
    { character: 1, amount: 3 },
    { character: 2, amount: 2 },
  ]
  expect(lines({ type: 'Hurt', damages })).toEqual([
    `${NAME}は 3 のダメージを受けた`,
    '2人目は 2 のダメージを受けた',
  ])
  expect(lines({ type: 'ArrowMissed', character: 2 })).toEqual(['2人目には当たらなかった'])
  expect(lines({ type: 'Poisoned', character: 1 })).toEqual([`${NAME}は毒を受けた`])
  expect(lines({ type: 'FellAsleep', characters: [1, 2] })).toEqual([`${NAME}、2人目は眠ってしまった`])
  expect(lines({ type: 'StillHeld' })).toEqual(['トラバサミに挟まれていて動けない'])
  expect(lines({ type: 'HoldEnded' })).toEqual(['トラバサミから抜け出した'])
})

test('戦闘で全滅したら、一打ずつの結果は省き、死亡と全滅だけを街で知らせる', () => {
  const foe = { monsterId: 'orc', identified: true }
  const blow = { type: 'MonsterAttacked', foe, character: 1, hits: 1, damage: 9 } as const
  const lines = homecomingNews([blow, { type: 'Died', character: 1 }, { type: 'PartyWiped' }], game, tables)
  expect(lines).toEqual([`${NAME}は死亡した`, expect.stringContaining('全滅'), '街に戻りました'])
})
test('REQ-196〜199: 打撃の効果を知らせる', () => {
  const foe = { monsterId: 'orc', identified: true }
  const events = [
    { type: 'AttackWarded', foe, character: 1 },
    { type: 'LevelDrained', character: 1, level: 3 },
    { type: 'LifeDrained', character: 1 },
    { type: 'Beheaded', character: 1 },
    { type: 'FoeBeheaded', character: 1, foe },
  ] as const
  const orc = tables.monsters.monsters.find(({ id }) => id === 'orc')?.name ?? ''
  expect(newsOf(events, game, tables)).toEqual([
    `${orc}は${NAME}に近づけない`,
    `${NAME}は力を吸い取られ、レベルが 3 に下がった`,
    `${NAME}は命を吸い尽くされた`,
    `${NAME}は首をはねられた！`,
    `${NAME}は${orc}の首をはねた！`,
  ])
})
test('REQ-88, 91: 逃げられなかった理由と、狙った敵がもういないことを知らせる', () => {
  const causes = (['Unlucky', 'NoCell', 'Held'] as const).map(
    (cause) => ({ type: 'FleeFailed', cause }) as const,
  )
  expect(newsOf([...causes, { type: 'TargetGone', character: 1 }], game, tables)).toEqual([
    '逃げられなかった！',
    '囲まれていて、逃げ場がない！',
    'トラバサミに挟まれていて、逃げられない！',
    `${NAME}の狙った敵は、もういなかった`,
  ])
})
test('同じ知らせが続くときは、行を増やさず、新しい配列にして最新の行に戻す', () => {
  const log = ['あ', 'い']
  expect(addOnce(log, 'い')).toEqual(log)
  expect(addOnce(log, 'い')).not.toBe(log)
  expect(addOnce(log, 'あ')).toEqual(['あ', 'い', 'あ'])
})

test('REQ-203〜206: 敵のブレス、仲間を呼ぶこと、逃げ出すこと、前進を知らせる', () => {
  const foe = { monsterId: 'orc', identified: true }
  expect(
    news(
      { type: 'Breathed', foe, element: 'Fire', damages: [{ character: 1, amount: 7 }] },
      { type: 'Breathed', foe, element: 'LevelDrain', damages: [] },
      { type: 'CalledHelp', foe, came: true },
      { type: 'CalledHelp', foe, came: false },
      { type: 'FoeRanAway', foe },
      { type: 'GroupAdvanced', foe, groupNumber: 2 },
      { type: 'AllFoesFled' },
    ),
  ).toEqual([
    'オークは炎のブレスを吐いた！',
    `${NAME}は 7 のダメージを受けた`,
    'オークは死のブレスを吐いたが、誰も傷つかなかった',
    'オークは仲間を呼んだ。1体が加わった！',
    'オークは仲間を呼んだが、何も来なかった',
    'オークは逃げ出した',
    'オークが前から 2 番目に出てきた',
    '敵は全て逃げ去った',
  ])
})
test('誰も傷つけないブレスが続いたら、1行にまとめる', () => {
  const harmless = (monsterId: string) =>
    ({ type: 'Breathed', foe: { monsterId, identified: true }, element: 'LevelDrain', damages: [] }) as const
  expect(news(harmless('orc'), harmless('orc'), harmless('kobold'))).toHaveLength(2)
})

test('REQ-93: 呪文の知らせ。良くなったか、効いたか、誰に起きたかが分かる', () => {
  const orc = { monsterId: 'orc', identified: true }
  const name = tables.monsters.monsters.find(({ id }) => id === 'orc')?.name ?? ''
  expect(
    news(
      { type: 'SpellCast', character: 1, spell: 'halito' },
      {
        type: 'FoesHurt',
        foe: orc,
        damages: [
          { amount: 3, killed: true },
          { amount: 0, killed: false },
        ],
      },
      { type: 'FoesHurt', foe: orc, damages: [{ amount: 0, killed: false }] },
      { type: 'FoesAfflicted', foe: orc, status: 'Silenced', count: 2 },
      { type: 'FoesAfflicted', foe: orc, status: 'Asleep', count: 0 },
      { type: 'MembersAcChanged', characters: [1], change: -4 },
      { type: 'MembersAcChanged', characters: [1], change: 2 },
    ),
  ).toEqual([
    `${NAME}は HALITO を唱えた`,
    `${name}に 3 のダメージ。倒した！`,
    `${name}には効かなかった`,
    `${name}には効かなかった`,
    `${name} 2体を黙らせた`,
    `${name}には効かなかった`,
    `${NAME}の守りが 4 強まった`,
    `${NAME}の守りが 2 弱まった`,
  ])
})
test('REQ-109: 街に戻ったときの知らせに、最後のラウンドの呪文を並べない', () => {
  const lines = homecomingNews(
    [
      { type: 'FoeSpellCast', foe: { monsterId: 'orc', identified: true }, spell: 'halito' },
      { type: 'SpellHurt', damages: [{ character: 1, amount: 3 }] },
      { type: 'VoiceReturned', character: 1 },
      { type: 'PartyWiped' },
    ],
    game,
    tables,
  )
  expect(lines).toEqual([...news({ type: 'PartyWiped' }), '街に戻りました'])
})

test('REQ-94: 効果が切れたことを、呪文の名前で知らせる', () => {
  expect(news({ type: 'EffectEnded', spell: 'milwa' })).toEqual(['MILWA の効果が切れた'])
})

test('REQ-102, 179: 品を使った結果を知らせる。1回きりの品が壊れることは、知らせない', () => {
  const user = { character: 1 } as const
  const lines = news(
    { type: 'ItemUsed', ...user, definitionId: 'dios-potion' },
    { type: 'ItemBroke', ...user, definitionId: 'dios-potion', becomes: 'broken-item' },
    { type: 'ItemBroke', ...user, definitionId: 'ring-of-porfic', becomes: 'broken-item' },
    { type: 'ItemBroke', ...user, definitionId: 'staff-of-montino', becomes: 'staff' },
    { type: 'BecameNinja', ...user },
    { type: 'MaxHpGained', ...user },
    { type: 'AttributeChanged', ...user, attribute: 'strength', change: 1 },
  )
  expect(lines).toEqual([
    `${NAME}は治療の薬を使った`,
    '守りの指輪は壊れてしまった',
    '沈黙の杖は力を失い、杖になった',
    `${NAME}は忍者になった！`,
    `${NAME}の HP の上限が 1 増えた`,
    `${NAME}の力が 1 増えた`,
  ])
})

test('REQ-95: 階の地図が分かったことを知らせる', () => {
  expect(news({ type: 'SpellCast', character: 1, spell: 'dumapic' }, { type: 'FloorMapped' })).toEqual([
    `${NAME}は DUMAPIC を唱えた`,
    'この階の地図が頭に浮かんだ',
  ])
})

test('REQ-98, 138: 呪文で移ったことを知らせる', () => {
  expect(news({ type: 'Relocated', to: 'RandomCell' }, { type: 'Relocated', to: 'ReturnPoint' })).toEqual([
    'パーティは別の場所へ飛んだ',
    'パーティは帰り道へ運ばれた',
  ])
})

test('街に戻ったときも、品が壊れたことは知らせる', () => {
  const user = { character: 1 } as const
  const lines = homecomingNews(
    [
      { type: 'ItemUsed', ...user, definitionId: 'rod-of-flame' },
      { type: 'ItemBroke', ...user, definitionId: 'rod-of-flame', becomes: 'broken-item' },
    ],
    game,
    tables,
  )
  expect(lines).toEqual(['炎の杖は壊れてしまった', '街に戻りました'])
})
test('REQ-14: 蘇生の結果を知らせる', () => {
  expect(
    news(
      { type: 'Revived', character: 1 },
      { type: 'AttributeChanged', character: 1, attribute: 'vitality', change: -1 },
      { type: 'RevivalFailed', character: 1, status: 'Ashes' },
      { type: 'RevivalFailed', character: 1, status: 'Lost' },
    ),
  ).toEqual([
    `${NAME}は生き返った`,
    `${NAME}の生命力が 1 減った`,
    `蘇生に失敗し、${NAME}は灰になった`,
    `蘇生に失敗し、${NAME}は永遠に失われた`,
  ])
})

test('REQ-231: IHALON の恩恵を知らせる', () => {
  const owner = game.roster.find(({ id }) => id === 1)
  const entry = owner?.inventory[0]
  if (!entry) throw new Error('見本に品がない')
  expect(
    news(
      { type: 'GrewYounger', character: 1, years: 7 },
      { type: 'Unbound', character: 1, item: entry.item.id },
    ),
  ).toEqual([`${NAME}は 7 歳若返った`, `${itemName(entry.item, tables)}が外れた`])
})

test('ROKDO と PONTI の結果を知らせる', () => {
  const foe = { monsterId: 'kobold', identified: true }
  expect(news({ type: 'FoesAfflicted', foe, status: 'Stunned', count: 2 })[0]).toContain(
    '2体を石のように固まらせた',
  )
  expect(news({ type: 'Hastened', characters: [1], attacks: 1 })).toEqual([`${NAME}の打撃が 1 回増えた`])
})
test('REQ-100, 217, 218: 召喚したモンスターのしたことを、敵と見分けられるように知らせる', () => {
  const orc = { monsterId: 'orc', identified: true }
  const clash = { type: 'MonstersClashed' as const, attacker: orc, target: orc, hits: 1, damage: 5 }
  const breath = {
    ...{ type: 'SummonedBreathed' as const, monsterId: 'orc', element: 'Fire' as const },
    ...{ foe: orc },
  }
  const events: GameEvent[] = [
    { type: 'Summoned', monsterId: 'orc', count: 3 },
    { ...clash, bySummoned: true, outcome: 'Killed' },
    { ...clash, bySummoned: false, hits: 0, damage: 0, outcome: null },
    { type: 'SummonedCast', monsterId: 'orc', spell: 'halito' },
    { ...breath, damages: [{ amount: 0, killed: false }] },
    { ...breath, damages: [{ amount: 0, killed: false }] },
    {
      ...breath,
      damages: [
        { amount: 5, killed: true },
        { amount: 3, killed: false },
      ],
    },
    { type: 'SummonedFell', monsterId: 'orc' },
    { type: 'SummonedLeft', monsterId: 'orc' },
  ]
  expect(newsOf(events, gameIn('Combat'), tables)).toEqual([
    '3体のオークが現れ、味方についた！ 次のラウンドから戦う',
    '味方のオークはオークを攻撃した。1回当たって 5 のダメージ。倒した！',
    'オークは味方のオークを攻撃したが、当たらなかった',
    '味方のオークは HALITO を唱えた',
    '味方のオークは炎のブレスを吐いたが、誰も傷つかなかった',
    '味方のオークは炎のブレスを吐いた！',
    'オークに 5 のダメージ。倒した！',
    'オークに 3 のダメージ',
    '味方のオークは全滅した',
    '味方のオークは去っていった',
  ])
})

test('REQ-245, REQ-247: ボスの ABRIEL の結果を知らせる', () => {
  const foe = { monsterId: 'orc', identified: true }
  const events: GameEvent[] = [
    { type: 'BarrierRaised', barrier: 'FoeImmunity' },
    { type: 'ScreenHeld', barrier: 'FoeImmunity' },
    { type: 'BarrierGone', barrier: 'FoeImmunity' },
    { type: 'DemonJoined', foe },
    { type: 'BossArmored', foe, armorClass: -10 },
    { type: 'BossHealed', foe, amount: 7 },
    { type: 'MinionsRose', foe, count: 2 },
  ]
  expect(newsOf(events, gameIn('Combat'), tables)).toEqual([
    '敵に、呪文が一切効かなくなった！',
    '今の敵に、呪文は一切効かない',
    '敵に、再び呪文が効くようになった',
    'オークが呼び出され、敵に加わった！',
    'オークの AC が -10 になった',
    'オークの HP が 7 回復した',
    'オークが 2 体、呼び戻された！',
  ])
})

test('REQ-219〜229: 妨害の呪文の結果を知らせる', () => {
  const texts = newsOf(
    [
      { type: 'BarrierRaised', barrier: 'FoeScreen' },
      { type: 'ScreenHeld', barrier: 'PartyScreen' },
      { type: 'SpellFizzled', barrier: 'PartyFizzle' },
      { type: 'BarrierGone', barrier: 'FoeFizzle' },
      { type: 'PartyCharmed', outcome: 'Resisted', seen: false },
    ],
    gameIn('Exploration'),
    tables,
  )
  expect(texts).toEqual([
    '魔法の壁が敵を包んだ',
    '魔法の壁が防いだ',
    '呪文は場に妨げられ、かき消えた',
    '敵の周りの、呪文を妨げる場が消えた',
    // 効いたかどうかは教えない（REQ-81）
    '見えない何かに当たった',
  ])
})

test('REQ-269〜272: 毒の瓶と、敵の毒を知らせる', () => {
  const foe = { monsterId: 'orc', identified: true }
  const name = tables.monsters.monsters.find(({ id }) => id === 'orc')?.name ?? '?'
  const lines = news(
    { type: 'WeaponCoated', character: 1, definitionId: 'dagger' },
    { type: 'ShotMissed', character: 1, thrown: 'poison-vial', seen: true },
    { type: 'FoePoisoned', foe, outcome: 'Poisoned' },
    { type: 'FoePoisoned', foe, outcome: 'Resisted' },
    { type: 'FoePoisoned', foe: null, outcome: 'Already' },
    { type: 'FoePoisoned', foe, outcome: 'Immune' },
    { type: 'FoesSuccumbed', foe, count: 1, elsewhere: false },
    { type: 'FoesSuccumbed', foe, count: 1, elsewhere: true },
    { type: 'FoesSuccumbed', foe: null, count: 2, elsewhere: true },
  )
  expect(lines).toEqual([
    `${NAME}の短刀に毒を塗った`,
    `${NAME}の投げた毒の瓶は、モンスターに当たらなかった`,
    `${name}を毒にした`,
    `${name}は、毒を防いだ`,
    '見えない何かは、もう毒を受けている',
    `${name}には、毒がまったく効かない`,
    `${name}が毒で倒れた！`,
    `離れた所で、${name}が毒で倒れた！`,
    'どこかで、何か 2 体が毒で倒れた！',
  ])
})

test('REQ-261, 262: 迅速の薬と武器強化の巻物の結果を知らせる', () => {
  expect(news({ type: 'Quickened', character: 1 })).toEqual([`${NAME}の動きが速くなった`])
  expect(news({ type: 'Sharpened', character: 1, hit: 2, damage: 4 })).toEqual([
    `${NAME}の打撃が強まった（命中 +2、ダメージ +4）`,
  ])
  expect(news({ type: 'SharpenedBefore', character: 1, ally: 1 })[0]).toContain('巻物は減らない')
})

test('味方が受けるダメージは、ブレスも呪文も1人1行にする。街に戻った知らせでは省く', () => {
  const roster = game.roster.flatMap((c) => [c, { ...c, id: 2, name: '2人目' }])
  const damages = [
    { character: 1, amount: 7 },
    { character: 2, amount: 4 },
  ]
  const foe = { monsterId: 'orc', identified: true }
  const each = [`${NAME}は 7 のダメージを受けた`, '2人目は 4 のダメージを受けた']
  const told = (event: GameEvent) => newsOf([event], { ...game, roster }, tables)
  expect(told({ type: 'Breathed', foe, element: 'Fire', damages })).toEqual([
    'オークは炎のブレスを吐いた！',
    ...each,
  ])
  expect(told({ type: 'SpellHurt', damages })).toEqual(each)
  expect(homecomingNews([{ type: 'Hurt', damages }], game, tables)).toEqual(homecomingNews([], game, tables))
})
