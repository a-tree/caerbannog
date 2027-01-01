import { useState } from 'react'
import { canReceive, isOngoing, reportObstacle } from '../domain/guild.ts'
import type { Command } from '../domain/turn.ts'
import { commissionLines, commissionTitle, paidLines, stageNews, thanksLines } from './guildText.ts'
import { partyItems } from './labels.ts'
import { Lines } from './Lines.tsx'
import { CONFIRM_ITEMS, Menu } from './Menu.tsx'
import { BACK, type MenuItem } from './menu.ts'
import { disabledBy, messageOf } from './messages.ts'
import { NoticeDialog } from './NoticeDialog.tsx'
import { scenarioLines } from './scenarioText.ts'
import type { TownProps } from './Town.tsx'

type Place =
  | { readonly at: 'Guild' | 'Board' | 'Report' | 'Receiver' | 'ConfirmAbandon' }
  /** 何か押されるまで示す。下には、ギルドのメニューを出しておく */
  | { readonly at: 'Notice'; readonly title: string; readonly lines: readonly string[] }
  | { readonly at: 'Commission'; readonly goal: string }

const accept = (commission: string): Command => ({ type: 'AcceptCommission', commission })
const abandon = (confirmed: boolean): Command => ({ type: 'AbandonCommission', confirmed })

/** メイン依頼に進むのに、レベルだけが足りない（REQ-296） */
const TRAINING =
  'ギルドの主人「仕事ぶりは見事だ。だが、大きな仕事を任せるには、まだ早い。もっと腕を上げてから来てくれ」'

