/** Quint のトレース（ITF 形式）を読み、モデルの状態を実装の Game に置き換える */
import { readdirSync, readFileSync } from 'node:fs'
import type { Game } from '../../src/domain/game.ts'
import type { Character, Floor, LifeStatus, MonsterMode, Position } from '../../src/generated/save-data.ts'
import { commissionOf } from '../domain/commissions.ts'
import { character, trustOf } from '../schema/sample.ts'

// traces のほかは、場面を絞ったもの（task quint:traces:files など）
const DIRS = ['traces', 'traces-files', 'traces-goal', 'traces-combat', 'traces-escape'].map(
  (dir) => `docs/models/quint/${dir}`,
)

/** モデルは、依頼の一覧と報酬を持たない（guild.qnt にある）。1件目を受けていて、報酬はないことにする */
const unpaid = (goal: string) => commissionOf(goal, { reward: { gold: 0, items: [] } })
const ACCEPTED = unpaid('captive-princess')
const COMMISSIONS = [ACCEPTED, unpaid('lost-ring'), unpaid('stray-miner')]

// --- モデルの型（docs/models/quint/types.qnt のうち、使うものだけ） ---
type Tagged<T extends string = string> = { tag: T; value: unknown }
type Cells = Map<string, number>
export interface ModelGame {
  mode: Tagged<Game['mode']>
  phase: Tagged<'Input' | 'MonsterPhase' | 'JoinPhase' | 'AmbushPhase' | 'WarpChoice'>
  turn: number
  position: Position
  dungeon: {
    layout: number
    hasKeyItem: boolean
    hasEventA: boolean
    itemOnFloor: Cells
    markerPlacedAt: Position[]
  }
  scenario: {
    status: Tagged<'NoScenario' | 'Active' | 'GoalMet' | 'Completed' | 'Reported' | 'Abandoned'>
    heldKeyItems: string[]
    usedKeyItems: string[]
    occurredEvents: string[]
    achieved: string[]
    registeredWarps: number[]
  }
  roster: Map<number, ModelCharacter>
  party: number[]
  activeEffects: {
    spell: Tagged
    duration: Tagged<'CombatOnly' | 'ShortTurns' | 'WholeExpedition'>
    remainingTurns: number
  }[]
  monsters: Map<number, ModelMonsters>
  combat: {
    participants: number[]
    wasFriendly: number[]
    hiddenCharacters: number[]
    round: number
    deadAtStart: number[]
    /** キャンプを襲われて乱れる前の並び。襲われていなければ空 */
    formation: number[]
  }
}
interface ModelCharacter {
  class: Tagged<'Mage' | 'Priest' | 'Thief'>
  status: Tagged<LifeStatus>
  poisoned: boolean
  hp: number
  mp: number
  xp: number
  gold: number
  markers: number
  ammo: number
  abrielUnlocked: boolean
}
interface ModelMonsters {
  position: Position
  mode: Tagged<MonsterMode>
  hp: number
  asleep: boolean
  lostSightTurns: number
  friendly: boolean
  dazed: boolean
}
export interface ModelState {
  action: string
  /** モデルが記録した操作の名前。引数を定数で渡した操作も、これで見分けられる */
  lastAction: string
  result: Tagged<'Accepted' | 'Rejected'>
  game: ModelGame
  /** 手元のセーブファイル。Game と同じ項目のうち、phase と combat がない */
  saved: Omit<ModelGame, 'phase' | 'combat'>
  /** monsterTurn で選ばれたもの。wanders は、モンスターの番号ごとの方向 */
  picks: {
    wanders: Map<number, [number, number]>
    sights: number[]
    wakes: number[]
    wakers: number[]
    pickUp: boolean
    /** move の方向 */
    dir: [number, number]
    /** 戦闘での味方の行動。定数で渡す分岐（打撃か防御）では undefined */
    tactic: string | undefined
    /** 戦闘で選ばれたもの。c は行動する味方、m は加わる組 */
    c: number | undefined
    m: number
    enemyFirst: boolean
    dest: Position | undefined
    /** 射撃か KATINO の相手 */
    target: number
    /** 射撃が当たったか */
    hit: boolean
    /** ラウンドの、味方の行動が効いたか */
    works: boolean
    /** 遠隔の KATINO の結果 */
    sleep: Tagged<'AllAsleep' | 'SomeAwake'> | undefined
    /** キャンプで唱えた、続く呪文の ID */
    spell: string | undefined
  }
}

