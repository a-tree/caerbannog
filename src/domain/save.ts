import type { SaveData, Settings } from '../generated/save-data.ts'
import type { DeepReadonly, Game } from './game.ts'
import type { Rejected } from './turn.ts'

export const FORMAT_VERSION = 7
/** 新しく遊び始めるときと、設定のない古い版を読んだときの設定（REQ-254） */
export const DEFAULT_SETTINGS: DeepReadonly<Settings> = { messageSeconds: 1 }

/** 保存する項目を取り出す。Town と Camp の入力待ちのときだけできる（REQ-113） */
export function toSaveData(game: Game, settings: DeepReadonly<Settings>): DeepReadonly<SaveData> | Rejected {
  const { mode, phase, turn, rngState, nextId } = game
  const { roster, party, shopStock, commissionBoard, guildTrust, scenario, dungeon } = game
  if (mode !== 'Town' && mode !== 'Camp') return { type: 'Rejected', reason: 'WrongMode' }
  if (phase.kind !== 'Input') return { type: 'Rejected', reason: 'Busy' }
  return {
    formatVersion: FORMAT_VERSION,
    settings,
    game: {
      ...{ mode, turn, rngState, nextId },
      ...{ roster, party, shopStock, commissionBoard, guildTrust, scenario, dungeon },
    },
  }
}

export function fromSaveData({ game }: DeepReadonly<SaveData>): Game {
  return { ...game, phase: { kind: 'Input' }, combat: null }
}
