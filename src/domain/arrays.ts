/** 必ずあるはずの要素を取り出す。なければプログラムの誤り */
export function itemAt<T>(items: readonly T[], index: number): T {
  const item = items[index]
  if (item === undefined) throw new Error(`${index} 番目がない`)
  return item
}