/** 効果の並び順は意味を持たない。モデルでは集合 */
export const bySpell = (a: { spell: string }, b: { spell: string }) => a.spell.localeCompare(b.spell)

/** ITF の値を、普通の値に直す。集合は並べ替えた配列、数と文字列のほかを鍵にする Map は JSON を鍵にする */
function decode(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decode)
  if (typeof value !== 'object' || value === null) return value
  if ('#bigint' in value) return Number(value['#bigint'])
  if ('#tup' in value) return decode(value['#tup'])
  if ('#set' in value) {
    const items = (decode(value['#set']) as unknown[]).map((item) => [JSON.stringify(item), item] as const)
    return items.sort(([a], [b]) => (a < b ? -1 : 1)).map(([, item]) => item)
  }
  if ('#map' in value) {
    const entries = decode(value['#map']) as [unknown, unknown][]
    return new Map(entries.map(([k, v]) => [typeof k === 'object' ? JSON.stringify(k) : k, v]))
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decode(v)]))
}

export function readTraces(): { file: string; states: ModelState[] }[] {
  const files = DIRS.flatMap((dir) =>
    readdirSync(dir)
      .filter((name) => name.endsWith('.itf.json'))
      .sort()
      .map((name) => `${dir}/${name}`),
  )
  return files.map((file) => {
    const { states } = JSON.parse(readFileSync(file, 'utf8')) as {
      states: Record<string, unknown>[]
    }
    return {
      file: file.replace('docs/models/quint/', ''),
      states: states.map((state) => ({
        action: state['mbt::actionTaken'] as string,
        lastAction: state.lastAction as string,
        result: decode(state.lastResult) as ModelState['result'],
        game: decode(state.game) as ModelGame,
        saved: decode(state.saved) as ModelState['saved'],
        picks: picksOf(decode(state['mbt::nondetPicks']) as Record<string, Tagged>),
      })),
    }
  })
}

function picksOf(picks: Record<string, Tagged>): ModelState['picks'] {
  const pick = <T>(name: string, otherwise: T): T =>
    picks[name]?.tag === 'Some' ? (picks[name].value as T) : otherwise
  return {
    wanders: new Map([1, 2, 3, 4].map((id) => [id, pick(`wander${id}`, [0, 0] as [number, number])])),
    sights: pick('sights', []),
    wakes: pick('wakes', []),
    wakers: pick('wakers', []),
    pickUp: pick('pickUp', false),
    dir: pick('dir', [0, 0] as [number, number]),
    tactic: pick<Tagged | undefined>('tactic', undefined)?.tag,
    c: pick<number | undefined>('c', undefined),
    m: pick('m', 0),
    enemyFirst: pick('enemyFirst', false),
    dest: pick<Position | undefined>('dest', undefined),
    target: pick('target', 0),
    hit: pick('hit', false),
    works: pick('works', false),
    sleep: pick<ModelState['picks']['sleep']>('sleep', undefined),
    spell: SPELLS[pick<Tagged>('spell', { tag: '' } as Tagged).tag],
  }
}

