import { useState } from 'react'
import type { Phase } from '../domain/game.ts'
import { normalizeName } from '../domain/name.ts'
import { allocate, ATTRIBUTES, type Generation } from '../domain/roster.ts'
import type { Command } from '../domain/turn.ts'
import type { Alignment, Attributes, CharacterClass, Race } from '../generated/save-data.ts'
import { ALIGNMENTS, ATTRIBUTE_NAMES, generationLabel } from './labels.ts'
import { Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { disabledBy, messageOf } from './messages.ts'
import { NameForm } from './Name.tsx'
import type { TownProps } from './Town.tsx'

type Props = Omit<TownProps, 'game'>

/** 名前だけを調べるときは、種族・属性・年代を省く。どれでも結果は変わらない */
export const startCreation = (
  name: string,
  race: Race = 'Human',
  alignment: Alignment = 'Neutral',
  generation: Generation = 'Teens',
): Command => ({ type: 'StartCreation', name, race, alignment, generation })

/** 名前 → 種族 → 属性 → 年代。決めるとボーナス点が決まり、AllocateBonus に移る（REQ-18） */
export function StartCreation({ session, tables, onMessage, onClose }: Props & { onClose: () => void }) {
  const [name, setName] = useState('')
  const [named, setNamed] = useState(false)
  const [race, setRace] = useState<Race | null>(null)
  const [alignment, setAlignment] = useState<Alignment | null>(null)

  if (!named) {
    return (
      <NameForm
        name="creation/name"
        title="名前を入れてください（16文字まで）"
        initial={name}
        onMessage={onMessage}
        onClose={onClose}
        onSubmit={(entered) => {
          const problem = disabledBy(session.check(startCreation(entered)))
          onMessage(problem ?? '')
          if (problem !== undefined) return
          setName(normalizeName(entered))
          setNamed(true)
        }}
      />
    )
  }
  if (!race) {
    return (
      <Menu
        key="race"
        name="creation/race"
        title={`${name}: 種族を選んでください`}
        items={tables.races.races.map(({ id, name: label }, i) => ({ id, key: String(i + 1), label }))}
        onChoose={(id) => {
          onMessage('')
          setRace(id)
        }}
        onBack={() => {
          onMessage('')
          setNamed(false)
        }}
        onMessage={onMessage}
      />
    )
  }
  if (!alignment) {
    return (
      <Menu
        key="alignment"
        name="creation/alignment"
        title={`${name}: 属性を選んでください`}
        items={ALIGNMENT_ITEMS}
        onChoose={(id) => {
          onMessage('')
          setAlignment(id)
        }}
        onBack={() => {
          onMessage('')
          setRace(null)
        }}
        onMessage={onMessage}
      />
    )
  }
  return (
    <>
      <Menu
        key="generation"
        title={`${name}: 年代を選んでください`}
        items={tables.races.generations.map((row, i) => ({
          id: row.id,
          key: String(i + 1),
          label: generationLabel(row, tables),
        }))}
        onChoose={(id) => {
          const result = session.dispatch(startCreation(name, race, alignment, id))
          onMessage(messageOf(result))
          // 作り終えるかやめた後に、訓練所へ戻る
          if (result.type === 'Accepted') onClose()
        }}
        onBack={() => {
          onMessage('')
          setAlignment(null)
        }}
        onMessage={onMessage}
      />
      <p>ボーナス点は、どの年代でも 7 点以上。年上なら、その分が足され、初めから上級職になりやすい</p>
      <p>若いほど、レベルが上がったときに能力値が下がりにくい。40代からは上がりにくくもなる</p>
    </>
  )
}
const ALIGNMENT_ITEMS = (['Good', 'Neutral', 'Evil'] as const).map((id, index) => ({
  id,
  key: String(index + 1),
  label: ALIGNMENTS[id],
}))

const NONE: Attributes = { strength: 0, iq: 0, piety: 0, vitality: 0, agility: 0, luck: 0 }

interface AllocateProps extends Props {
  readonly creation: Extract<Phase, { kind: 'BonusAllocation' }>
}

/** ボーナス点を割り振り、クラスを選ぶ */
export function AllocateBonus({ creation, session, tables, onMessage }: AllocateProps) {
  const [allocation, setAllocation] = useState(NONE)
  const [step, setStep] = useState<'Allocate' | 'Class' | 'Cancel'>('Allocate')
  const allocated = allocate(creation, allocation, tables)
  if (!allocated) throw new Error('ボーナス点の配分がおかしい')
  const { attributes, left } = allocated

  const go = (next: typeof step) => {
    onMessage('')
    setStep(next)
  }
  const back = () => {
    go('Allocate')
  }
  const adjust = (key: keyof Attributes, delta: 1 | -1) => {
    const next = { ...allocation, [key]: allocation[key] + delta }
    if (allocate(creation, next, tables)) {
      onMessage('')
      setAllocation(next)
    } else onMessage(delta > 0 ? 'これ以上は増やせません' : 'これ以上は減らせません')
  }
  const create = (chosen: CharacterClass): Command => ({
    type: 'CreateCharacter',
    allocation,
    class: chosen,
  })

  if (step === 'Cancel') {
    return (
      <Menu
        key="cancel"
        title="作成をやめますか？ 決まったボーナス点は失われます"
        items={CANCEL_ITEMS}
        onChoose={(id) => {
          if (id === 'no') back()
          else onMessage(messageOf(session.dispatch({ type: 'CancelCreation' })))
        }}
        onBack={back}
        onMessage={onMessage}
      />
    )
  }
  if (step === 'Class') {
    return (
      <Menu
        key="class"
        title={`${creation.name}: クラスを選んでください`}
        items={tables.classRequirements.classes.map(({ id, name }, index) => ({
          id,
          key: String(index + 1),
          label: name,
          disabled: disabledBy(session.check(create(id))),
        }))}
        onChoose={(id) => {
          const result = session.dispatch(create(id))
          onMessage(result.type === 'Accepted' ? `${creation.name}を名簿に加えました` : messageOf(result))
        }}
        onBack={back}
        onMessage={onMessage}
      />
    )
  }
  // 配分はクラスより先に調べられるので、どのクラスでも同じ結果になる
  const incomplete = session.check(create('Fighter')) === 'InvalidAllocation'
  const items: MenuItem<keyof Attributes | 'reset' | 'class' | 'cancel'>[] = [
    ...ATTRIBUTES.map((key, index) => ({
      id: key,
      key: String(index + 1),
      label: `${ATTRIBUTE_NAMES[key]}  ${attributes[key]}${allocation[key] > 0 ? `（+${allocation[key]}）` : ''}`,
    })),
    { id: 'reset', key: 'r', label: '割り振りを最初に戻す' },
    {
      id: 'class',
      key: 'c',
      label: 'クラスを選ぶ',
      disabled: incomplete ? `ボーナス点が ${left} 残っています` : undefined,
    },
    { id: 'cancel', key: 'q', label: '作成をやめる', goesBack: true },
  ]
  return (
    <>
      <Menu
        key="allocate"
        name="creation/allocate"
        title={`${creation.name}: ボーナス点 残り ${left}`}
        items={items}
        onChoose={(id) => {
          if (id === 'reset') {
            onMessage('')
            setAllocation(NONE)
          } else if (id === 'cancel') go('Cancel')
          else if (id === 'class') go('Class')
          else adjust(id, 1)
        }}
        onAdjust={(id, delta) => {
          if (id !== 'reset' && id !== 'class' && id !== 'cancel') adjust(id, delta)
        }}
        onBack={() => {
          go('Cancel')
        }}
        onMessage={onMessage}
      />
      <p>右キー（l）か Enter で増やし、左キー（h）で減らす</p>
    </>
  )
}
// 押し間違いで失わないように、「いいえ」を最初に選んでおく
const CANCEL_ITEMS = [
  { id: 'no', key: 'n', label: 'いいえ', goesBack: true },
  { id: 'yes', key: 'y', label: 'はい' },
] as const
