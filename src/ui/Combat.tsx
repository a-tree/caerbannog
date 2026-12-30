import { useContext, useEffect, useState } from 'react'
import type { Session } from '../application/session.ts'
import type { CombatAction } from '../domain/combat.ts'
import { placeOf } from '../domain/cells.ts'
import type { Game } from '../domain/game.ts'
import type { Aim as SpellAim } from '../domain/spells.ts'
import { rowOf, type Tables } from '../domain/tables.ts'
import type { Command } from '../domain/turn.ts'
import { scopeOf, type WishName } from '../domain/wishes.ts'
import { spellIn } from '../domain/itemUse.ts'
import { EffectList } from './EffectList.tsx'
import {
  actionItems,
  aimItems,
  allyItems,
  barrierLabels,
  summonedLabel,
  wishItems,
  combatItems,
  combatSpellItems,
  commanders,
  foeGroups,
  groupItems,
  recipientItems,
  orderTexts,
  type ActionId,
  type Orders,
} from './fight.ts'
import { actionNotices } from './combatActions.ts'
import { combatNewsOf, type Notice } from './combatNews.ts'
import { Log } from './Log.tsx'
import { MapView } from './MapView.tsx'
import { Menu } from './Menu.tsx'
import type { MenuItem } from './menu.ts'
import { messageOf } from './messages.ts'
import { addLines, addOnce, tellHomecoming } from './news.ts'
import { PartyStatus } from './PartyStatus.tsx'
import { patientItems, spellLevelItems } from './spellMenu.ts'
import { TrailContext } from './trail.ts'

interface Props {
  readonly game: Game
  readonly session: Session
  readonly tables: Tables
  readonly log: readonly string[]
  readonly onLog: (log: readonly string[]) => void
  /** メッセージ表示ダイアログを出す（REQ-252） */
  readonly onNotice: (notices: readonly Notice[]) => void
  /** 行動を1つずつ見せ終えてから、finish を呼ぶ。それまでは、before の画面のままにする（REQ-253） */
  readonly onPlay: (before: Game, actions: readonly Notice[], finish: () => void) => void
  /** 行動を見せている間か。選ぶメニューを出さない */
  readonly isPlaying: boolean
  /** ダンジョンを出るときのメッセージ */
  readonly onMessage: (text: string) => void
  readonly onSystem: () => void
  /** 戦闘を抜けて、移動画面に戻った */
  readonly onLeave: () => void
}

/** 周辺の地図の広さ（REQ-86） */
const AROUND = { width: 21, height: 11 }

/** グループを狙う行動と、選ぶときの問い */
const AIMED = {
  Fight: 'どの敵と戦いますか？',
  Backstab: 'どの敵を襲いますか？',
  Dispel: 'どの敵を解呪しますか？',
} as const
type Aim = keyof typeof AIMED | 'Cover' | 'Spell' | 'Item'
const AIMS: Partial<Record<ActionId, Aim>> = {
  fight: 'Fight',
  backstab: 'Backstab',
  dispel: 'Dispel',
  cover: 'Cover',
  cast: 'Spell',
  use: 'Item',
}

type SpellScope = Tables['spells']['spells'][number]['target']

