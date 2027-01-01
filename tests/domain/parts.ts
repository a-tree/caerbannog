import type { ScenarioParts } from '../../src/generated/t14-scenario-parts.ts'

// テスト専用のシナリオの部品。本番の T-14 の題材を差し替えても、規則のテストが変わらないように分けてある

const sources: ScenarioParts['goals'][number]['sources'] = [
  { fields: ['name'], kind: 'new', note: 'テスト用' },
]
const event = (id: string, givesKeyItem: boolean) => ({
  ...{ id, name: `${id}の名前`, text: `${id}の文`, givesKeyItem, sources },
})
const named = (id: string, name = `${id}の名前`) => ({ id, name, sources })

/** 目的ごとに違う依頼者にして、取り違えると分かるようにする */
const clientsOf = (id: string) => [`${id}-guard`, `${id}-chief`]
const GOALS = ['captive-princess', 'stolen-relic', 'lost-child', 'old-tomb']
/** 小さな依頼。種類ごとに1つ */
const MINORS = ['herbs', 'lost-ring', 'stray-miner', 'pests']
/** 予兆。1つのゲームで要る数より1つ多い */
const OMENS = ['omen-raven', 'omen-comet', 'omen-plague', 'omen-silence']
/** 1つずつしかない依頼 */
const FIXED = {
  'wizard-hunt': 'EvilWizard',
  'rabbit-hunt': 'RabbitSlaying',
  'beast-hunt': 'BeastSlaying',
} as const

/** 依頼文の部品 */
const letter = (id: string) => ({
  clients: clientsOf(id),
  backgrounds: ['rumor', 'plea'].map((kind) => ({ id: `${id}-${kind}`, text: `${id}の${kind}` })),
  thanks: `${id}のお礼`,
})

const main = (kind: 'Search' | 'Rescue') => ({ rank: 'Main' as const, kind, omen: null, collects: null })
/** {target} と {count} は、標的の名前と集める数になる */
const minor = (id: string, kind: ScenarioParts['goals'][number]['kind'], request: string) => ({
  ...{ ...named(id), ...letter(id), rank: 'Minor' as const, kind, request, omen: null },
  ...{ fulfilled: `${id}を果たした`, collects: null, treasure: null, boss: null },
})

export const testParts: ScenarioParts = {
  clients: [...GOALS, ...MINORS, ...OMENS, ...Object.keys(FIXED)].flatMap(clientsOf).map((id) => named(id)),
  goals: [
    {
      ...named('captive-princess', '姫を助ける'),
      ...letter('captive-princess'),
      ...main('Rescue'),
      ...{ request: '姫の依頼', fulfilled: '姫を助けた', treasure: null, boss: null },
    },
    {
      ...named('stolen-relic', '秘宝を取り戻す'),
      ...letter('stolen-relic'),
      ...main('Search'),
      ...{ request: '秘宝の依頼', fulfilled: '秘宝を見つけた', treasure: 'temple-relic', boss: null },
    },
    {
      ...named('lost-child', '迷子を捜す'),
      ...letter('lost-child'),
      ...main('Rescue'),
      ...{ request: '迷子の依頼', fulfilled: '迷子を見つけた', treasure: null, boss: null },
    },
    {
      ...named('old-tomb', '古い墓を調べる'),
      ...letter('old-tomb'),
      ...main('Search'),
      ...{ request: '墓の依頼', fulfilled: '墓を調べた', treasure: null, boss: null },
    },
    { ...minor('herbs', 'Collection', '薬草を{count}本'), collects: 'herb' },
    { ...minor('lost-ring', 'Search', '指輪の依頼'), treasure: 'ring' },
    minor('stray-miner', 'Rescue', '鉱夫の依頼'),
    {
      ...minor('pests', 'Slaying', '{target}を全て'),
      ...{ name: '{target}の退治', fulfilled: '{target}を倒した', thanks: '{target}のお礼' },
    },
    ...OMENS.map((id) => ({
      ...minor(id, 'Rescue', `${id}の依頼`),
      ...{ rank: 'Omen' as const, omen: { clue: `${id}の手がかり`, deed: `${id}のこと` } },
    })),
    ...Object.entries(FIXED).map(([id, rank]) => ({ ...minor(id, 'Rescue', `${id}の依頼`), rank })),
  ],
  treasures: [named('temple-relic', '寺院の秘宝'), named('ring')],
  collectionItems: [named('herb', '薬草')],
  keyItems: [named('bronze-key', '青銅の鍵'), ...[2, 3, 4, 5, 6].map((n) => named(`item-${n}`))],
  events: [
    event('old-hermit', true),
    event('gift-2', true),
    ...[1, 2, 3, 4].map((n) => event(`plain-${n}`, false)),
  ],
  repeatableEvents: ['town-warp', 'warp-registration', 'spring'].map((id) => ({
    ...{ id, text: `${id}の文`, sources },
  })),
  warpDestinations: [named('moon-altar', '月の祭壇'), named('warp-2'), named('warp-3')],
}
