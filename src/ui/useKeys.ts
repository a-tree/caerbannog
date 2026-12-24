import { useEffect, useEffectEvent } from 'react'
import { readKey, type Held, type KeyInput } from './keys.ts'

export function toKeyInput(event: KeyboardEvent): KeyInput {
  const { key, ctrlKey, altKey, metaKey, isComposing, shiftKey, repeat, target } = event
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  const { keyCode } = event
  const inTextField = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
  return { key, ctrlKey, altKey, metaKey, isComposing, shiftKey, repeat, keyCode, inTextField }
}

/**
 * 画面全体のキー入力を受け取る。handle は、使ったキーなら true を返し、そのときだけブラウザの動作を止める。
 * 日本語入力がオンなら、代わりに onIme を呼ぶ。
 * 画面を重ねるときは、下の画面の active を false にする。1つのキーを2つの画面が処理しないため（REQ-07）
 */
export function useKeys(
  handle: (key: string, held: Held) => boolean,
  onIme: () => void,
  active = true,
): void {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const reading = readKey(toKeyInput(event))
    if (reading.type === 'Ime') onIme()
    if (reading.type === 'Key' && handle(reading.key, reading)) event.preventDefault()
  })
  useEffect(() => {
    if (!active) return
    const listener = (event: KeyboardEvent) => {
      onKeyDown(event)
    }
    window.addEventListener('keydown', listener)
    return () => {
      window.removeEventListener('keydown', listener)
    }
  }, [active])
}
