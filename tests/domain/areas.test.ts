import { describe, expect, test } from 'vitest'
import { mapAreas } from '../../src/domain/areas.ts'
import { digPit, draw } from './dungeons.ts'

function areasOf(...maps: string[][]) {
  const { dungeon, at } = draw(...maps)
  const areas = mapAreas(dungeon)
  return { areas, node: (mark: string) => areas.at(at(mark)) }
}

describe('区画（用語集の Area）', () => {
  test('部屋と道は、ドアがなければ1つの区画になる', () => {
    const { areas, node } = areasOf(['-----   ', '|<..A##B', '-----   '])
    expect(node('B')).toBe(node('A'))
    expect(areas.count).toBe(1)
  })

  test('ドアは区画を分け、ドアのマス自体はどちらの区画でもない', () => {
    const { areas, node } = areasOf(['-------', '|<A+B.|', '-------'])
    expect(node('A')).not.toBe(node('B'))
    const door = areas.at({ depth: 1, x: 3, y: 1 })
    expect([node('A'), node('B')]).not.toContain(door)
    expect([node('A'), door, node('B')].map((n) => areas.kindOf[n ?? -1])).toEqual(['Area', 'Door', 'Area'])
  })

  test('角を斜めにすり抜けられないので、斜めに触れるだけのマスは別の区画', () => {
    const { node } = areasOf(['<A--', '--B.'])
    expect(node('A')).not.toBe(node('B'))
  })

  test('街へのワープ地点は通り抜けられず、道をふさぐ', () => {
    const { areas, node } = areasOf(['<AWB'])
    expect(node('A')).not.toBe(node('B'))
    expect(areas.kindOf[node('W') ?? -1]).toBe('TownWarp')
  })

  test('街へのワープ地点を回り込めるなら、1つの区画のまま', () => {
    const { node } = areasOf(['<AWB', '....'])
    expect(node('A')).toBe(node('B'))
  })

  test('階が違えば別の区画で、階の番号を引ける', () => {
    const { areas, node } = areasOf(['<A>'], ['<B.'])
    expect(node('A')).not.toBe(node('B'))
    expect([node('A'), node('B')].map((n) => areas.depthOf[n ?? -1])).toEqual([1, 2])
  })

  test('落とし穴のマスは、別の番号になり、道をふさぐ', () => {
    const { dungeon, at } = draw(['<AP.'], ['<...'])
    digPit(dungeon, at('P'), { depth: 2, x: 1, y: 0 })
    const areas = mapAreas(dungeon)
    expect(areas.kindOf[areas.at(at('P')) ?? -1]).toBe('Pit')
    expect(areas.at(at('A'))).not.toBe(areas.at({ depth: 1, x: 3, y: 0 }))
  })

  test('階段、落とし穴でない罠、キーアイテムのマスは区画を分けない', () => {
    const { node } = areasOf(['A<>B'], ['<...'])
    expect(node('A')).toBe(node('B'))
  })

  test('壁、岩、地図の外、ない階には区画がない', () => {
    const { areas } = areasOf(['< |'])
    for (const position of [
      { depth: 1, x: 1, y: 0 },
      { depth: 1, x: 2, y: 0 },
      { depth: 1, x: 3, y: 0 },
      { depth: 1, x: 0, y: 1 },
      { depth: 2, x: 0, y: 0 },
    ]) {
      expect(areas.at(position)).toBeUndefined()
    }
  })
})
