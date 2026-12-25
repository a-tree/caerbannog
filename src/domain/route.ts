import { canStep, doorAt, STEPS, type Cell, type FloorView } from './cells.ts'

// モンスターの歩ける道

/** モンスターが、隣のマスへ通れるか。施錠か通行条件のあるドアは通れない */
export function canPass(floor: FloorView, from: Cell, to: Cell): boolean {
  if (!canStep(floor, from, to)) return false
  const door = doorAt(floor, to)
  return !door || (!door.locked && door.conditionId === null)
}

/**
 * target まで歩くマスの数。1マスずつ遠くへ調べ、isEnough になったらやめる。steps は、そこまでに調べた遠さ。
 * ほかのモンスターは、いないものとする
 */
export function stepsTo(
  floor: FloorView,
  target: Cell,
  isEnough: (steps: number, found: ReadonlyMap<string, number>) => boolean,
): ReadonlyMap<string, number> {
  const found = new Map([[keyOf(target), 0]])
  let ring = [target]
  for (let steps = 0; ring.length > 0 && !isEnough(steps, found); steps++) {
    const next: Cell[] = []
    for (const cell of ring) {
      for (const beside of around(cell)) {
        if (found.has(keyOf(beside)) || !canPass(floor, cell, beside)) continue
        found.set(keyOf(beside), steps + 1)
        next.push(beside)
      }
    }
    ring = next
  }
  return found
}
export const keyOf = ({ x, y }: Cell): string => `${x},${y}`
export const around = ({ x, y }: Cell): Cell[] =>
  Object.values(STEPS).map(({ dx, dy }) => ({ x: x + dx, y: y + dy }))
