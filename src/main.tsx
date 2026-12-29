import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createSession } from './application/session.ts'
import rules from './data/rules.json'
import races from './data/t01-races.json'
import classRequirements from './data/t02-class-requirements.json'
import classAbilities from './data/t03-class-abilities.json'
import experience from './data/t04-experience.json'
import items from './data/t05-items.json'
import spellLearning from './data/t07-spell-learning.json'
import spells from './data/t08-spells.json'
import monsters from './data/t09-monsters.json'
import traps from './data/t10-traps.json'
import townServices from './data/t11-town-services.json'
import combat from './data/t12-combat.json'
import treasures from './data/t13-treasures.json'
import scenarioParts from './data/t14-scenario-parts.json'
import exploration from './data/t15-exploration.json'
import priesthood from './data/t16-priesthood.json'
import type { Races } from './generated/t01-races.ts'
import type { ClassRequirements } from './generated/t02-class-requirements.ts'
import type { ClassAbilities } from './generated/t03-class-abilities.ts'
import type { Experience } from './generated/t04-experience.ts'
import type { Items } from './generated/t05-items.ts'
import type { SpellLearning } from './generated/t07-spell-learning.ts'
import type { Spells } from './generated/t08-spells.ts'
import type { Monsters } from './generated/t09-monsters.ts'
import type { Traps } from './generated/t10-traps.ts'
import type { TownServices } from './generated/t11-town-services.ts'
import type { Combat } from './generated/t12-combat.ts'
import type { Treasures } from './generated/t13-treasures.ts'
import type { ScenarioParts } from './generated/t14-scenario-parts.ts'
import type { Exploration } from './generated/t15-exploration.ts'
import type { Priesthood } from './generated/t16-priesthood.ts'
import { newRngState } from './infrastructure/rng-seed.ts'
import { downloadSave, parseSaveFile } from './infrastructure/save-file.ts'
import { App } from './ui/App.tsx'
import { ErrorScreen } from './ui/ErrorScreen.tsx'
import { toneVariables } from './ui/tone.ts'
import './ui/style.css'

const root = document.getElementById('root')
if (!root) throw new Error('#root がありません')
// JSON の文字列は string 型になるので、スキーマから作った型に直す。合うことは tests/schema で確かめてある
const tables = {
  races: races as Races,
  classRequirements: classRequirements as ClassRequirements,
  classAbilities: classAbilities as ClassAbilities,
  experience: experience as Experience,
  items: items as Items,
  spellLearning: spellLearning as SpellLearning,
  spells: spells as Spells,
  monsters: monsters as Monsters,
  traps: traps as Traps,
  townServices: townServices as TownServices,
  combat: combat as Combat,
  treasures: treasures as Treasures,
  scenarioParts: scenarioParts as ScenarioParts,
  exploration: exploration as Exploration,
  priesthood: priesthood as Priesthood,
}
const session = createSession(
  { newRngState, download: downloadSave, parse: parseSaveFile },
  { rules, tables },
)
for (const [name, color] of toneVariables(rules.colors)) root.style.setProperty(name, color)
createRoot(root).render(
  <StrictMode>
    <ErrorScreen session={session}>
      <App session={session} tables={tables} />
    </ErrorScreen>
  </StrictMode>,
)
