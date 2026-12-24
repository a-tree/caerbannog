/** 並べ替えで1人選んだ後の状態。order は、全員の順が決まったときだけ入る */
export interface Picking {
  readonly picked: readonly number[]
  readonly order: readonly number[] | null
}

/** 先頭から順に1人ずつ選ぶ。残りが1人になったら、その者は最後に決まる（docs/design/ui.md） */
export function pickNext(members: readonly number[], picked: readonly number[], id: number): Picking {
  const next = [...picked, id]
  const rest = members.filter((member) => !next.includes(member))
  return { picked: next, order: rest.length <= 1 ? [...next, ...rest] : null }
}
