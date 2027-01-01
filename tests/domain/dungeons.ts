import type { Dungeon, Floor, Position, Scenario } from '../../src/generated/save-data.ts'

/** 地形だけの、明るい階 */
export function emptyFloor(depth: number, terrain: readonly string[]): Floor {
  const width = terrain[0]?.length ?? 0
  return {
    depth,
    width,
    height: terrain.length,
    terrain: [...terrain],
    lighting: terrain.map(() => 'L'.repeat(width)),
    explored: terrain.map(() => '0'.repeat(width)),
    doors: [],
    traps: [],
    chests: [],
    stairs: [],
    items: [],
    keyItems: [],
    collectionItems: [],
    oneTimeEvents: [],
    repeatableEvents: [],
    monsters: [],
  }
}

/**
 * 文字の地図から形状を作る。階ごとに1つの地図で、` .#-|+` のほかの文字は、床の上の印になる。
 * - `<` `>` は階段。それぞれ、上の階の最初の `>` と、下の階の最初の `<` に着く。地下1階の `<` は街へ出て、入口にもなる
 * - `W` は街へのワープ地点。`G` は目的の場所（なければ入口）
 * - ほかの文字は、at で場所を引くための印
 */
export function draw(...maps: readonly (readonly string[])[]): {
  dungeon: Dungeon
  at: (mark: string) => Position
} {
  const spots = maps.flatMap((rows, i) =>
    rows.flatMap((row, y) => Array.from(row, (mark, x) => ({ mark, position: { depth: i + 1, x, y } }))),
  )
  const find = (mark: string, depth?: number) =>
    spots.find((s) => s.mark === mark && (depth === undefined || s.position.depth === depth))?.position
  const at = (mark: string): Position => {
    const position = find(mark)
    if (!position) throw new Error(`地図に ${mark} がない`)
    return position
  }
  const floors = maps.map((rows, i): Floor => {
    const depth = i + 1
    const width = rows[0]?.length ?? 0
    if (rows.some((row) => row.length !== width)) throw new Error(`${depth} 階の行の長さが違う`)
    const marked = (mark: string) =>
      spots
        .filter((s) => s.mark === mark && s.position.depth === depth)
        .map(({ position: { x, y } }) => ({ x, y }))
    return {
      ...emptyFloor(
        depth,
        rows.map((row) => row.replace(/[^ .#\-|+]/g, '.')),
      ),
      doors: marked('+').map((cell) => ({ ...cell, hidden: false, locked: false, conditionId: null })),
      stairs: [
        ...marked('<').map((cell) => ({
          ...cell,
          direction: 'Up' as const,
          to: depth === 1 ? null : (find('>', depth - 1) ?? null),
          conditionId: null,
        })),
        ...marked('>').map((cell) => ({
          ...cell,
          direction: 'Down' as const,
          to: find('<', depth + 1) ?? null,
          conditionId: null,
        })),
      ],
      repeatableEvents: marked('W').map((cell) => ({
        ...cell,
        definitionId: 'town-warp',
        effect: 'TownWarp' as const,
        warpDestinationId: null,
      })),
    }
  })
  const entrance = at('<')
  return {
    dungeon: { entrance, floors, elevators: [], warpPoints: [], goalAt: find('G') ?? entrance, markers: [] },
    at,
  }
}

export function floorAt(dungeon: Dungeon, { depth }: Position): Floor {
  const floor = dungeon.floors[depth - 1]
  if (!floor) throw new Error(`${depth} 階がない`)
  return floor
}
const sameCell = (a: { x: number; y: number }, b: Position) => a.x === b.x && a.y === b.y

/** そのマスのドアか階段に、通行条件を付ける */
export function lock(dungeon: Dungeon, position: Position, conditionId: string): void {
  const { doors, stairs } = floorAt(dungeon, position)
  const found = [...doors, ...stairs].find((cell) => sameCell(cell, position))
  if (!found) throw new Error('ドアも階段もない')
  found.conditionId = conditionId
}
export function putKeyItem(dungeon: Dungeon, { depth, x, y }: Position, keyItemId: string): void {
  floorAt(dungeon, { depth, x, y }).keyItems.push({ x, y, keyItemId })
}
export function putEvent(dungeon: Dungeon, { depth, x, y }: Position, eventId: string): void {
  floorAt(dungeon, { depth, x, y }).oneTimeEvents.push({ x, y, eventId })
}
export function digPit(dungeon: Dungeon, from: Position, dropsTo: Position): void {
  floorAt(dungeon, from).traps.push({ x: from.x, y: from.y, trapType: 'pit', state: 'Hidden', dropsTo })
}

/** 条件ごとに必要なものを並べたシナリオ。挙げた ID のうち k で始まるものがキーアイテム、e で始まるものがイベントA */
export function scenarioWith(
  conditions: Record<string, string[]>,
  { goal = [], grants = {} }: { goal?: string[]; grants?: Record<string, string[]> } = {},
): Scenario {
  const ids = new Set([
    ...Object.values(conditions).flat(),
    ...goal,
    ...Object.keys(grants),
    ...Object.values(grants).flat(),
  ])
  return {
    status: 'Active',
    commission: null,
    honors: true,
    floorCount: 5,
    goal: { definitionId: 'captive-princess', requires: goal, boss: null, target: null, treasure: null },
    letterMap: [],
    keyItems: [...ids]
      .filter((id) => id.startsWith('k'))
      .map((id) => ({ id, definitionId: 'bronze-key', state: 'NotFound' })),
    collectionItems: [],
    events: [...ids]
      .filter((id) => id.startsWith('e'))
      .map((id) => ({ id, definitionId: 'old-hermit', grants: grants[id] ?? [], occurred: false })),
    conditions: Object.entries(conditions).map(([id, requires]) => ({ id, requires, achieved: false })),
    warpDestinations: [],
  }
}
