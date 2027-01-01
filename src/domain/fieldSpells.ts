import { charmChance } from './barriers.ts'
import { inspectFrom } from './chest.ts'
import { placeOf, type Cell, type Direction } from './cells.ts'
import { changeParties, dropMasopic, bossTraits, isBossKind, shareXp } from './engagement.ts'
import { memberOf } from './equipment.ts'
import type { Game } from './game.ts'
import { calm, changeMonsters, fizzleFor, hasMember, wake, weakenFor, type MonstersView } from './pursuit.ts'
import { chase, settleParties, fly, hasNoticed, survivorsOf } from './ranged.ts'
import { accept, reject, type Accepted, type Context, type GameEvent, type Rejected } from './result.ts'
import { affectGroup, type SpellRow } from './spellEffects.ts'
import { attributeFor, castProblem, spendPoint } from './spells.ts'
import { rowOf } from './tables.ts'
import { unlockFrom } from './unlock.ts'
import { distance, hasLineOfSight, seesInvisible, visibleMonsters } from './vision.ts'

// 移動画面で唱える呪文（契約の CastSpellInField）と、品の呪文（itemUse.ts）の効果。敵にかけるものは、効果が戦闘と同じ。ほかに、施錠ドアを開ける DESTO と、宝箱の罠を見破る CALFO がある

/** 方向を決めて唱える。戦闘には入らない（REQ-68） */
export interface FieldSpellCommand {
  readonly type: 'CastInField'
  readonly character: number
  readonly spell: string
  readonly direction: Direction
}

type Field = NonNullable<SpellRow['field']>

/** 呪文の届くマスの数（REQ-71） */
export const spellRange = ({ level }: { readonly level: number }, { range }: Context['rules']): number =>
  range.spellBase + Math.floor(level / range.spellLevelDivisor)

/** 唱える（REQ-64, 72）。turn は呼ぶ側が進める */
export function castInField(
  game: Game,
  { character, spell, direction }: FieldSpellCommand,
  context: Context,
): Accepted | Rejected {
  const { tables } = context
  const member = memberOf(game, character)
  if (!member) return reject('NotInParty')
  if (member.status !== 'Ok') return reject('NotOk')
  const problem = castProblem(member, spell, 'Exploration', context)
  if (problem) return reject(problem)
  const paid = accept(spendPoint(game, member, spell, tables), [{ type: 'SpellCast', character, spell }])
  const row = rowOf(tables.spells.spells, spell)
  if (row.effect.type === 'Unlock') {
    const opened = unlockFrom(paid.game, character, direction, spellRange(member, context.rules))
    return accept(opened.game, [...paid.events, ...opened.events])
  }
  if (row.effect.type === 'XRay') {
    const range = spellRange(member, context.rules)
    const inspected = inspectFrom(paid.game, character, direction, range, context)
    return accept(inspected.game, [...paid.events, ...inspected.events])
  }
  const casterAttribute = attributeFor(member, spell, tables)
  return hurl(game, paid, { member, casterAttribute, row, direction }, context)
}

interface Throw {
  /** 唱えるか、品を使う者 */
  readonly member: Game['roster'][number]
  /** AimedGroup と同じ */
  readonly casterAttribute: number | null
  readonly row: SpellRow
  readonly direction: Direction
}
/** 呪文の効果を、まっすぐ飛ばす（REQ-66, 67）。paid は、MP か品を使った後の状態と知らせ。見え方は、使う前の game による */
export function hurl(
  game: Game,
  paid: Accepted,
  { member, casterAttribute, row, direction }: Throw,
  context: Context,
): Accepted {
  const { rules, tables } = context
  const { field } = row
  if (!field) throw new Error(`${row.id} の、移動画面での対象がない`)

  const { position, floor } = placeOf(game)
  const { landsAt, target } = fly(floor, position, direction, spellRange(member, rules))
  // 当たらなくても、MASOPIC の効果は消える（REQ-130）
  const { game: spent, events: revealed } = dropMasopic(paid.game)
  if (!target) return accept(spent, [...paid.events, { type: 'SpellMissed' }, ...revealed])

  const isNear = (party: MonstersView) =>
    distance(landsAt, party) <= rules.range.areaRadius && hasLineOfSight(floor, landsAt, party)
  const others = field.area ? floor.monsters.filter((party) => party !== target && isNear(party)) : []
  const place = game.party.members.indexOf(member.id)
  // 見えない相手のことは、教えない（REQ-81）。MASOPIC の消える前の見え方による
  const visible = visibleMonsters(game, tables)
  const hits = [target, ...others].map((party) => ({
    party,
    isSeen: visible.includes(party.id),
    ...strike(
      game,
      party,
      {
        row,
        field,
        place,
        casterLevel: member.level,
        casterAttribute,
        position,
        isSeen: visible.includes(party.id),
      },
      context,
    ),
  }))

  const leftOf = new Map(hits.map(({ party, left }) => [party.id, left]))
  const struck = changeParties(spent, (party) => (leftOf.has(party.id) ? leftOf.get(party.id) : party))
  const shared = shareXp(
    struck,
    hits.reduce((sum, { xp }) => sum + xp, 0),
  )
  const fallen = hits.flatMap(({ party, left }) => (left ? [] : [party]))
  const cleared = settleParties(shared.game, fallen, context)
  const isNoticed = hits.some(({ party, left, isSeen }) => isSeen && hasNoticed(party, left))
  return accept(cleared.game, [
    ...paid.events,
    ...hits.flatMap(({ events }) => events),
    ...shared.events,
    ...cleared.events,
    ...(isNoticed ? [{ type: 'Noticed' as const }] : []),
    ...revealed,
  ])
}