// --- 配置（docs/models/quint/spec.qnt の layoutOf）。1マスは [階, x, y] ---
type Spot = [number, number, number]
interface Layout {
  keyItem: Spot
  event: Spot
  townWarp: Spot
  warps: [Spot, Spot]
  registrations: [Spot, Spot]
}
const LAYOUTS: Record<number, Layout> = {
  1: {
    keyItem: [1, 2, 1],
    event: [1, 1, 1],
    townWarp: [2, 3, 1],
    warps: [
      [2, 1, 0],
      [1, 3, 1],
    ],
    registrations: [
      [1, 0, 1],
      [2, 1, 1],
    ],
  },
  2: {
    keyItem: [1, 1, 1],
    event: [1, 0, 1],
    townWarp: [2, 0, 1],
    warps: [
      [2, 3, 1],
      [1, 2, 0],
    ],
    registrations: [
      [1, 1, 0],
      [1, 2, 1],
    ],
  },
  3: {
    keyItem: [1, 0, 1],
    event: [1, 2, 0],
    townWarp: [1, 3, 1],
    warps: [
      [2, 2, 0],
      [2, 0, 1],
    ],
    registrations: [
      [1, 1, 1],
      [1, 2, 1],
    ],
  },
  4: {
    keyItem: [1, 3, 0],
    event: [1, 0, 1],
    townWarp: [2, 2, 1],
    warps: [
      [2, 1, 1],
      [1, 3, 0],
    ],
    registrations: [
      [1, 2, 1],
      [2, 1, 0],
    ],
  },
}
const at = ([depth, x, y]: Spot): Position => ({ depth, x, y })

/** モデルは2階しかないので、規則（INV-07）を満たすように空の階を足して5階にする */
const DEPTHS = [1, 2, 3, 4, 5]
const SPELLS: Record<string, string> = { Mogref: 'mogref', Sopic: 'sopic', Masopic: 'masopic' }

function toFloor(model: ModelState['saved'], depth: number): Floor {
  const layout = LAYOUTS[model.dungeon.layout]
  if (!layout) throw new Error(`知らない配置: ${model.dungeon.layout}`)
  const here = (spot: Spot, present: boolean) => (present && spot[0] === depth ? [at(spot)] : [])
  const row = (text: string) => [text, text]
  return {
    depth,
    width: 4,
    height: 2,
    terrain: row('....'),
    lighting: row('LLLL'),
    explored: row('0000'),
    doors: [],
    traps: [],
    chests: [],
    // 2階の上り階段と、1階の条件つきの下り階段はモデルと同じ。ほかは、足した階をつなぐもの
    stairs: [
      {
        ...{ x: 0, y: 0, direction: 'Up' as const, conditionId: null },
        to: depth === 1 ? null : { depth: depth - 1, x: 3, y: 0 },
      },
      ...(depth < DEPTHS.length
        ? [
            {
              ...{ x: 3, y: 0, direction: 'Down' as const, conditionId: depth === 1 ? 'c1' : null },
              to: { depth: depth + 1, x: 0, y: 0 },
            },
          ]
        : []),
    ],
    collectionItems: [],
    items: [...model.dungeon.itemOnFloor].flatMap(([key, count], index) => {
      const cell = JSON.parse(key) as Position
      if (cell.depth !== depth || count === 0) return []
      return [
        {
          x: cell.x,
          y: cell.y,
          item: { id: 500 + index, definitionId: 'ammo', quantity: count, curseKnown: false },
        },
      ]
    }),
    keyItems: here(layout.keyItem, model.dungeon.hasKeyItem).map(({ x, y }) => ({ x, y, keyItemId: 'k1' })),
    oneTimeEvents: here(layout.event, model.dungeon.hasEventA).map(({ x, y }) => ({ x, y, eventId: 'e1' })),
    repeatableEvents: [
      ...here(layout.townWarp, true).map(({ x, y }) => ({
        ...{ x, y, definitionId: 'town-warp', effect: 'TownWarp' as const, warpDestinationId: null },
      })),
      ...layout.registrations.flatMap((spot, i) =>
        here(spot, true).map(({ x, y }) => ({
          ...{
            x,
            y,
            definitionId: 'warp-registration',
            effect: 'WarpRegistration' as const,
            warpDestinationId: `w${i + 1}`,
          },
        })),
      ),
    ],
    monsters: [...model.monsters]
      // 全滅した組は、モデルでは戦闘を抜けるまで残る。実装では、ラウンドの終わりに除く
      .filter(([, m]) => m.position.depth === depth && m.hp > 0)
      .map(([id, m]) => ({
        id: 100 + id,
        x: m.position.x,
        y: m.position.y,
        letter: 'abcd'[id - 1] ?? '?',
        mode: m.mode.tag,
        friendly: m.friendly,
        boss: id === 4,
        lostSightTurns: m.lostSightTurns,
        dazed: m.dazed,
        // モデルは「1グループ = 1体、1体の hp = 1」
        groups: Array.from({ length: m.hp }, () => ({
          monsterId: `m${id}`,
          identified: false,
          members: [{ hp: 1, status: m.asleep ? ('Asleep' as const) : ('Ok' as const), silenced: false }],
        })),
      })),
  }
}

