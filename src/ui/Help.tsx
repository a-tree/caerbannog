import { COMMANDS, HELP_NOTES, isNotYet, NOT_YET, SYMBOLS } from './help.ts'
import { useKeys } from './useKeys.ts'

/** 全てのコマンドと記号の説明（REQ-50） */
export function Help({ onClose }: { readonly onClose: () => void }) {
  useKeys(
    (key, { repeat }) => {
      if (key !== 'Escape' && key !== 'Enter') return false
      if (!repeat) onClose()
      return true
    },
    () => undefined,
  )
  return (
    <section className="help">
      <h2>ヘルプ（Esc で閉じる）</h2>
      <ul>
        {HELP_NOTES.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
      <div className="columns">
        <dl>
          {COMMANDS.map((command) => (
            <div key={command.keys}>
              <dt>{Array.from(command.keys).join(' ')}</dt>
              <dd>
                {command.text}
                {isNotYet(command) && `（${NOT_YET}）`}
              </dd>
            </div>
          ))}
        </dl>
        <dl>
          {SYMBOLS.map(({ symbols, text }) => (
            <div key={symbols}>
              <dt>{symbols === ' ' ? '空白' : Array.from(symbols).join(' ')}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}
