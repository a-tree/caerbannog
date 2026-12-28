import { createContext, type ReactNode } from 'react'

/** 操作できる画面の中か。奥のウィンドウの中では false */
export const ActiveContext = createContext(true)

interface Props<Place> {
  /** 通ってきた画面。最後だけを操作できる */
  readonly path: readonly Place[]
  readonly render: (place: Place) => ReactNode
}

/** 通ってきた画面を、左から順に並べたウィンドウ。幅が足りなければ、奥のものの右側を隠す（docs/design/ui.md） */
export function Windows<Place>({ path, render }: Props<Place>) {
  return (
    <div className="windows">
      {path.map((place, depth) => {
        const isActive = depth === path.length - 1
        return (
          // 戻ってきたら作り直し、Trail の位置から始めて、前の画面から続くキーの反復を無視する（REQ-07）
          <div key={`${depth}/${isActive}`} className="window" inert={!isActive}>
            <div>
              <ActiveContext value={isActive}>{render(place)}</ActiveContext>
            </div>
          </div>
        )
      })}
    </div>
  )
}
