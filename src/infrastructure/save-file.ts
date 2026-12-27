import type { ParsedSave, SaveSource } from '../application/session.ts'
import type { DeepReadonly } from '../domain/game.ts'
import { FORMAT_VERSION } from '../domain/save.ts'
import type { SaveData } from '../generated/save-data.ts'
import validate from '../generated/validate-save-data.js'
import { upgradeSave } from './save-upgrade.ts'

export const MAX_FILE_BYTES = 5 * 1024 * 1024

/** 大きさ → JSON → 版（古ければ今の形に直す）→ スキーマの順に調べる（docs/design/architecture.md の「セーブと読み込み」） */
export async function parseSaveFile(source: SaveSource): Promise<ParsedSave> {
  if (source.size > MAX_FILE_BYTES) return { type: 'Broken', problem: 'TooLarge' }
  const text = await source.text()
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return { type: 'Broken', problem: 'NotJson' }
  }
  data = upgradeSave(data)
  if (typeof data === 'object' && data !== null && 'formatVersion' in data) {
    const { formatVersion } = data
    if (typeof formatVersion === 'number' && formatVersion !== FORMAT_VERSION) {
      return { type: 'Broken', problem: 'UnsupportedVersion' }
    }
  }
  return validate(data) ? { type: 'Parsed', save: data } : { type: 'Broken', problem: 'WrongFormat' }
}

export function saveFileName(now: Date): string {
  const two = (n: number) => String(n).padStart(2, '0')
  const date = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`
  const time = `${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`
  return `caerbannog-${date}-${time}.json`
}

export function downloadSave(save: DeepReadonly<SaveData>): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(save)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = saveFileName(new Date())
  link.click()
  // すぐに解放すると、保存先を選んでいる間に失敗するブラウザがある
  setTimeout(() => {
    URL.revokeObjectURL(url)
  }, 60_000)
}
