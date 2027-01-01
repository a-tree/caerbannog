import type { Character, Floor, MonsterParty, SaveData } from '../../src/generated/save-data.ts'

const position = () => ({ depth: 1, x: 1, y: 1 })
const LAST = 5

/** 1列だけの階。左から、上り階段、下り階段、ワープ先の登録、宝箱とモンスター、イベントA かボス、落とし穴 */
function floor(depth: number): Floor {
  return {
    depth,
    width: 8,
    height: 3,
    terrain: ['--------', '|......|', '--------'],
    lighting: ['LLLLLLLL', 'LLDZLLLL', 'LLLLLLLL'],
    explored: ['00000000', '01000000', '00000000'],
    doors: [],
    traps: [
      { x: 6, y: 1, trapType: 'pit', state: 'Hidden' as const, dropsTo: { depth: depth + 1, x: 3, y: 1 } },
    ].filter(() => depth < LAST),
    chests: [{ x: 4, y: 1, trap: null, opened: false, gold: 10, items: [] }],
    stairs: [
      { x: 1, y: 1, direction: 'Up' as const, to: depth === 1 ? null : { depth: depth - 1, x: 2, y: 1 } },
      { x: 2, y: 1, direction: 'Down' as const, to: { depth: depth + 1, x: 1, y: 1 } },
    ]
      .filter(({ direction }) => direction === 'Up' || depth < LAST)
      .map((stairs) => ({ ...stairs, conditionId: null })),
    items: [],
    keyItems: [],
    collectionItems: [],
    oneTimeEvents: depth === 1 ? [{ x: 5, y: 1, eventId: 'e1' }] : [],
    repeatableEvents:
      depth === 2
        ? [
            {
              x: 3,
              y: 1,
              definitionId: 'warp-registration',
              effect: 'WarpRegistration',
              warpDestinationId: 'w1',
            },
          ]
        : [],
    monsters: [
      {
        id: 100 + depth,
        x: 4,
        y: 1,
        letter: 'a',
        mode: 'IdleAsleep',
        friendly: false,
        boss: false,
        lostSightTurns: 0,
        dazed: false,
        groups: [
          { monsterId: 'm1', identified: false, members: [{ hp: 3, status: 'Asleep', silenced: false }] },
        ],
      },
      ...(depth === LAST ? [boss()] : []),
    ],
  }
}

function boss(): MonsterParty {
  return {
    id: 199,
    x: 5,
    y: 1,
    letter: 'R',
    mode: 'IdleWandering',
    friendly: false,
    boss: true,
    lostSightTurns: 0,
    dazed: false,
    groups: [
      { monsterId: 'rabbit', identified: false, members: [{ hp: 50, status: 'Ok', silenced: false }] },
    ],
  }
}

export function character(id: number, name: string): Character {
  const points = () => ({ Mage: [2, 0, 0, 0, 0, 0, 0], Priest: [0, 0, 0, 0, 0, 0, 0] })
  return {
    id,
    name,
    race: 'Elf',
    alignment: 'Good',
    class: 'Mage',
    attributes: { strength: 8, iq: 12, piety: 10, vitality: 8, agility: 9, luck: 6 },
    age: 18,
    level: 1,
    xp: 0,
    hp: 4,
    maxHp: 4,
    mp: points(),
    maxMp: points(),
    knownSpells: ['katino'],
    gold: 100,
    inventory: [
      { item: { id: 1000 + id, definitionId: 'staff', quantity: 1, curseKnown: false }, equipped: true },
    ],
    status: 'Ok',
    poisoned: false,
    silenced: false,
    abrielUnlocked: false,
    honored: false,
  }
}

/** キャンプ中の、形式も不変条件も正しいセーブデータ。値そのものに意味はない */
export function sampleSave(): SaveData {
  return {
    formatVersion: 7,
    settings: { messageSeconds: 1 },
    game: {
      mode: 'Camp',
      turn: 12,
      rngState: [1, 2, 3, 4],
      nextId: 2000,
      roster: [character(1, '魔法使いティム')],
      party: {
        members: [1],
        position: position(),
        activeEffects: [{ spell: 'milwa', duration: 'LongTurns', remainingTurns: 200 }],
      },
      shopStock: [{ definitionId: 'staff', quantity: null }],
      // ギルドができる前に始めて、まだギルドを開いていない。依頼のあるデータは tests/domain/commissions.ts
      commissionBoard: [],
      guildTrust: trustOf('Newcomer'),
      scenario: {
        status: 'Active',
        commission: null,
        honors: true,
        floorCount: 5,
        goal: {
          definitionId: 'captive-princess',
          requires: ['k1'],
          boss: { monsterId: 'rabbit', defeated: false },
          target: null,
          treasure: null,
        },
        letterMap: [1, 2, 3, 4, 5].map((depth) => ({
          depth,
          letter: 'a',
          formation: [{ monsterId: 'm1', min: 1, max: 3 }],
          strongWanderer: false,
        })),
        keyItems: [{ id: 'k1', definitionId: 'bronze-key', state: 'NotFound' }],
        collectionItems: [],
        events: [{ id: 'e1', definitionId: 'old-hermit', grants: ['k1'], occurred: false }],
        conditions: [{ id: 'c1', requires: ['k1'], achieved: false }],
        warpDestinations: [{ id: 'w1', definitionId: 'moon-altar', registered: false }],
      },
      dungeon: {
        entrance: position(),
        floors: [1, 2, 3, 4, 5].map(floor),
        elevators: [],
        warpPoints: [{ warpDestinationId: 'w1', position: { depth: 2, x: 3, y: 1 } }],
        goalAt: { depth: 5, x: 3, y: 1 },
        markers: [position()],
      },
    },
  }
}

/** ギルドの信頼。数は、その段階に進んだばかりのものとは限らない */
export function trustOf(
  stage: SaveData['game']['guildTrust']['stage'],
  reports: Partial<SaveData['game']['guildTrust']['reports']> = {},
  solvedOmens: readonly string[] = [],
): SaveData['game']['guildTrust'] {
  const none = { minor: 0, main: 0, evilWizard: 0, rabbitSlaying: 0, beastSlaying: 0 }
  return { stage, reports: { ...none, ...reports }, solvedOmens: [...solvedOmens] }
}
