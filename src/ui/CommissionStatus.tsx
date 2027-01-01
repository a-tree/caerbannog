import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import { Lines } from './Lines.tsx'
import { Menu } from './Menu.tsx'
import { scenarioLines } from './scenarioText.ts'

interface Props {
  readonly game: Game
  readonly tables: Tables
  readonly onMessage: (text: string) => void
  readonly onClose: () => void
}

/** キャンプで見る、受けている依頼の進み具合（REQ-289）。受けるのも中止するのも、街のギルドでだけできる */
export const CommissionStatus = ({ game, tables, onMessage, onClose }: Props) => (
  <>
    <Menu
      title="依頼の進み具合"
      items={[]}
      onChoose={() => undefined}
      onBack={onClose}
      onMessage={onMessage}
    />
    <Lines lines={scenarioLines(game, tables)} />
  </>
)