interface Bolt {
  readonly row: SpellRow
  readonly field: Field
  /** 唱えるか、品を使った者の、並び順の番号 */
  readonly place: number
  readonly casterLevel: number
  readonly casterAttribute: number | null
  /** パーティのいるマス */
  readonly position: Cell
  /** 当たる組が見えているか */
  readonly isSeen: boolean
}
interface Struck {
  /** 全滅したら undefined */
  readonly left: MonstersView | undefined
  readonly xp: number
  readonly events: readonly GameEvent[]
}

/** 1つのモンスターパーティに当てる。全体の呪文でなければ、先頭のグループだけに効く（REQ-66） */
function strike(game: Game, party: MonstersView, bolt: Bolt, context: Context): Struck {
  const { rules, tables } = context
  const { row, field, place, casterLevel, casterAttribute, position, isSeen } = bolt
  const { effect } = row
  if (effect.type === 'Charm') return befriend(party, bolt, context)
  const lulls = effect.type === 'Inflict' && effect.status === 'Asleep'
  // 気づかれずに編成を調べられないように、名前もグループの数も教えない
  if (lulls && isAllAsleep(party)) {
    return { left: react(party, lulls, position), xp: 0, events: [{ type: 'AlreadyAsleep', seen: isSeen }] }
  }
  const events: GameEvent[] = []
  let xp = 0
  const groups = party.groups.map((group, i) => {
    if (i > 0 && field.target !== 'AllFoes') return group
    const { monsterId, identified, weakened, fizzled } = group
    const { invisible } = rowOf(tables.monsters.monsters, monsterId)
    const foe = isSeen && (seesInvisible(game) || !invisible) ? { monsterId, identified } : null
    if (effect.type === 'ArmorClass') {
      events.push({ type: 'FoesExposed', foe, change: effect.change })
      return weakenFor(group, (weakened?.change ?? 0) + effect.change, rules.duration.shortTurns)
    }
    if (effect.type === 'Fizzle') {
      events.push({ type: 'FoesFizzled', foe })
      return fizzleFor(group, (fizzled?.strength ?? 0) + casterLevel, rules.duration.shortTurns)
    }
    const isBoss = isBossKind(game, party.id, monsterId)
    const dodgePercent = bossTraits(game, party.id, monsterId, context.tables)?.dodgePercent ?? 0
    const aimed = { monsterParty: party.id, group, isBoss, dodgePercent, casterLevel, casterAttribute, foe }
    const result = affectGroup(aimed, effect, field.target === 'Foe' ? place : null, context)
    events.push(...result.events)
    xp += result.xp
    return result.group
  })
  const left = survivorsOf({ ...party, groups })
  // やり過ごせるかを知らせる。見えない相手のことは、教えない（REQ-81）
  if (lulls && left && isSeen) events.push({ type: 'Lulled', all: isAllAsleep(left) })
  return { left: left && react(left, lulls, position), xp, events }
}

/** 魅了して、友好的にする（REQ-227）。効かなければ、ほかの呪文と同じく追ってくる */
function befriend(
  party: MonstersView,
  { casterLevel, position, isSeen: seen }: Bolt,
  { dice, rules, tables }: Context,
): Struck {
  const told = (outcome: 'Befriended' | 'Resisted' | 'Immune' | 'Already') =>
    [{ type: 'PartyCharmed', outcome, seen }] as const
  if (party.friendly) return { left: party, xp: 0, events: told('Already') }
  const level = Math.max(
    ...party.groups.map(({ monsterId }) => rowOf(tables.monsters.monsters, monsterId).hp.count),
  )
  const chance = charmChance(casterLevel, level, rules)
  // 標的も、友好的にならない（REQ-309）
  if (party.boss || party.target)
    return { left: react(party, false, position), xp: 0, events: told('Immune') }
  if (!dice.chance({ kind: 'FoeCharmed', monsterParty: party.id }, chance))
    return { left: react(party, false, position), xp: 0, events: told('Resisted') }
  const mode = party.mode === 'IdleAsleep' ? party.mode : 'IdleWandering'
  return {
    left: { ...calm(party), mode, friendly: true, charmed: true, lostSightTurns: 0 },
    xp: 0,
    events: told('Befriended'),
  }
}

/** 全員が眠っているか。麻痺した者は、意識があるとみなす */
const isAllAsleep = (party: MonstersView): boolean => !hasMember(party, ({ status }) => status !== 'Asleep')

/** 受けた相手は、全員が目覚めて追ってくる（REQ-76）。眠らせる呪文なら起こさず、全員が眠れば追わせない（REQ-129） */
function react(party: MonstersView, lulls: boolean, position: Cell): MonstersView {
  if (!lulls) return chase(changeMonsters(party, wake), position)
  if (!isAllAsleep(party)) return chase(party, position)
  return { ...calm(party), mode: 'IdleAsleep', lostSightTurns: 0 }
}
