import type { Rules } from '../generated/rules.ts'
import type { Door } from '../generated/save-data.ts'
import type { Dice } from './dice.ts'
import type { DeepReadonly } from './game.ts'

/** 部屋の床の範囲。壁は含まない */
export interface Room {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  /** 階の中で歩いて行き来できるまとまりの番号。ドアは開けられるものとする */
  readonly wing: number
}
/** 1つの階の部屋と道。階段や中身はまだない */
export interface FloorLayout {
  readonly terrain: string[]
  readonly lighting: string[]
  readonly doors: Door[]
  readonly rooms: readonly Room[]
}

export function layFloor(_depth: number, _rules: DeepReadonly<Rules>, _dice: Dice): FloorLayout {
  return { terrain: [], lighting: [], doors: [], rooms: [] }
}
