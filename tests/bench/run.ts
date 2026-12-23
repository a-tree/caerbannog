import { judge, labelAreas, sample } from './judgement.ts'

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
console.log('| 1階の区画 | 品とイベント | 条件 | 状態の数 | ms | 結果 |')
console.log('| --- | --- | --- | --- | --- | --- |')
for (const areas of [20, 80]) {
  for (const [elements, conditions] of [
    [4, 3],
    [8, 4],
    [10, 5],
    [12, 6],
  ] as const) {
    const verdicts = new Set<string>()
    const { median, max } = measure((i) => {
      verdicts.add(judge(sample(10, areas, elements, conditions, i + 1)))
    })
    console.log(
      `| ${areas} | ${elements} | ${conditions} | ${areas * 10 * 2 ** elements} | ${f(median)} / ${f(max)} | ${[...verdicts].join(', ')} |`,
    )
  }
}

console.log('\n区画の塗り分け（10階ぶん）')
for (const [w, h] of [
  [80, 24],
  [120, 60],
] as const) {
  const { median, max } = measure((i) => {
    for (let d = 0; d < 10; d++) labelAreas(w, h, i * 10 + d)
  })
  console.log(`${w}×${h}: ${f(median)} / ${f(max)} ms`)
}
