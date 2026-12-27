import type { Game } from '../../src/domain/game.ts'
import type {
  Character,
  Dungeon,
  MonsterParty,
  Position,
  SaveData,
  Scenario,
} from '../../src/generated/save-data.ts'
import { draw, scenarioWith } from './dungeons.ts'
import { gameIn } from './games.ts'

/** 地下1階の地図の下に、条件のない階を足して5階にする */
const BELOW = [...Array.from({ length: 3 }, () => ['----', '|<>|', '----']), ['-----', '|<.G|', '-----']]

export interface Walk {
  readonly game: Game
  readonly at: (mark: string) => Position
}
export interface Parts {
  readonly save: SaveData['game']
  readonly dungeon: Dungeon
  readonly floor: Dungeon['floors'][number]
  readonly scenario: Scenario
  readonly first: Character
  readonly at: (mark: string) => Position
}

/**
 * 地下1階を文字の地図で描き、`@` に立つ `Exploration` のゲームを作る。地図には `<` と `>` が要る。
 * 明るさは、指定がなければ全て Lit。edit は元のデータを書き換える
 */
export function walkIn(
  rows: readonly string[],
  edit: (parts: Parts) => void = () => undefined,
  {
    lighting,
    scenario = scenarioWith({}),
    mode = 'Exploration',
  }: { lighting?: readonly string[]; scenario?: Scenario; mode?: 'Exploration' | 'Camp' | 'Town' } = {},
): Walk {
  const { dungeon, at } = draw(rows, ...BELOW)
  const game = gameIn(mode, (save) => {
    const [floor] = dungeon.floors
    const [first] = save.roster
    if (!floor || !first) throw new Error('見本がおかしい')
    if (lighting) floor.lighting = [...lighting]
    save.dungeon = dungeon
    save.scenario = scenario
    save.party.position = mode === 'Town' ? null : at('@')
    save.party.activeEffects = []
    edit({ save, dungeon, floor, scenario, first, at })
  })
  return { game, at }
}

export const floorOf = (game: Game, depth = 1) => {
  const floor = game.dungeon?.floors[depth - 1]
  if (!floor) throw new Error(`${depth} 階がない`)
  return floor
}

/** 眠っているモンスターパーティ。文字 a の編成があるシナリオで使う */
export const monster = (id: number, x: number, y: number): MonsterParty => ({
  ...{ id, x, y, letter: 'a', mode: 'IdleAsleep', friendly: false, boss: false, lostSightTurns: 0 },
  ...{ dazed: false },
  groups: [{ monsterId: 'm1', identified: false, members: [{ hp: 3, status: 'Asleep', silenced: false }] }],
})
export function scenarioWithMonsters(conditions: Record<string, string[]> = {}): Scenario {
  const formation = [{ monsterId: 'm1', min: 1, max: 1 }]
  return {
    ...scenarioWith(conditions),
    letterMap: [{ depth: 1, letter: 'a', formation, strongWanderer: false }],
  }
}
