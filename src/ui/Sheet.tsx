import { useContext, useEffect, useRef, type ReactNode } from 'react'
import { armorClass } from '../domain/equipment.ts'
import type { Game } from '../domain/game.ts'
import { ATTRIBUTES } from '../domain/roster.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import type { School } from '../generated/t07-spell-learning.ts'
import { CURSOR_KEYS } from './menu.ts'
import { ALIGNMENTS, ATTRIBUTE_NAMES, classNameOf, conditionOf, itemLabel, titledName } from './labels.ts'
import { IME_MESSAGE } from './Menu.tsx'
import { chaptersOf, SCHOOL_LABELS } from './spellMenu.ts'
import { useKeys } from './useKeys.ts'
import { ActiveContext } from './Windows.tsx'

interface PersonProps {
  readonly person: Game['roster'][number]
  readonly tables: Tables
}

/** キャラクターの詳しい情報。children は、持ち物の右に置くメニュー */
export function Sheet({ person, tables, children }: PersonProps & { readonly children: ReactNode }) {
  const years = Math.floor(person.age / tables.races.aging.weeksPerYear)
  const points = (school: School) =>
    person.mp[school].map((left, level) => `${left}/${person.maxMp[school][level] ?? 0}`).join(' ')
  const facts = [
    ['経験値', person.xp],
    ['所持金', `${person.gold} G`],
    ['HP', `${person.hp}/${person.maxHp}`],
    ['状態', conditionOf(person)],
    ['年齢', `${years} 歳`],
    ['AC', armorClass(person, tables)],
  ]
  return (
    <>
      <section className="sheet">
        <h2>{titledName(person)}</h2>
        <p>
          {rowOf(tables.races.races, person.race).name} {ALIGNMENTS[person.alignment]}{' '}
          {classNameOf(person.class, tables)} Lv{person.level}
        </p>
        <table>
          <tbody>
            {ATTRIBUTES.map((key, i) => {
              const [name, value] = facts[i] ?? []
              return (
                <tr key={key}>
                  <th>{ATTRIBUTE_NAMES[key]}</th>
                  <td>{person.attributes[key]}</td>
                  <th>{name}</th>
                  <td>{value}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <table>
          <tbody>
            <tr>
              <th>{SCHOOL_LABELS.Mage}</th>
              <td>{points('Mage')}</td>
            </tr>
            <tr>
              <th>{SCHOOL_LABELS.Priest}</th>
              <td>{points('Priest')}</td>
            </tr>
          </tbody>
        </table>
      </section>
      <section className="belongings">
        {person.inventory.length === 0 ? (
          <p>持ち物はありません</p>
        ) : (
          <ul>
            {person.inventory.map((entry) => (
              <li key={entry.item.id}>{itemLabel(entry, tables)}</li>
            ))}
          </ul>
        )}
        {children}
      </section>
    </>
  )
}

interface BookProps extends PersonProps {
  readonly school: School
  readonly onBack: () => void
  readonly onMessage: (text: string) => void
}

/** 覚えた呪文と説明を、レベルごとに並べて読む */
export function Book({ person, school, tables, onBack, onMessage }: BookProps) {
  const isActive = useContext(ActiveContext)
  const book = useRef<HTMLElement>(null)
  const text = useRef<HTMLDivElement>(null)
  // 上に効果が並んで下がはみ出すときも、本文の終わりと「戻る」が見えるようにする
  useEffect(() => {
    book.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  /** この画面で押し直されたか。前の画面から続いた反復で閉じない（REQ-07） */
  const pressed = useRef(false)
  useKeys(
    (typed, { repeat }) => {
      if (!repeat) pressed.current = true
      const element = text.current
      const key = CURSOR_KEYS.get(typed) ?? typed
      const lines = SCROLLS.get(key)
      if (lines !== undefined && element) {
        const lineHeight = parseFloat(getComputedStyle(element).lineHeight)
        if (pressed.current) element.scrollBy(0, lines * lineHeight)
        return true
      }
      if (['Enter', ' ', 'q', 'Escape'].includes(key)) {
        if (!repeat) onBack()
        return true
      }
      return false
    },
    () => {
      onMessage(IME_MESSAGE)
    },
    isActive,
  )
  return (
    <section ref={book} className="menu book">
      <h2>
        {person.name}: {SCHOOL_LABELS[school]} の呪文
      </h2>
      <div ref={text} className="text">
        {chaptersOf(person, school, tables).map(({ level, points, spells }) => (
          <section key={level}>
            <h3>
              レベル{level}（残り {points}）
            </h3>
            <dl>
              {spells.map(({ name, summary }) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{summary}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <p className="hint">↑↓（j k）かホイールで続きを読む</p>
      <button
        type="button"
        tabIndex={-1}
        onMouseDown={(event) => {
          event.preventDefault()
        }}
        onClick={(event) => {
          // 前の画面から続いたダブルクリックで閉じない
          if (event.detail <= 1) onBack()
        }}
      >
        &gt; q) 戻る
      </button>
    </section>
  )
}
/** スクロールするキーと、動かす行の数 */
const SCROLLS = new Map([
  ['ArrowDown', 1],
  ['ArrowUp', -1],
  ['PageDown', 8],
  ['PageUp', -8],
])
