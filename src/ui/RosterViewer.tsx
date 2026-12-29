import { useState } from 'react'
import { peopleOf } from './labels.ts'
import { Menu } from './Menu.tsx'
import { firstEnabled, type MenuItem } from './menu.ts'
import { Rename } from './Name.tsx'
import { viewerPath, type ViewerPlace } from './paths.ts'
import { Book, Sheet } from './Sheet.tsx'
import { readSchoolItems } from './spellMenu.ts'
import type { TownProps } from './Town.tsx'
import { Windows } from './Windows.tsx'

/** 訓練所の「キャラクターを見る」。名簿の誰でも選べる。持ち物は見るだけで、呪いも見分けない（REQ-188, 189） */
export function RosterViewer(props: TownProps & { readonly onClose: () => void }) {
  const { game, session, tables, onMessage, onClose } = props
  const [place, setPlace] = useState<ViewerPlace>({ at: 'Who' })
  const go = (next: ViewerPlace) => {
    onMessage('')
    setPlace(next)
  }
  const menuAt = <Id extends string>(
    title: string | undefined,
    { at }: ViewerPlace,
    items: readonly MenuItem<Id>[],
    onChoose: (id: Id) => void,
    onBack: () => void,
  ) => (
    <Menu
      key={at}
      name={`viewer/${at}`}
      initial={firstEnabled(items)}
      {...{ title, items, onChoose, onBack, onMessage }}
    />
  )
  const render = (place: ViewerPlace) => {
    if (place.at === 'Who') {
      const everyone = game.roster.map(({ id }) => id)
      return menuAt(
        '誰を見ますか？',
        place,
        peopleOf(game, tables, everyone),
        (id) => {
          go({ at: 'Sheet', target: Number(id) })
        },
        onClose,
      )
    }
    const { target } = place
    const person = game.roster.find((c) => c.id === target)
    if (!person) throw new Error(`${target} が名簿にいない`)
    if (place.at === 'Rename') {
      return (
        <Rename
          name="viewer/Rename"
          {...{ target, game, session, onMessage }}
          onClose={() => {
            // 変えたことを知らせるメッセージを消さない
            setPlace({ at: 'Sheet', target })
          }}
        />
      )
    }
    if (place.at === 'Book') {
      return (
        <Book
          {...{ person, tables, onMessage }}
          school={place.school}
          onBack={() => {
            go({ at: 'ReadSchool', target })
          }}
        />
      )
    }
    const schools = readSchoolItems(person, tables)
    if (place.at === 'ReadSchool') {
      return menuAt(
        'どちらの呪文を読みますか？',
        place,
        schools,
        (school) => {
          go({ at: 'Book', target, school })
        },
        () => {
          go({ at: 'Sheet', target })
        },
      )
    }
    const items = [
      {
        id: 'ReadSchool',
        ...{ key: 's', label: '呪文を読む' },
        disabled: firstEnabled(schools) === undefined ? '呪文を覚えていません' : undefined,
      },
      { id: 'Rename', key: 'n', label: '名前' },
    ] as const
    return (
      <Sheet {...{ person, tables }}>
        {menuAt(
          undefined,
          place,
          items,
          (id) => {
            go({ at: id, target })
          },
          () => {
            go({ at: 'Who' })
          },
        )}
      </Sheet>
    )
  }
  return <Windows path={viewerPath(place)} render={render} />
}
