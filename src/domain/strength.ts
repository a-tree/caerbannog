import type { Commission, Scenario } from '../generated/save-data.ts'
import type { DeepReadonly } from './game.ts'

// 階ごとの強さ（REQ-293）。敵の出現階（T-09）、宝箱と床の品の段階（T-13）、逃走の難しさを、これで決める

/** 強さを決めるもの。依頼の中身の決まっていない、ギルドができる前のシナリオでは、commission が null */
export type Graded = Pick<DeepReadonly<Scenario>, 'floorCount'> & {
  readonly commission: Pick<DeepReadonly<Commission>, 'strengthRange' | 'capsStrength'> | null
}

/** 強さの最も深い値。原典の階数で、T-09 の出現階と T-13 の宝箱の段階の行数と同じ */
const DEEPEST = 10
const WHOLE: NonNullable<Graded['commission']> = {
  strengthRange: { shallowest: 1, deepest: DEEPEST },
  capsStrength: false,
}

/**
 * その階の強さ。1〜10。最上階は範囲の最も浅い値、最下階は最も深い値とし、間を均等に割り当てる。
 * deeper は、さらに深くする数。範囲の上限で止める依頼なら、範囲を超えない
 */
export function strengthAt({ floorCount, commission }: Graded, depth: number, deeper = 0): number {
  const { strengthRange, capsStrength } = commission ?? WHOLE
  const { shallowest, deepest } = strengthRange
  const progress = floorCount > 1 ? (depth - 1) / (floorCount - 1) : 0
  const here = shallowest + Math.round(progress * (deepest - shallowest))
  return Math.min(capsStrength ? deepest : DEEPEST, here + deeper)
}
