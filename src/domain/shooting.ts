import type { Item } from '../generated/save-data.ts'
import { landBlows } from './blows.ts'
import { isSameCell, placeOf, withFloor, type Cell, type Direction } from './cells.ts'
import { changeParties, dropMasopic, shareXp, withMember } from './engagement.ts'
import { definitionOf, memberOf, spendOne, weaponOf, withCharacters } from './equipment.ts'
import type { DeepReadonly, Game } from './game.ts'
import { attackOf, lobHit, memberHitChance, type MemberAttack } from './melee.ts'
import { coatedBlow, hasCoat, poisonFoe, toldPoison, uncoat } from './poison.ts'
import { changeMonsters, wake, type MonstersView, type MonsterView } from './pursuit.ts'
import { chase, fly, hasNoticed, settleParties, survivorsOf } from './ranged.ts'
import {
  accept,
  reject,
  type Accepted,
  type Context,
  type Foe,
  type GameEvent,
  type Rejected,
} from './result.ts'
import { rowOf, type Tables } from './tables.ts'
import { seesInvisible, visibleMonsters } from './vision.ts'

// 移動画面での射撃と投擲（契約の RangedAttack）と、毒の瓶を投げること。計算は、戦闘で先頭のグループを1回打つのと同じ。どちらになるかは、装備している武器で決まる

/** 弓か石弓で弾を1つ撃つか、装備している武器を投げる。戦闘には入らない（REQ-68） */
export interface ShootCommand {
  readonly type: 'Shoot'
  readonly character: number
  readonly direction: Direction
}

/** 撃つ弾か、投げる武器 */
export interface Missile {
  /** 減る品。投げるなら、装備している武器 */
  readonly item: DeepReadonly<Item>
  readonly thrown: boolean
  /** 投げても手元に戻るか（REQ-260） */
  readonly returns: boolean
  /** 毒を塗ってあるか。弓と石弓に塗れば、弾に効く（REQ-269） */
  readonly coated: boolean
  /** 届くマスの数 */
  readonly range: number
  readonly hit: number
  readonly multiplier: number
  readonly attack: MemberAttack
}

/** 装備している武器で、撃つか投げるもの。なければ、その理由 */
export function missileOf(
  member: Game['roster'][number],
  { rules, tables }: Pick<Context, 'rules' | 'tables'>,
): Missile | 'NoLauncher' | 'NoAmmo' {
  const attack = attackOf(member, tables)
  const { ammo, hit, thrown } = attack
  const coated = hasCoat(member, tables)
  if (ammo !== null) {
    const loaded = member.inventory.find(({ item }) => item.definitionId === ammo)
    if (!loaded) return 'NoAmmo'
    const { shooting: range } = rules.range
    return { item: loaded.item, thrown: false, returns: false, coated, range, hit, multiplier: 1, attack }
  }
  const held = weaponOf(member, tables)
  if (!thrown || !held) return 'NoLauncher'
  return { item: held.item, thrown: true, coated, range: rules.range.throwing, ...thrown, attack }
}

/** 弾を1つ撃つか、武器を1つ投げる（REQ-63, 69, 70, 72, 259, 260）。turn は呼ぶ側が進める */
export function shoot(
  game: Game,
  { character, direction }: ShootCommand,
  context: Context,
): Accepted | Rejected {
  const { dice, tables } = context
  const member = memberOf(game, character)
  if (!member) return reject('NotInParty')
  if (member.status !== 'Ok') return reject('NotOk')
  const missile = missileOf(member, context)
  if (typeof missile === 'string') return reject(missile)
  const { definitionId } = missile.item
  const drop = (after: Game, cell: Cell) =>
    missile.returns ? after : dropOne(after, cell, definitionId, tables)
  const thrown = missile.thrown ? definitionId : null
  // 投げる武器がなくなると、素手になる
  const spent: GameEvent[] =
    missile.thrown && !missile.returns && missile.item.quantity === 1
      ? [{ type: 'WeaponSpent', character, definitionId }]
      : []

  const flight = aim(game, character, direction, missile.range, context)
  const { landsAt, isSeen, target } = flight
  // MASOPIC の効果は、撃つか投げると消える（REQ-130）。塗った毒は、当たっても外れても落ちる（REQ-270）
  const clean = uncoat(member)
  const revealed = dropMasopic(
    withCharacters(game, missile.returns ? clean : spendOne(clean, missile.item.id)),
  )
  const fired = revealed.game
  if (!target) {
    return accept(drop(fired, landsAt), [
      { type: 'ShotMissed', character, thrown, seen: false },
      ...spent,
      ...revealed.events,
    ])
  }

  const { group, index, aimed, row, foe } = target
  const chance = memberHitChance(missile.hit, row.ac + (group.weakened?.change ?? 0), 1, tables)
  const blow = { times: 1, chance, multiplier: missile.multiplier }
  const { hits, damage, beheaded, hp } = landBlows(member, missile.attack, blow, aimed, group.monsterId, {
    dice,
    tables,
  })
  // 外れたら、相手は気づかない
  if (hits === 0) {
    return accept(drop(fired, landsAt), [
      { type: 'ShotMissed', character, thrown, seen: isSeen },
      ...spent,
      ...revealed.events,
    ])
  }

  const struckFoe = { aimed, row, monsterParty: target.party.id, foe, damage, hp }
  const envenomed = coatedBlow(member, struckFoe, context)
  const struck = withMember(target.party, 0, index, { hp, ...envenomed.change })
  const left = survivorsOf(struck)
  const chasing = left && chase(changeMonsters(left, wake), placeOf(game).position)
  const shot = changeParties(fired, (party) => (party.id === target.party.id ? chasing : party))
  const killed = hp === 0 ? shareXp(shot, row.xp) : accept(shot)
  const fallen = settleParties(killed.game, chasing ? [] : [target.party], context)
  const isNoticed = isSeen && hasNoticed(target.party, chasing)
  return accept(fallen.game, [
    { type: 'ShotHit', character, thrown, foe, damage, killed: hp === 0 && !beheaded },
    ...(beheaded ? [{ type: 'FoeBeheaded' as const, character, foe }] : []),
    ...envenomed.events,
    ...spent,
    ...killed.events,
    ...fallen.events,
    ...(isNoticed ? [{ type: 'Noticed' as const }] : []),
    ...revealed.events,
  ])
}

