import type { SaveData } from '../generated/save-data.ts'
import type { DeepReadonly, Game } from './game.ts'
import type { Rejected } from './turn.ts'

export const FORMAT_VERSION = 1

/** 保存する項目を取り出す。Town と Camp の入力待ちのときだけできる（REQ-113） */
export function toSaveData(game: Game): DeepReadonly<SaveData> | Rejected {
  const { mode, phase, turn, consecutiveRests, rngState, nextId } = game
  const { roster, party, shopStock, scenario, dungeon } = game
  if (mode !== 'Town' && mode !== 'Camp') return { type: 'Rejected', reason: 'WrongMode' }
  if (phase.kind !== 'Input') return { type: 'Rejected', reason: 'Busy' }
  return {
    formatVersion: FORMAT_VERSION,
    game: {
      ...{ mode, turn, consecutiveRests, rngState, nextId },
      ...{ roster, party, shopStock, scenario, dungeon },
    },
  }
}

export function fromSaveData({ game }: DeepReadonly<SaveData>): Game {
  return { ...game, phase: { kind: 'Input' }, combat: null }
}
