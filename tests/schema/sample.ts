import type { Character, Floor, SaveData } from '../../src/generated/save-data.ts'

const position = { depth: 1, x: 1, y: 1 }

function floor(depth: number): Floor {
  return {
    depth,
    width: 5,
    height: 3,
    terrain: ['-----', '|...|', '-----'],
    lighting: ['LLLLL', 'LLDZL', 'LLLLL'],
    explored: ['00000', '01000', '00000'],
    doors: [],
    traps: [{ x: 2, y: 1, trapType: 'pit', state: 'Hidden', dropsTo: { depth: 2, x: 1, y: 1 } }],
    chests: [{ x: 3, y: 1, trap: null, opened: false, gold: 10, items: [] }],
    stairs: [{ x: 1, y: 1, direction: 'Up', to: null, conditionId: null }],
    items: [],
    keyItems: [],
    oneTimeEvents: [],
    repeatableEvents: [],
    monsters: [
      {
        id: 3,
        x: 3,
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
    ],
  }
}

export function character(id: number, name: string): Character {
  const points = { Mage: [2, 0, 0, 0, 0, 0, 0], Priest: [0, 0, 0, 0, 0, 0, 0] }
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
    mp: points,
    maxMp: points,
    knownSpells: ['katino'],
    gold: 100,
    inventory: [{ item: { id: 2, definitionId: 'i1', quantity: 1, curseKnown: false }, equipped: true }],
    status: 'Ok',
    poisoned: false,
    silenced: false,
    abrielUnlocked: false,
  }
}

/** キャンプ中の、形式の正しいセーブデータ。値そのものに意味はない */
export function sampleSave(): SaveData {
  return {
    formatVersion: 1,
    game: {
      mode: 'Camp',
      turn: 12,
      consecutiveRests: 0,
      rngState: [1, 2, 3, 4],
      nextId: 4,
      roster: [character(1, '魔法使いティム')],
      party: {
        members: [1],
        position,
        activeEffects: [{ spell: 'milwa', duration: 'LongTurns', remainingTurns: 200 }],
      },
      shopStock: [{ definitionId: 'i1', quantity: null }],
      scenario: {
        status: 'Active',
        floorCount: 5,
        goal: {
          definitionId: 'g1',
          requires: ['k1'],
          boss: { monsterId: 'rabbit', defeated: false },
          treasure: null,
        },
        letterMap: [
          { depth: 1, letter: 'a', formation: [{ monsterId: 'm1', min: 1, max: 3 }], fromRest: false },
        ],
        keyItems: [{ id: 'k1', definitionId: 'key', state: 'NotFound' }],
        events: [{ id: 'e1', definitionId: 'gift', grants: ['k1'], occurred: false }],
        conditions: [{ id: 'c1', requires: ['k1'], achieved: false }],
        warpDestinations: [{ id: 'w1', definitionId: 'shrine', registered: false }],
      },
      dungeon: {
        entrance: position,
        floors: [1, 2, 3, 4, 5].map(floor),
        elevators: [],
        warpPoints: [{ warpDestinationId: 'w1', position }],
        goalAt: { depth: 5, x: 3, y: 1 },
        markers: [position],
      },
    },
  }
}