/** 戦闘画面（docs/design/ui.md）。並び順に1人ずつ行動を選び、最後に確認する */
export function Combat(props: Props) {
  const { game, session, tables, log, onLog, onNotice, onPlay, onMessage, onSystem, onLeave } = props
  const [orders, setOrders] = useState<Orders>([])
  /** 行動を選び、その相手を選んでいる途中か */
  const [aim, setAim] = useState<Aim>()
  /** 選んでいる途中の呪文。page は系統とレベル、wish は選んだ願い */
  const [spell, setSpell] = useState<{
    readonly page: string
    readonly id?: string
    readonly wish?: WishName
  }>()
  /** 使う相手を選んでいる途中の品 */
  const [item, setItem] = useState<number>()
  const trail = useContext(TrailContext)
  // 開くときに消すと、先に登録した最初のメニューまで忘れる
  useEffect(
    () => () => {
      trail.clear()
    },
    [trail],
  )

  const say = (...lines: readonly string[]) => {
    onLog(addLines(log, lines))
  }
  const sayOnce = (line: string) => {
    onLog(addOnce(log, line))
  }
  /** 行動の選択に戻す */
  const choosing = () => {
    setAim(undefined)
    setSpell(undefined)
    setItem(undefined)
  }
  const perform = (command: Command) => {
    const result = session.dispatch(command)
    if (result.type === 'Rejected') {
      sayOnce(messageOf(result))
      return
    }
    setOrders([])
    choosing()
    const { game: after, events } = session.getState()
    if (!after) return
    onPlay(game, actionNotices(events, game, tables), () => {
      if (after.mode === 'Town') {
        tellHomecoming(events, after, tables, { onLog, onMessage })
        return
      }
      const { lines, notices } = combatNewsOf(events, game, after, tables)
      say(...lines)
      onNotice(notices)
      if (after.mode === 'Exploration') onLeave()
    })
  }

  const groups = foeGroups(game, tables)
  const summoned = summonedLabel(game, tables)
  const members = commanders(game)
  const member = members[orders.length]
  const order = (action: CombatAction) => {
    if (!member) return
    setOrders([...orders, { character: member.id, action }])
    choosing()
  }
  const goBack = () => {
    if (item !== undefined) setItem(undefined)
    else if (spell?.id !== undefined && spell.wish) setSpell({ page: spell.page, id: spell.id })
    else if (spell?.id !== undefined) setSpell({ page: spell.page })
    else if (spell) setSpell(undefined)
    else if (aim) setAim(undefined)
    else if (orders.length > 0) setOrders(orders.slice(0, -1))
    else onSystem()
  }
  const round = `${game.turn}/${orders.length}`

  /** 呪文の相手を選ばせなくてよければ、その相手。敵が1組なら、選ばせない */
  const aimWithoutAsking = (scope: SpellScope): SpellAim | undefined => {
    if (scope === 'Ally') return undefined
    if (scope !== 'Foe' && scope !== 'FoeGroup') return {}
    const [only, ...others] = groups
    return only && others.length === 0 ? { target: only.target } : undefined
  }
  /** 呪文か品の相手を選ぶ */
  const aimMenu = (
    name: string,
    title: string,
    scope: SpellScope,
    onAim: (chosen: SpellAim) => void,
    allies: readonly MenuItem[] = patientItems(game),
  ) => {
    const onAlly = scope === 'Ally'
    const targets = onAlly ? allies : groupItems(game, tables)
    return (
      <Menu
        key={`${name}/${round}`}
        name={`${name}/${round}`}
        title={title}
        items={targets}
        initial={targets.find(({ disabled }) => disabled === undefined)?.id}
        onChoose={(chosen) => {
          const target = groups[Number(chosen)]?.target
          if (onAlly) onAim({ ally: Number(chosen) })
          else if (target) onAim({ target })
        }}
        onBack={goBack}
        onMessage={sayOnce}
      />
    )
  }

  /** 品 → 相手 の順に選ぶ */
  const itemMenu = (user: (typeof members)[number]) => {
    const row = item === undefined ? undefined : spellIn(user, item, tables)
    if (item !== undefined && row) {
      const title = `${user.name}: ${row.target === 'Ally' ? '誰に' : 'どの敵に'}使いますか？`
      const onAim = (chosen: SpellAim) => {
        order({ type: 'Use', item, ...chosen })
      }
      return aimMenu(`item-target/${item}`, title, row.target, onAim, recipientItems(game, row.effect))
    }
    const items = combatItems(game, user, tables)
    return (
      <Menu
        key={`item/${round}`}
        name={`item/${round}`}
        title={`${user.name}: 何を使いますか？`}
        items={items}
        initial={items.find(({ disabled }) => disabled === undefined)?.id}
        onChoose={(id) => {
          const chosen = Number(id)
          const scope = spellIn(user, chosen, tables)?.target
          const sole = scope && aimWithoutAsking(scope)
          if (sole) order({ type: 'Use', item: chosen, ...sole })
          else setItem(chosen)
        }}
        onBack={goBack}
        onMessage={sayOnce}
      />
    )
  }

  /** 呪文のレベル → 呪文 → 相手 の順に選ぶ。MAHAMAN なら、呪文の後に願いを選ぶ */
  const spellMenu = (caster: (typeof members)[number]) => {
    if (!spell) {
      const levels = spellLevelItems(caster, 'Combat', tables)
      return (
        <Menu
          key={`spell-level/${round}`}
          name={`spell-level/${round}`}
          title={`${caster.name}: どのレベルの呪文を唱えますか？`}
          items={levels}
          initial={levels.find(({ disabled }) => disabled === undefined)?.id}
          onChoose={(page) => {
            setSpell({ page })
          }}
          onBack={goBack}
          onMessage={sayOnce}
        />
      )
    }
    const { page, id, wish } = spell
    if (id === undefined) {
      return (
        <Menu
          key={`spell/${page}/${round}`}
          name={`spell/${page}/${round}`}
          title={`${caster.name}: どの呪文を唱えますか？`}
          items={combatSpellItems(game, caster, page, tables)}
          onChoose={(chosen) => {
            const sole = wishItems(game, chosen, tables)
              ? undefined
              : aimWithoutAsking(rowOf(tables.spells.spells, chosen).target)
            if (sole) order({ type: 'Cast', spell: chosen, ...sole })
            else setSpell({ page, id: chosen })
          }}
          onBack={goBack}
          onMessage={sayOnce}
        />
      )
    }
    const wishes = wishItems(game, id, tables)
    if (wishes) {
      const orderWish = (chosen: WishName, aimed: SpellAim) => {
        order({ type: 'Cast', spell: id, wish: chosen, ...aimed })
      }
      if (wish)
        return aimMenu(`wish-target/${id}`, `${caster.name}: どの敵を滅ぼしますか？`, 'FoeGroup', (aimed) => {
          orderWish(wish, aimed)
        })
      return (
        <Menu
          key={`wish/${id}/${round}`}
          name={`wish/${id}/${round}`}
          title={`${caster.name}: 何を願いますか？（レベルが1つ下がり、HP の上限も減ります）`}
          items={wishes}
          onChoose={(chosen) => {
            const sole = aimWithoutAsking(scopeOf(chosen))
            if (sole) orderWish(chosen, sole)
            else setSpell({ page, id, wish: chosen })
          }}
          onBack={goBack}
          onMessage={sayOnce}
        />
      )
    }
    const { target } = rowOf(tables.spells.spells, id)
    const title = `${caster.name}: ${target === 'Ally' ? '誰に' : 'どの敵に'}唱えますか？`
    return aimMenu(`spell-target/${id}`, title, target, (chosen) => {
      order({ type: 'Cast', spell: id, ...chosen })
    })
  }

  const menu = () => {
    if (members.length === 0) {
      return (
        <Menu
          key={`helpless/${round}`}
          title="行動できる者がいません"
          items={[
            { id: 'wait', key: 'f', label: '成り行きを見守る' },
            { id: 'system', key: 'q', label: 'システムメニュー', goesBack: true },
          ]}
          onChoose={(id) => {
            if (id === 'system') onSystem()
            else perform({ type: 'ResolveRound', actions: [] })
          }}
          onBack={onSystem}
          onMessage={sayOnce}
        />
      )
    }
    if (!member) {
      return (
        <Menu
          key={`confirm/${round}`}
          title="この行動でよいですか？"
          items={[
            { id: 'yes', key: 'f', label: '始める' },
            { id: 'no', key: 'q', label: '選び直す', goesBack: true },
          ]}
          onChoose={(id) => {
            if (id === 'no') goBack()
            else perform({ type: 'ResolveRound', actions: orders })
          }}
          onBack={goBack}
          onMessage={sayOnce}
        />
      )
    }
    if (aim === 'Cover') {
      return (
        <Menu
          key={`cover/${round}`}
          name={`cover/${round}`}
          title={`${member.name}: 誰をかばいますか？`}
          items={allyItems(game, member, tables)}
          onChoose={(id) => {
            order({ type: 'Cover', ally: Number(id) })
          }}
          onBack={goBack}
          onMessage={sayOnce}
        />
      )
    }
    if (aim === 'Spell') return spellMenu(member)
    if (aim === 'Item') return itemMenu(member)
    if (aim) {
      return (
        <Menu
          key={`aim/${aim}/${round}`}
          name={`aim/${aim}/${round}`}
          title={`${member.name}: ${AIMED[aim]}`}
          items={aim === 'Fight' ? aimItems(game, member, tables) : groupItems(game, tables)}
          onChoose={(id) => {
            const chosen = groups[Number(id)]
            if (chosen) order({ type: aim, target: chosen.target })
          }}
          onBack={goBack}
          onMessage={sayOnce}
        />
      )
    }
    const [only, ...others] = groups
    const actions = actionItems(game, member, tables)
    return (
      <Menu
        key={`action/${round}`}
        name={`action/${round}`}
        initial={actions.find(({ disabled }) => disabled === undefined)?.id}
        title={`${member.name}: どうしますか？`}
        items={[
          ...actions,
          orders.length > 0
            ? { id: 'back' as const, key: 'q', label: '前の者に戻る', goesBack: true }
            : { id: 'back' as const, key: 'q', label: 'システムメニュー', goesBack: true },
        ]}
        onChoose={(id) => {
          if (id === 'back') goBack()
          else if (id === 'flee') perform({ type: 'Flee' })
          else if (id === 'defend') order({ type: 'Defend' })
          else if (id === 'hide') order({ type: 'Hide' })
          else {
            const next = AIMS[id]
            const isAimed = next !== undefined && next !== 'Cover' && next !== 'Spell' && next !== 'Item'
            // 相手が1組なら、選ばせない
            if (isAimed && only && others.length === 0) order({ type: next, target: only.target })
            else setAim(next)
          }
        }}
        onBack={goBack}
        onMessage={sayOnce}
      />
    )
  }

  const barriers = barrierLabels(game)
  const asEffect = (name: string) => ({ key: name, content: name })
  return (
    <section className="combat">
      <p>
        地下{placeOf(game).position.depth}階 ターン {game.turn} 戦闘
      </p>
      <MapView game={game} tables={tables} size={AROUND} />
      <div className="foes">
        <h2>敵</h2>
        <ol>
          {groups.map(({ label }, i) => (
            <li key={i}>{label}</li>
          ))}
        </ol>
        <EffectList label="敵" items={barriers.foes.map(asEffect)} />
        {summoned !== undefined && (
          <>
            <h2>味方のモンスター</h2>
            <p>{summoned}</p>
          </>
        )}
        <div className="on-party">
          <EffectList label="パーティ" items={barriers.party.map(asEffect)} />
        </div>
      </div>
      <PartyStatus {...{ game, session, tables }} actions={orderTexts(game, orders, tables)} />
      <div className="orders">{!props.isPlaying && menu()}</div>
      <Log lines={log} />
    </section>
  )
}
