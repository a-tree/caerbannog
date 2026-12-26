import type { Monsters } from '../../src/generated/t09-monsters.ts'

/** 本物の T-09 に、見本のデータで使う仮のモンスターを足す。どれも友好的にならず、透明でなく、逃げ出さない */
export function withTestMonsters(real: Monsters): Monsters {
  const orc = real.monsters.find(({ id }) => id === 'orc')
  if (!orc) throw new Error('T-09 に orc がない')
  const ids = ['m1', 'm2', 'm3', 'm4', 'm5', 'rabbit']
  return {
    ...real,
    monsters: [...real.monsters, ...ids.map((id) => ({ ...orc, id, canBeFriendly: false, flees: false }))],
  }
}
