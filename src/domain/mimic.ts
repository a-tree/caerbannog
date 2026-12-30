import { mapAreas } from './areas.ts'
import { isGround, isSameCell, monsterAt, placeOf, withFloor, type Cell, type FloorView } from './cells.ts'
import type { Game } from './game.ts'
import { freshMonsters } from './monsters.ts'
import { pursue } from './pursuit.ts'
import { accept, type Accepted, type Context } from './result.ts'
import { keyOf, stepsTo } from './route.ts'
import type { Tables } from './tables.ts'
import { vacanciesAt } from './vacancy.ts'

// 宝箱に化けたモンスター（REQ-274〜276）。置くのは treasure.ts、正体が分かるきっかけは chest.ts

type Chest = FloorView['chests'][number]
/** 正体を現した組の番号も返す */
export interface Revealed extends Accepted {
  readonly monsterParty: number
}

/** 正体を現す（REQ-275）。宝箱は消え、追ってくる組になる。見破られた turn には動けない */
export function reveal(game: Game, chest: Chest, monsterId: string, context: Context): Revealed {
  const { dungeon, position, floor } = placeOf(game)
  const { x, y } = cellFor(game, chest)
  const id = game.nextId
  const party = pursue(
    {
      ...{ id, x, y, letter: letterFor(game, context.tables), mode: 'Hostile', mimic: true },
      ...{ friendly: false, boss: false, lostSightTurns: 0, dazed: true },
      // 何なのかは、もう分かっている
      groups: [{ monsterId, identified: true, members: freshMonsters(monsterId, 1, context) }],
    },
    position,
  )
  const chests = floor.chests.filter((other) => other !== chest)
  const monsters = [...floor.monsters, party]
  const revealed = accept(
    { ...game, nextId: id + 1, dungeon: withFloor(dungeon, { ...floor, chests, monsters }) },
    [{ type: 'MimicRevealed' }],
  )
  return { ...revealed, monsterParty: id }
}

/**
 * 正体を現すマス。宝箱のマスにパーティかほかのモンスターがいれば、歩いて最も近い空きマスにする（INV-15）。
 * 同じ近さなら左、次に上を選ぶ。区画の最後の空きマスは、ふさがない（REQ-164）
 */
function cellFor(game: Game, chest: Cell): Cell {
  const { dungeon, position, floor } = placeOf(game)
  const areas = mapAreas(dungeon)
  const steps = stepsTo(floor, chest, () => false)
  const farness = (cell: Cell) => steps.get(keyOf(cell)) ?? Infinity
  const found = floor.terrain
    .flatMap((row, y) => Array.from(row, (_, x) => ({ x, y })))
    .filter((cell) => isGround(floor, cell) && !isSameCell(cell, position) && !monsterAt(floor, cell))
    // 無限大どうしの差は計算できないので、比べてから引く
    .sort((a, b) => (farness(a) === farness(b) ? a.x - b.x || a.y - b.y : farness(a) - farness(b)))
    .find((cell) => (vacanciesAt(areas, floor, cell) ?? 0) > 1)
  if (!found) throw new Error('階に空きマスがない')
  return found
}

const LETTERS = Array.from('abcdefghijklmnopqrstuvwxyz')
/** 決まった文字。文字を空けておくようになる前に始めたシナリオで、編成に使われていれば、空いている文字にする（INV-13） */
function letterFor(game: Game, { treasures, scenarioParts }: Tables): string {
  const { position, scenario } = placeOf(game)
  const used = new Set([
    ...scenario.letterMap.filter(({ depth }) => depth === position.depth).map(({ letter }) => letter),
    ...scenarioParts.goals.flatMap(({ boss }) => boss?.letter ?? []),
  ])
  const letter = [treasures.mimic.letter, ...LETTERS].find((candidate) => !used.has(candidate))
  if (letter === undefined) throw new Error('空いている文字がない')
  return letter
}
