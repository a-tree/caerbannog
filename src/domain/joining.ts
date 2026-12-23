import { itemAt } from './arrays.ts'

// 0 から count - 1 までの番号の付いたものを、組で結んでいくときのつながり

export interface Joint {
  readonly first: number
  readonly second: number
}

/** 番号ごとの、つながっているまとまりの印。同じまとまりなら同じ値 */
export function groupsOf(count: number, joints: readonly Joint[]): number[] {
  return joints.reduce(
    merge,
    Array.from({ length: count }, (_, number) => number),
  )
}
function merge(groups: readonly number[], { first, second }: Joint): number[] {
  const kept = itemAt(groups, first)
  const gone = itemAt(groups, second)
  return groups.map((group) => (group === gone ? kept : group))
}

/** 前から順に、まだつながっていないものを結ぶ組だけを選ぶ。全体をつなぐ最少の組になる */
export function spanningTree<J extends Joint>(count: number, joints: readonly J[]): J[] {
  const tree: J[] = []
  let groups = groupsOf(count, [])
  for (const joint of joints) {
    if (itemAt(groups, joint.first) === itemAt(groups, joint.second)) continue
    tree.push(joint)
    groups = merge(groups, joint)
  }
  return tree
}
