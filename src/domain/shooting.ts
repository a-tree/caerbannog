import type { Item } from '../generated/save-data.ts'
import { landBlows } from './blows.ts'
import { isSameCell, placeOf, withFloor, type Cell, type Direction } from './cells.ts'
import { changeParties, dropMasopic, shareXp, withHp } from './engagement.ts'
import { definitionOf, memberOf, spendOne, withCharacters } from './equipment.ts'
import type { DeepReadonly, Game } from './game.ts'
import { attackOf, memberHitChance, type MemberAttack } from './melee.ts'
import { changeMonsters, wake } from './pursuit.ts'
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

// 移動画面での射撃と投擲（契約の RangedAttack）。計算は、戦闘で先頭のグループを1回打つのと同じ。どちらになるかは、装備している武器で決まる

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
  if (ammo !== null) {
    const loaded = member.inventory.find(({ item }) => item.definitionId === ammo)
    if (!loaded) return 'NoAmmo'
    const { shooting: range } = rules.range
    return { item: loaded.item, thrown: false, returns: false, range, hit, multiplier: 1, attack }
  }
  const held = member.inventory.find(
    ({ item, equipped }) => equipped && definitionOf(item.definitionId, tables).slot === 'Weapon',
  )
  if (!thrown || !held) return 'NoLauncher'
  return { item: held.item, thrown: true, range: rules.range.throwing, ...thrown, attack }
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

  const { position, floor } = placeOf(game)
  const { landsAt, target } = fly(floor, position, direction, missile.range)
  // 見えない相手のことは、教えない（REQ-81）。MASOPIC の効果は、撃つか投げると消える（REQ-130）
  const isSeen = target !== undefined && visibleMonsters(game, tables).includes(target.id)
  const revealed = dropMasopic(
    missile.returns ? game : withCharacters(game, spendOne(member, missile.item.id)),
  )
  const fired = revealed.game
  // 戦闘と同じく、先頭のグループの、並び順の番号で決まる1体を狙う
  const group = target?.groups[0]
  const index = game.party.members.indexOf(character) % (group?.members.length ?? 1)
  const aimed = group?.members[index]
  if (!target || !group || !aimed) {
    return accept(drop(fired, landsAt), [
      { type: 'ShotMissed', character, thrown, seen: false },
      ...spent,
      ...revealed.events,
    ])
  }

  const row = rowOf(tables.monsters.monsters, group.monsterId)
  // 見える組でも、当たった1体が透明なら、名前は伏せる
  const isNamed = isSeen && (seesInvisible(game) || !row.invisible)
  const foe: Foe | null = isNamed ? { monsterId: group.monsterId, identified: group.identified } : null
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

  const left = survivorsOf(withHp(target, 0, index, hp))
  const chasing = left && chase(changeMonsters(left, wake), position)
  const shot = changeParties(fired, (party) => (party.id === target.id ? chasing : party))
  const killed = hp === 0 ? shareXp(shot, row.xp) : accept(shot)
  const fallen = settleParties(killed.game, chasing ? [] : [target], context)
  const isNoticed = isSeen && hasNoticed(target, chasing)
  return accept(fallen.game, [
    { type: 'ShotHit', character, thrown, foe, damage, killed: hp === 0 && !beheaded },
    ...(beheaded ? [{ type: 'FoeBeheaded' as const, character, foe }] : []),
    ...spent,
    ...killed.events,
    ...fallen.events,
    ...(isNoticed ? [{ type: 'Noticed' as const }] : []),
    ...revealed.events,
  ])
}

/** 弾か投げた武器を1つ、床に落とす。同じ品の束があれば、上限までまとめる */
function dropOne(game: Game, { x, y }: Cell, definitionId: string, tables: Tables): Game {
  const { dungeon, floor } = placeOf(game)
  const { maxStack } = definitionOf(definitionId, tables)
  const pile = floor.items.find(
    (placed) =>
      isSameCell(placed, { x, y }) &&
      placed.item.definitionId === definitionId &&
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
