import type { ReactNode } from 'react'

interface Props {
  /** 先頭に1つだけ付ける見出し。「効果」など */
  readonly label: string
  readonly items: readonly { readonly key: string; readonly content: ReactNode }[]
}

/** 効いているものを、見出しの後に1行に1つずつ並べる。2つ目からは、1つ目に揃えて字下げする。なければ出さない */
export function EffectList({ label, items }: Props) {
  if (items.length === 0) return null
  return (
    <div className="effects">
      <span>{label}:</span>
      <div>
        {items.map(({ key, content }) => (
          <div key={key}>{content}</div>
        ))}
      </div>
    </div>
  )
}
