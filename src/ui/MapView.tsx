import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import { drawMap } from './map.ts'

interface Props {
  readonly game: Game
  readonly tables: Tables
  readonly size: { readonly width: number; readonly height: number }
}

/** パーティを中心にした、size の範囲の地図 */
export const MapView = ({ game, tables, size }: Props) => (
  <pre className="map" aria-label="地図">
    {drawMap(game, tables, size).map((row, y) => (
      <div key={y}>
        {row.map(({ text, visible }, i) => (
          <span key={i} className={visible ? undefined : 'remembered'}>
            {text}
          </span>
        ))}
      </div>
    ))}
  </pre>
)
