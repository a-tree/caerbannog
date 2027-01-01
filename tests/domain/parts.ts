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

/** 依頼文の部品 */
const letter = (id: string) => ({
  clients: clientsOf(id),
  backgrounds: ['rumor', 'plea'].map((kind) => ({ id: `${id}-${kind}`, text: `${id}の${kind}` })),
  thanks: `${id}のお礼`,
})

export const testParts: ScenarioParts = {
  clients: GOALS.flatMap(clientsOf).map((id) => named(id)),
  goals: [
    {
      ...named('captive-princess', '姫を助ける'),
      ...letter('captive-princess'),
      ...{ request: '姫の依頼', fulfilled: '姫を助けた', treasure: null, boss: null },
    },
    {
      ...named('stolen-relic', '秘宝を取り戻す'),
      ...letter('stolen-relic'),
      ...{ request: '秘宝の依頼', fulfilled: '秘宝を見つけた', treasure: 'temple-relic', boss: null },
    },
    {
      ...named('lost-child', '迷子を捜す'),
      ...letter('lost-child'),
      ...{ request: '迷子の依頼', fulfilled: '迷子を見つけた', treasure: null, boss: null },
    },
    {
      ...named('old-tomb', '古い墓を調べる'),
      ...letter('old-tomb'),
      ...{ request: '墓の依頼', fulfilled: '墓を調べた', treasure: null, boss: null },
    },
  ],
  treasures: [named('temple-relic', '寺院の秘宝')],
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
