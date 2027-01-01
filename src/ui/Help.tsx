import { useState } from 'react'
import { rowOf, type Tables } from '../domain/tables.ts'
import {
  helpChapters,
  helpPath,
  pageAt,
  pagesAround,
  type Block,
  type HelpPlace,
  type PageRef,
} from './helpPages.ts'
import { Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { Reader } from './Reader.tsx'
import { Windows } from './Windows.tsx'

interface Props {
  readonly tables: Tables
  /** 初めに開くページ。省くと、目次から始める */
  readonly start?: PageRef
  readonly onClose: () => void
  readonly onMessage: (text: string) => void
}

/** 目次 → 章の目次 → ページの順に開くヘルプ（REQ-50, 178） */
export function Help({ tables, start, onClose, onMessage }: Props) {
  const [place, setPlace] = useState<HelpPlace>(start ? { at: 'Page', ...start } : { at: 'Contents' })
  const chapters = helpChapters(tables)
  const go = (next: HelpPlace) => {
    onMessage('')
    setPlace(next)
  }
  const { chapter: chapterId, page: pageId } = place
  const chapter = chapterId === undefined ? undefined : rowOf(chapters, chapterId)
  const path = helpPath(chapters, place)

  const render = (at: HelpPlace['at']) => {
    if (at === 'Contents' || !chapter) {
      const items = chapters.map(({ id, title, group }, i): MenuItem => ({
        ...{ id, key: String(i + 1), label: title },
        heading: group === chapters[i - 1]?.group ? undefined : group,
      }))
      return (
        <Menu
          key={chapterId}
          title="ヘルプ"
          {...{ items, onMessage }}
          initial={chapterId}
          onBack={onClose}
          onChoose={(id) => {
            const [first, second] = rowOf(chapters, id).pages
            go(second ? { at: 'Chapter', chapter: id } : { at: 'Page', chapter: id, page: first?.id })
          }}
        />
      )
    }
    if (at === 'Chapter' || pageId === undefined) {
      return (
        <Menu
          key={`${chapter.id}/${pageId}`}
          title={chapter.title}
          items={chapter.pages.map(({ id, title }, i) => ({ id, key: String(i + 1), label: title }))}
          initial={pageId}
          onMessage={onMessage}
          onBack={() => {
            go({ at: 'Contents', chapter: chapter.id })
          }}
          onChoose={(page) => {
            go({ at: 'Page', chapter: chapter.id, page })
          }}
        />
      )
    }
    const ref = { chapter: chapter.id, page: pageId }
    const { title, blocks } = pageAt(chapters, ref)
    const { previous, next } = pagesAround(chapters, ref)
    const turnTo = (neighbor: typeof next) =>
      neighbor && {
        label: neighbor.title,
        onTurn: () => {
          go({ at: 'Page', ...neighbor.at, turned: true })
        },
      }
    return (
      <Reader
        key={`${ref.chapter}/${ref.page}`}
        {...{ title, onMessage }}
        turned={place.turned}
        pages={{ previous: turnTo(previous), next: turnTo(next) }}
        onBack={() => {
          go({ ...place, at: path.at(-2) ?? 'Contents' })
        }}
      >
        {blocks.map((block, i) => (
          <BlockView key={i} block={block} />
        ))}
      </Reader>
    )
  }

  return (
    <div className="help">
      <Windows path={path} render={render} />
    </div>
  )
}

function BlockView({ block }: { readonly block: Block }) {
  if (typeof block === 'string') return <p>{block}</p>
  if ('heading' in block) return <h3>{block.heading}</h3>
  if ('terms' in block) {
    return (
      <dl>
        {block.terms.map(([term, text]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    )
  }
  const List = 'steps' in block ? 'ol' : 'ul'
  return (
    <List>
      {('steps' in block ? block.steps : block.list).map((line) => (
        <li key={line}>{line}</li>
      ))}
    </List>
  )
}
