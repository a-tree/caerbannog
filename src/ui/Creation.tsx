import { useState } from 'react'
import type { Phase } from '../domain/game.ts'
import { allocate, ATTRIBUTES } from '../domain/roster.ts'
import type { Command } from '../domain/turn.ts'
import type { Alignment, Attributes, CharacterClass, Race } from '../generated/save-data.ts'
import { ALIGNMENTS, ATTRIBUTE_NAMES } from './labels.ts'
import { Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { disabledBy, messageOf } from './messages.ts'
import type { TownProps } from './Town.tsx'

type Props = Omit<TownProps, 'game'>
const start = (name: string, race: Race, alignment: Alignment): Command => ({
  ...{ type: 'StartCreation', name, race, alignment },
})

/** 名前 → 種族 → 属性。決めるとボーナス点が決まり、AllocateBonus に移る（REQ-18） */
export function StartCreation({ session, tables, onMessage, onClose }: Props & { onClose: () => void }) {
  const [name, setName] = useState('')
  const [named, setNamed] = useState(false)
  const [race, setRace] = useState<Race | null>(null)

  if (!named) {
    return (
      <form
        className="menu"
        onSubmit={(event) => {
          event.preventDefault()
          // 名前と名簿の空きだけを先に調べる。種族と属性は、どれでも結果が変わらない
          const problem = disabledBy(session.check(start(name, 'Human', 'Neutral')))
          onMessage(problem ?? '')
          setNamed(problem === undefined)
        }}
      >
        <h2>名前を入れてください（16文字まで）</h2>
        <input
          type="text"
          aria-label="名前"
          autoFocus
          autoComplete="off"
          value={name}
          onChange={(event) => {
            setName(event.target.value)
          }}
          onKeyDown={(event) => {
            // 変換の取り消しの Esc では閉じない
            if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
            onMessage('')
            onClose()
          }}
        />
        <button type="submit">決定（Enter）</button>
        <p>Esc: やめる</p>
      </form>
    )
  }
  if (!race) {
    return (
      <Menu
        key="race"
        title={`${name.trim()}: 種族を選んでください`}
        items={tables.races.races.map(({ id, name: label }, i) => ({ id, key: String(i + 1), label }))}
        onChoose={(id) => {
          setRace(id as Race)
        }}
        onBack={() => {
          setNamed(false)
        }}
        onMessage={onMessage}
      />
    )
  }
  return (
    <Menu
      key="alignment"
      title={`${name.trim()}: 属性を選んでください`}
      items={ALIGNMENT_ITEMS}
      onChoose={(id) => {
        const result = session.dispatch(start(name, race, id as Alignment))
        onMessage(messageOf(result))
        // 作り終えるかやめた後に、訓練所へ戻る
        if (result.type === 'Accepted') onClose()
      }}
      onBack={() => {
        setRace(null)
      }}
      onMessage={onMessage}
    />
  )
}
const ALIGNMENT_ITEMS: MenuItem[] = Object.entries(ALIGNMENTS).map(([id, label], index) => ({
  ...{ id, label },
  key: String(index + 1),
}))

const NONE: Attributes = { strength: 0, iq: 0, piety: 0, vitality: 0, agility: 0, luck: 0 }

interface AllocateProps extends Props {
  readonly creation: Extract<Phase, { kind: 'BonusAllocation' }>
}

/** ボーナス点を割り振り、クラスを選ぶ */
export function AllocateBonus({ creation, session, tables, onMessage }: AllocateProps) {
  const [allocation, setAllocation] = useState(NONE)
  const [choosingClass, setChoosingClass] = useState(false)
  const allocated = allocate(creation, allocation, tables)
  if (!allocated) throw new Error('ボーナス点の配分がおかしい')
  const { attributes, left } = allocated

  const adjust = (key: keyof Attributes, delta: 1 | -1) => {
    const next = { ...allocation, [key]: allocation[key] + delta }
    if (allocate(creation, next, tables)) setAllocation(next)
    onMessage('')
  }
  const cancel = () => {
    onMessage(messageOf(session.dispatch({ type: 'CancelCreation' })))
  }

  if (choosingClass) {
    const create = (chosen: CharacterClass): Command => ({
      ...{ type: 'CreateCharacter', allocation },
      class: chosen,
    })
    return (
      <Menu
        key="class"
        title={`${creation.name}: クラスを選んでください`}
        items={tables.classRequirements.classes.map(({ id, name }, index) => ({
          ...{ id, key: String(index + 1), label: name },
          disabled: disabledBy(session.check(create(id))),
        }))}
        onChoose={(id) => {
          const result = session.dispatch(create(id as CharacterClass))
          onMessage(result.type === 'Accepted' ? `${creation.name}を名簿に加えました` : messageOf(result))
        }}
        onBack={() => {
          onMessage('')
          setChoosingClass(false)
        }}
        onMessage={onMessage}
      />
    )
  }
  const items: MenuItem[] = [
    ...ATTRIBUTES.map((key, index) => ({
      ...{ id: key, key: String(index + 1) },
      label: `${ATTRIBUTE_NAMES[key]}  ${attributes[key]}${allocation[key] > 0 ? `（+${allocation[key]}）` : ''}`,
    })),
    { id: 'reset', key: 'r', label: '割り振りを最初に戻す' },
    {
      ...{ id: 'class', key: 'c', label: 'クラスを選ぶ' },
      disabled: left > 0 ? `ボーナス点が ${left} 残っています` : undefined,
    },
    { id: 'cancel', key: 'q', label: '作成をやめる' },
  ]
  const isAttribute = (id: string): id is keyof Attributes => id in ATTRIBUTE_NAMES
  return (
    <>
      <Menu
        key="allocate"
        title={`${creation.name}: ボーナス点 残り ${left}`}
        items={items}
        onChoose={(id) => {
          if (isAttribute(id)) adjust(id, 1)
          else if (id === 'reset') setAllocation(NONE)
          else if (id === 'cancel') cancel()
          else {
            onMessage('')
            setChoosingClass(true)
          }
        }}
        onAdjust={(id, delta) => {
          if (isAttribute(id)) adjust(id, delta)
        }}
        onBack={cancel}
        onMessage={onMessage}
      />
      <p>右キーか Enter で増やし、左キーで減らす</p>
    </>
  )
}