/** 冒険者ギルド（REQ-280〜290, 295〜301）。一覧は、街のメニューで選んだときに、もう作ってある */
export function Guild(props: TownProps & { readonly onClose: () => void }) {
  const { game, session, tables, onMessage, onClose } = props
  const [place, setPlace] = useState<Place>({ at: 'Guild' })
  const { commissionBoard: board, scenario } = game
  const go = (next: Place) => {
    onMessage('')
    setPlace(next)
  }
  const at = place.at === 'Notice' ? 'Guild' : place.at
  const menu = <Id extends string>(
    title: string,
    items: readonly MenuItem<Id>[],
    onChoose: (id: Id) => void,
    onBack: (() => void) | undefined,
    initial?: typeof BACK,
  ) => <Menu key={at} name={`guild/${at}`} {...{ title, items, onChoose, onBack, onMessage, initial }} />
  const back = (next: Place) => () => {
    go(next)
  }

  const main = () =>
    menu(
      '冒険者ギルド',
      [
        { id: 'Board' as const, key: 'v', label: `依頼を見る（${board.length}件）` },
        {
          ...{ id: 'Report' as const, key: 'r', label: '結果を報告' },
          // まだ果たしていないときは、進み具合を見せる（REQ-289）
          disabled: obstacle === 'NotCompleted' ? undefined : disabledBy(obstacle),
        },
      ],
      (id) => {
        go({ at: id })
      },
      onClose,
    )
  const obstacle = reportObstacle(game)

  /** 報酬を受け取る。受け取れなければ、何も渡さずにメニューに戻る（REQ-303） */
  const receive = (receiver: number | null) => {
    const commission = scenario?.commission
    const result = session.dispatch({ type: 'ReportCommission', receiver })
    if (result.type === 'Rejected') {
      setPlace({ at: 'Notice', title: '報酬を受け取れません', lines: [refusalOf(result)] })
      return
    }
    const { game: after } = session.getState()
    if (!after || !commission) throw new Error('報告した依頼がない')
    const name = after.roster.find(({ id }) => id === receiver)?.name
    setPlace({
      ...{ at: 'Notice', title: '報酬を受け取りました' },
      lines: [
        ...paidLines(game, after, commission, name, tables),
        ...stageNews(game.guildTrust, after.guildTrust),
      ],
    })
  }
  const refusalOf = (result: Parameters<typeof messageOf>[0]) =>
    result.type === 'Rejected' && result.reason === 'NoRoom'
      ? '持ち物欄に空きがありません。空きを作ってから、もう一度報告してください'
      : messageOf(result)

  switch (place.at) {
    case 'Guild':
      return (
        <>
          {main()}
          {session.needsTraining() && <Lines lines={[TRAINING]} />}
        </>
      )
    case 'Notice':
      return (
        <>
          {main()}
          <NoticeDialog
            notice={{ title: place.title, lines: place.lines }}
            seconds={null}
            ignoresDoublePress
            onClose={back({ at: 'Guild' })}
          />
        </>
      )
    case 'Board':
      return menu(
        'どの依頼を見ますか？',
        board.map((commission, i) => ({
          id: commission.goalId,
          key: String(i + 1),
          label: `${commissionTitle(commission, isTaken(commission.goalId), tables)}（目安のレベル ${commission.recommendedLevel}）`,
        })),
        (goal) => {
          go({ at: 'Commission', goal })
        },
        back({ at: 'Guild' }),
      )
    case 'Commission': {
      const commission = board.find(({ goalId }) => goalId === place.goal)
      if (!commission) throw new Error(`一覧に ${place.goal} がない`)
      const command = accept(commission.goalId)
      return (
        <>
          {menu(
            commissionTitle(commission, isTaken(commission.goalId), tables),
            [
              {
                ...{ id: 'accept', key: 'y', label: 'この依頼を受ける' },
                disabled: disabledBy(session.check(command)),
              },
            ],
            () => {
              const result = session.dispatch(command)
              if (result.type === 'Accepted') setPlace({ at: 'Guild' })
              onMessage(
                result.type === 'Accepted'
                  ? '依頼を受けました。町外れの「ダンジョン入口」から出発しましょう'
                  : messageOf(result),
              )
            },
            back({ at: 'Board' }),
            // 一覧からの Enter の連打で、読む前に受けてしまわないように
            BACK,
          )}
          <Lines lines={commissionLines(commission, tables, game.guildTrust)} />
        </>
      )
    }
    case 'Report': {
      const commission = scenario?.commission
      if (scenario?.status === 'Completed' && commission) {
        return (
          <>
            {menu(
              '依頼を果たしました',
              [{ id: 'receive', key: 'r', label: '報酬を受け取る' }],
              () => {
                if (commission.reward.items.length > 0) go({ at: 'Receiver' })
                else receive(null)
              },
              undefined,
            )}
            <Lines lines={thanksLines(commission, tables)} />
          </>
        )
      }
      return (
        <>
          {menu(
            '依頼の進み具合',
            [
              {
                ...{ id: 'receive', key: 'r', label: '報酬を受け取る' },
                disabled: disabledBy(obstacle),
              },
              {
                ...{ id: 'abandon', key: 'a', label: '依頼を中止する' },
                disabled: disabledBy(session.check(abandon(true))),
              },
            ],
            () => {
              go({ at: 'ConfirmAbandon' })
            },
            back({ at: 'Guild' }),
          )}
          <Lines lines={scenarioLines(game, tables)} />
        </>
      )
    }
    case 'Receiver':
      return menu(
        '報酬の品を、誰が受け取りますか？',
        partyItems(game, tables, game.party.members, (id) => {
          const member = game.roster.find((c) => c.id === id)
          return member && canReceive(member) ? undefined : '消失した者は受け取れません'
        }),
        (id) => {
          onMessage('')
          receive(Number(id))
        },
        back({ at: 'Report' }),
      )
    case 'ConfirmAbandon':
      return menu(
        '今の依頼を中止します。この依頼には戻れず、報酬も受け取れません。よろしいですか？',
        CONFIRM_ITEMS,
        (id) => {
          if (id === 'no') {
            go({ at: 'Report' })
            return
          }
          const result = session.dispatch(abandon(true))
          setPlace({ at: 'Guild' })
          onMessage(
            result.type === 'Accepted' ? '依頼を中止しました。一覧が新しくなりました' : messageOf(result),
          )
        },
        back({ at: 'Report' }),
      )
  }

  function isTaken(goal: string): boolean {
    return scenario !== null && isOngoing(scenario) && scenario.goal.definitionId === goal
  }
}