function toCharacter(id: number, model: ModelCharacter): Character {
  const items = [
    ...Array.from({ length: model.markers }, () => 'marker'),
    ...Array.from({ length: model.ammo }, () => 'ammo'),
  ]
  const points = (mage: number, priest: number) => ({
    Mage: [mage, 0, 0, 0, 0, 0, 0],
    Priest: [priest, 0, 0, 0, 0, 0, 0],
  })
  const priest = model.class.tag === 'Priest'
  return {
    ...character(id, `c${id}`),
    class: model.class.tag,
    status: model.status.tag,
    poisoned: model.poisoned,
    hp: model.hp,
    maxHp: 2,
    mp: priest ? points(0, model.mp) : points(model.mp, 0),
    maxMp: priest ? points(0, 2) : points(2, 0),
    xp: model.xp,
    gold: model.gold,
    abrielUnlocked: model.abrielUnlocked,
    inventory: items.map((definitionId, index) => ({
      item: { id: id * 10 + index, definitionId, quantity: 1, curseKnown: false },
      equipped: false,
    })),
  }
}

/** モデルの状態を Game にする。同じ状態は、いつも同じ Game になる */
export function toGame(model: ModelState['saved'] & Partial<ModelGame>): Game {
  const { scenario, dungeon } = model
  const status = scenario.status.tag
  const mode = model.mode.tag
  const { phase, combat } = model
  const layout = LAYOUTS[dungeon.layout]
  const inDungeon = mode !== 'Town'
  // ボス（d）は編成に使わない（INV-13）。番号との対応を保つため、後で除く
  const letters = 'abcd'.split('')
  return {
    mode,
    phase:
      phase?.tag === 'WarpChoice'
        ? {
            kind: 'WarpChoice',
            warp: `w${(phase.value as { warp: number }).warp}`,
            monstersNext: (phase.value as { monstersNext: boolean }).monstersNext,
          }
        : // 襲われたラウンドを待つ段階は、実装にない（REQ-278）
          { kind: phase?.tag === 'AmbushPhase' ? 'Input' : (phase?.tag ?? 'Input') },
    combat:
      mode === 'Combat' && combat
        ? {
            round: combat.round,
            participants: combat.participants
              .filter((id) => (model.monsters.get(id)?.hp ?? 0) > 0)
              .map((id) => 100 + id),
            wasFriendly: combat.wasFriendly.map((id) => 100 + id),
            summoned: [],
            hiddenCharacters: combat.hiddenCharacters,
            exposedCharacters: [],
            deadAtStart: combat.deadAtStart,
            effects: model.activeEffects
              .filter((e) => e.duration.tag === 'CombatOnly')
              .map((e) => SPELLS[e.spell.tag] ?? ''),
            barriers: { partyScreen: 0, partyFizzle: 0, foeScreen: 0 },
            drained: [],
            acChanges: [],
            hasted: [],
            quickened: [],
            sharpened: [],
            risen: [],
            decrees: [],
            bossWishes: 0,
            immuneUntil: null,
            surprised: false,
            ...(combat.formation.length > 0 && { formation: combat.formation }),
            line: combat.participants.flatMap((id) =>
              Array.from({ length: model.monsters.get(id)?.hp ?? 0 }, (_, group) => ({
                monsterParty: 100 + id,
                group,
              })),
            ),
            beaten: [],
            fallen: [],
            poisonedElsewhere: [],
            // モデルでは、全滅した組の数だけ経験値を得る。1人あたり 1 以上になるように、多めにする
            xp: 10 * combat.participants.filter((id) => (model.monsters.get(id)?.hp ?? 0) === 0).length,
          }
        : null,
    turn: model.turn,
    rngState: [1, 2, 3, 4],
    nextId: 1000,
    roster: [...model.roster].map(([id, c]) => toCharacter(id, c)),
    party: {
      members: model.party,
      position: inDungeon ? model.position : null,
      activeEffects: model.activeEffects
        .flatMap((e) =>
          e.duration.tag === 'CombatOnly'
            ? []
            : [
                {
                  spell: SPELLS[e.spell.tag] ?? '',
                  duration: e.duration.tag,
                  remainingTurns: e.duration.tag === 'WholeExpedition' ? null : e.remainingTurns,
                },
              ],
        )
        .toSorted(bySpell),
    },
    commissionBoard: COMMISSIONS,
    guildTrust: trustOf('Trusted'),
    shopStock: ['marker', 'ammo'].map((definitionId) => ({ definitionId, quantity: null })),
    scenario:
      status === 'NoScenario'
        ? null
        : {
            status,
            commission: ACCEPTED,
            honors: true,
            floorCount: DEPTHS.length,
            goal: {
              definitionId: 'captive-princess',
              requires: [],
              boss: { monsterId: 'm4', defeated: (model.monsters.get(4)?.hp ?? 0) === 0 },
              target: null,
              treasure: null,
            },
            letterMap: DEPTHS.flatMap((depth) =>
              letters
                .map((letter, i) => ({
                  depth,
                  letter,
                  formation: [{ monsterId: `m${i + 1}`, min: 1, max: 2 }],
                  strongWanderer: false,
                }))
                .filter(({ letter }) => letter !== 'd'),
            ),
            keyItems: [
              {
                id: 'k1',
                definitionId: 'bronze-key',
                state: scenario.usedKeyItems.includes('K1')
                  ? 'Used'
                  : scenario.heldKeyItems.includes('K1')
                    ? 'Held'
                    : 'NotFound',
              },
            ],
            collectionItems: [],
            events: [
              {
                id: 'e1',
                definitionId: 'old-hermit',
                grants: [],
                occurred: scenario.occurredEvents.includes('E1'),
              },
            ],
            conditions: [{ id: 'c1', requires: ['k1'], achieved: scenario.achieved.includes('C1') }],
            warpDestinations: [1, 2].map((id) => ({
              id: `w${id}`,
              definitionId: 'moon-altar',
              registered: scenario.registeredWarps.includes(id),
            })),
          },
    dungeon:
      status === 'NoScenario' || !layout
        ? null
        : {
            entrance: { depth: 1, x: 0, y: 0 },
            floors: DEPTHS.map((depth) => toFloor(model, depth)),
            elevators: [],
            warpPoints: layout.warps.map((spot, i) => ({
              warpDestinationId: `w${i + 1}`,
              position: at(spot),
            })),
            goalAt: { depth: 2, x: 3, y: 0 },
            markers: dungeon.markerPlacedAt,
          },
  }
}

/**
 * モデルの部屋の仕切り（x が 0 のマスと、1 以上のマスの間）を、壁とドアにした地図に直す。
 * モンスターの行動だけに使うので、階段や品の位置は直さない
 */
export function withWalls(game: Game): Game {
  if (!game.dungeon) return game
  const shift = <T extends { readonly x: number }>(cell: T): T => ({
    ...cell,
    x: cell.x + (cell.x > 0 ? 1 : 0),
  })
  const widen = (rows: readonly string[]) => rows.map((row) => `${row.slice(0, 1)}${row}`)
  const { position } = game.party
  return {
    ...game,
    party: { ...game.party, position: position && shift(position) },
    dungeon: {
      ...game.dungeon,
      floors: game.dungeon.floors.map((floor) => ({
        ...floor,
        width: floor.width + 1,
        terrain: ['.+...', '.|...'],
        lighting: widen(floor.lighting),
        explored: widen(floor.explored),
        doors: [{ x: 1, y: 0, hidden: false, locked: false, conditionId: null }],
        repeatableEvents: floor.repeatableEvents.map(shift),
        monsters: floor.monsters.map(shift),
      })),
    },
  }
}
