/** docs/books/ の本の表を、今のデータ表で作り直す（task books） */
import { glob, readFile, writeFile } from 'node:fs/promises'
import rules from '../src/data/rules.json' with { type: 'json' }
import races from '../src/data/t01-races.json' with { type: 'json' }
import classRequirements from '../src/data/t02-class-requirements.json' with { type: 'json' }
import classAbilities from '../src/data/t03-class-abilities.json' with { type: 'json' }
import experience from '../src/data/t04-experience.json' with { type: 'json' }
import items from '../src/data/t05-items.json' with { type: 'json' }
import spellLearning from '../src/data/t07-spell-learning.json' with { type: 'json' }
import spells from '../src/data/t08-spells.json' with { type: 'json' }
import monsters from '../src/data/t09-monsters.json' with { type: 'json' }
import traps from '../src/data/t10-traps.json' with { type: 'json' }
import townServices from '../src/data/t11-town-services.json' with { type: 'json' }
import combat from '../src/data/t12-combat.json' with { type: 'json' }
import treasures from '../src/data/t13-treasures.json' with { type: 'json' }
import scenarioParts from '../src/data/t14-scenario-parts.json' with { type: 'json' }
import exploration from '../src/data/t15-exploration.json' with { type: 'json' }
import { fillTables, type BookData } from './bookTables.ts'

// 形は、tests/schema/data-tables.test.ts がスキーマで確かめている
const data = {
  rules,
  tables: {
    races,
    classRequirements,
    classAbilities,
    combat,
    experience,
    exploration,
    items,
    monsters,
    scenarioParts,
    spellLearning,
    spells,
    townServices,
    traps,
    treasures,
  },
} as BookData

for await (const file of glob('docs/books/**/*.md')) {
  const before = await readFile(file, 'utf8')
  const after = fillTables(before, data)
  if (after === before) continue
  await writeFile(file, after)
  console.log(`更新 ${file}`)
}
