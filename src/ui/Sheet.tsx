import type { ReactNode } from 'react'
import { armorClass } from '../domain/equipment.ts'
import type { Game } from '../domain/game.ts'
import { ATTRIBUTES } from '../domain/roster.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import type { School } from '../generated/t07-spell-learning.ts'
import { ALIGNMENTS, ATTRIBUTE_NAMES, classNameOf, conditionOf, itemLabel, titledName } from './labels.ts'
import { Reader } from './Reader.tsx'
import { chaptersOf, SCHOOL_LABELS } from './spellMenu.ts'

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
  return (
    <Reader title={`${person.name}: ${SCHOOL_LABELS[school]} の呪文`} {...{ onBack, onMessage }}>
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
    </Reader>
  )
}
