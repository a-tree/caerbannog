import { createContext } from 'react'

/** 今の画面までに通ってきたメニューと、それぞれで最後に合わせていた項目の位置 */
export interface Trail {
  /** メニューを開いたときのカーソル。通ってきたメニューなら前の位置。初めてなら undefined */
  readonly cursorOf: (menu: string) => number | undefined
  /** メニューを開いた。通ってきたメニューに戻ったのなら、その先のメニューは忘れる */
  readonly enter: (menu: string, cursor?: number) => void
  /** 項目に合わせたか、選んだ */
  readonly point: (menu: string, cursor: number) => void
  readonly clear: () => void
}

/** 戻ったときだけ前の位置から始めるための記憶。セーブデータには入れない（docs/design/ui.md） */
export function createTrail(): Trail {
  /** 後ろほど奥のメニュー */
  const visited = new Map<string, number>()
  return {
    cursorOf: (menu) => visited.get(menu),
    enter: (menu, cursor = 0) => {
      if (!visited.has(menu)) {
        visited.set(menu, cursor)
        return
      }
      const names = [...visited.keys()]
      for (const deeper of names.slice(names.indexOf(menu) + 1)) visited.delete(deeper)
    },
    point: (menu, cursor) => {
      if (visited.has(menu)) visited.set(menu, cursor)
    },
    clear: () => {
      visited.clear()
    },
  }
}

export const TrailContext = createContext<Trail>(createTrail())
