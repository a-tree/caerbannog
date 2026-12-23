import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createSession } from './application/session.ts'
import rules from './data/rules.json'
import { newRngState } from './infrastructure/rng-seed.ts'
import { downloadSave, parseSaveFile } from './infrastructure/save-file.ts'
import { App } from './ui/App.tsx'
import { ErrorScreen } from './ui/ErrorScreen.tsx'
import './ui/style.css'

const root = document.getElementById('root')
if (!root) throw new Error('#root がありません')
const session = createSession({ newRngState, download: downloadSave, parse: parseSaveFile }, rules)
createRoot(root).render(
  <StrictMode>
    <ErrorScreen session={session}>
      <App session={session} />
    </ErrorScreen>
  </StrictMode>,
)