/** 毒の瓶を投げる（REQ-271）。当たれば毒にし、ダメージは与えない。当たっても外れても、瓶は割れてなくなる。turn は呼ぶ側が進める */
export function throwVial(
  game: Game,
  member: Game['roster'][number],
  item: number,
  direction: Direction,
  context: Context,
): Accepted {
  const { dice, rules, tables } = context
  const { id: character } = member
  const definitionId = member.inventory.find((e) => e.item.id === item)?.item.definitionId
  if (definitionId === undefined) throw new Error(`${character} が ${item} を持っていない`)
  const { target, isSeen } = aim(game, character, direction, rules.range.throwing, context)
  const revealed = dropMasopic(withCharacters(game, spendOne(member, item)))
  const used: GameEvent = { type: 'ItemUsed', character, definitionId }
  const chanceOf = ({ row, group }: Aimed) =>
    memberHitChance(lobHit(member, tables), row.ac + (group.weakened?.change ?? 0), 1, tables)
  if (!target || !dice.chance({ kind: 'MemberHits', character }, chanceOf(target))) {
    return accept(revealed.game, [
      used,
      { type: 'ShotMissed', character, thrown: definitionId, seen: isSeen },
      ...revealed.events,
    ])
  }
  const { party, index, aimed, row, foe } = unpoisoned(target)
  const { outcome, change } = poisonFoe(aimed, row, party.id, context)
  const chasing = chase(changeMonsters(withMember(party, 0, index, change), wake), placeOf(game).position)
  const after = changeParties(revealed.game, (other) => (other.id === party.id ? chasing : other))
  return accept(after, [
    used,
    toldPoison(foe, outcome),
    ...(isSeen && hasNoticed(party, chasing) ? [{ type: 'Noticed' as const }] : []),
    ...revealed.events,
  ])
}

/** 狙う1体 */
interface Aimed {
  readonly party: MonstersView
  readonly group: MonstersView['groups'][number]
  readonly index: number
  readonly aimed: MonsterView
  readonly row: Tables['monsters']['monsters'][number]
  /** 知らせに出す名前。見えない相手なら null */
  readonly foe: Foe | null
}

/** 毒の瓶を当てる1体。見えている相手がもう毒を受けていれば、同じグループの、次の毒でない者にする（REQ-271） */
function unpoisoned(target: Aimed): Aimed {
  const { group, index, aimed, foe } = target
  if (!aimed.poison || !foe) return target
  const { members } = group
  const others = members.map((_, i) => (index + i) % members.length)
  const next = others.find((i) => !members[i]?.poison)
  const found = next === undefined ? undefined : members[next]
  return next === undefined || !found ? target : { ...target, index: next, aimed: found }
}

/** まっすぐ飛ばした先と、そこにいる相手。戦闘と同じく、先頭のグループの、並び順の番号で決まる1体を狙う */
function aim(
  game: Game,
  character: number,
  direction: Direction,
  range: number,
  { tables }: Pick<Context, 'tables'>,
): { readonly landsAt: Cell; readonly isSeen: boolean; readonly target: Aimed | undefined } {
  const { position, floor } = placeOf(game)
  const { landsAt, target: party } = fly(floor, position, direction, range)
  const group = party?.groups[0]
  const index = game.party.members.indexOf(character) % (group?.members.length ?? 1)
  const aimed = group?.members[index]
  if (!party || !group || !aimed) return { landsAt, isSeen: false, target: undefined }
  // 見えない相手のことは、教えない（REQ-81）
  const isSeen = visibleMonsters(game, tables).includes(party.id)
  const { monsterId, identified } = group
  const row = rowOf(tables.monsters.monsters, monsterId)
  // 見える組でも、当たった1体が透明なら、名前は伏せる
  const foe = isSeen && (seesInvisible(game) || !row.invisible) ? { monsterId, identified } : null
  return { landsAt, isSeen, target: { party, group, index, aimed, row, foe } }
}

/** 弾か投げた武器を1つ、床に落とす。同じ品の束があれば、上限までまとめる */
function dropOne(game: Game, { x, y }: Cell, definitionId: string, tables: Tables): Game {
  const { dungeon, floor } = placeOf(game)
  const { maxStack } = definitionOf(definitionId, tables)
  const pile = floor.items.find(
    (placed) =>
      isSameCell(placed, { x, y }) &&
      placed.item.definitionId === definitionId &&
      !placed.item.coated &&
      placed.item.quantity < maxStack,
  )
  if (pile) {
    const { item } = pile
    const items = floor.items.map((placed) =>
      placed === pile ? { ...pile, item: { ...item, quantity: item.quantity + 1 } } : placed,
    )
    return { ...game, dungeon: withFloor(dungeon, { ...floor, items }) }
  }
  const item: Item = { id: game.nextId, definitionId, quantity: 1, curseKnown: false }
  const items = [...floor.items, { x, y, item }]
  return { ...game, nextId: game.nextId + 1, dungeon: withFloor(dungeon, { ...floor, items }) }
}
