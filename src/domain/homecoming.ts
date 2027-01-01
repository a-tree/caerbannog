import type { Game } from './game.ts'
import { isDead, release } from './party.ts'
import { renewDungeon } from './renewal.ts'
import { accept, type Accepted, type Context, type GameEvent } from './result.ts'

// 街への帰還（契約の ReturnToTown）

/** 街に戻り、形状を作り直す（REQ-26, 96, 143, 256）。報酬は、ギルドに報告したときに渡す。turn は呼ぶ側が進める。目的を果たして GoalMet にするのは scenario.ts の reachGoal */
export function returnToTown(game: Game, context: Context): Accepted {
  if (!game.scenario) throw new Error('シナリオがないのに、ダンジョンにいる')
  const completed = game.scenario.status === 'GoalMet'
  const scenario = completed ? { ...game.scenario, status: 'Completed' as const } : game.scenario
  const honors = completed && scenario.honors
  const isMember = (id: number) => game.party.members.includes(id)
  // 達成したときにパーティにいた MAGE は、生死を問わず ABRIEL を使えるようになる（REQ-141）
  const unlocked = game.roster
    .filter((c) => honors && isMember(c.id) && c.class === 'Mage' && !c.abrielUnlocked)
    .map(({ id }) => id)
  const events: GameEvent[] = [
    ...(completed ? [{ type: 'ScenarioCompleted' as const }] : []),
    ...unlocked.map((character) => ({ type: 'AbrielUnlocked' as const, character })),
  ]
  return accept(
    {
      ...game,
      mode: 'Town',
      phase: { kind: 'Input' },
      combat: null,
      scenario,
      party: { ...release(game).party, position: null, activeEffects: [] },
      roster: game.roster.map((c) =>
        isMember(c.id)
          ? {
              ...c,
              status: c.status === 'Asleep' ? 'Ok' : c.status,
              poisoned: false,
              silenced: false,
              abrielUnlocked: c.abrielUnlocked || unlocked.includes(c.id),
              // 全滅から戻る者は、先に Ok になっている（REQ-108）
              honored: c.honored || (honors && !isDead(c)),
            }
          : c,
      ),
      ...renewDungeon(game, scenario, context),
    },
    events,
  )
}
