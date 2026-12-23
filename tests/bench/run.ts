import { mapAreas } from '../../src/domain/areas.ts'
import { judge } from '../../src/domain/judgement.ts'
import { draw } from '../domain/dungeons.ts'
import { random, sample } from './graphs.ts'

// ダンジョンの合否判定（docs/design/dungeon-generation.md）の計算量を測る。実行: task bench:judgement

function measure(run: (i: number) => void, times = 15): { median: number; max: number } {
  for (let i = 0; i < 5; i++) run(i)
  const ms = Array.from({ length: times }, (_, i) => {
    const t = performance.now()
    run(i)
    return performance.now() - t
  }).sort((a, b) => a - b)
  return { median: ms[times >> 1]!, max: ms[times - 1]! }
}
const f = (x: number): string => x.toFixed(1)

console.log('判定（10階。ms は 中央値 / 最大）')
console.log('| 1階の区画 | 要素 | 条件 | 階段に条件 | 扉に条件 | 結果 |')
console.log('| --- | --- | --- | --- | --- | --- |')
for (const areasPerFloor of [20, 80]) {
  for (const [elements, conditions] of [
    [4, 3],
    [8, 4],
    [10, 5],
    [12, 6],
  ] as const) {
    const verdicts = new Set<string>()
    const cells = (['stairs', 'doors'] as const).map((layout) => {
      const { median, max } = measure((i) => {
        const graph = sample({ floors: 10, areasPerFloor, elements, conditions, layout, seed: i + 1 })
        verdicts.add(judge(graph) ?? '合格')
      })
      return `${f(median)} / ${f(max)}`
    })
    console.log(
      `| ${areasPerFloor} | ${elements} | ${conditions} | ${cells.join(' | ')} | ${[...verdicts].join(', ')} |`,
    )
  }
}

/** 3割が壁の、でたらめな地図 */
function noise(width: number, height: number, seed: number): string[] {
  const rnd = random(seed)
  return Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => (x + y === 0 ? '<' : rnd() < 0.3 ? ' ' : '.')).join(''),
  )
}
console.log('\n区画の塗り分け（10階ぶん）')
for (const [w, h] of [
  [80, 24],
  [120, 60],
] as const) {
  const { dungeon } = draw(...Array.from({ length: 10 }, (_, d) => noise(w, h, d + 1)))
  const { median, max } = measure(() => mapAreas(dungeon))
  console.log(`${w}×${h}: ${f(median)} / ${f(max)} ms`)
}
