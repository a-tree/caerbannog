import type { Item } from '../generated/save-data.ts'
import { landBlows } from './blows.ts'
import { isSameCell, placeOf, withFloor, type Cell, type Direction } from './cells.ts'
import { changeParties, dropMasopic, shareXp, withHp } from './engagement.ts'
import { definitionOf, memberOf, withCharacters } from './equipment.ts'
import type { DeepReadonly, Game } from './game.ts'
import { attackOf, memberHitChance } from './melee.ts'
import { changeMonsters, wake } from './pursuit.ts'
import { chase, clearParties, fly, hasNoticed, survivorsOf } from './ranged.ts'
import { accept, reject, type Accepted, type Context, type Foe, type Rejected } from './result.ts'
import { rowOf, type Tables } from './tables.ts'
import { seesInvisible, visibleMonsters } from './vision.ts'

// 移動画面での射撃（契約の RangedAttack）。計算は、戦闘で先頭のグループを1回打つのと同じ。投擲は Issue #9 で足す

/** 弓か石弓で、弾を1つ撃つ。戦闘には入らない（REQ-68） */
export interface ShootCommand {
  readonly type: 'Shoot'
  readonly character: number
  readonly direction: Direction
}

type Member = Game['roster'][number]

/** 弾を1つ撃つ（REQ-63, 69, 70, 72）。turn は呼ぶ側が進める */
export function shoot(
  game: Game,
  { character, direction }: ShootCommand,
  context: Context,
): Accepted | Rejected {
  const { dice, rules, tables } = context
  const member = memberOf(game, character)
  if (!member) return reject('NotInParty')
  if (member.status !== 'Ok') return reject('NotOk')
  const attack = attackOf(member, tables)
  if (attack.ammo === null) return reject('NoLauncher')
  const loaded = member.inventory.find(({ item }) => item.definitionId === attack.ammo)
  if (!loaded) return reject('NoAmmo')

  const { position, floor } = placeOf(game)
  const { landsAt, target } = fly(floor, position, direction, rules.range.shooting)
  // 見えない相手のことは、教えない（REQ-81）。MASOPIC の効果は、撃つと消える（REQ-130）
  const isSeen = target !== undefined && visibleMonsters(game, tables).includes(target.id)
  const revealed = dropMasopic(withCharacters(game, spend(member, loaded.item)))
  const fired = revealed.game
  // 戦闘と同じく、先頭のグループの、並び順の番号で決まる1体を狙う
  const group = target?.groups[0]
  const index = game.party.members.indexOf(character) % (group?.members.length ?? 1)
  const aimed = group?.members[index]
  if (!target || !group || !aimed) {
    return accept(dropAmmo(fired, landsAt, attack.ammo, tables), [
      { type: 'ShotMissed', character, seen: false },
      ...revealed.events,
    ])
  }

  const row = rowOf(tables.monsters.monsters, group.monsterId)
  // 見える組でも、当たった1体が透明なら、名前は伏せる
  const isNamed = isSeen && (seesInvisible(game) || !row.invisible)
  const foe: Foe | null = isNamed ? { monsterId: group.monsterId, identified: group.identified } : null
  const chance = memberHitChance(attack.hit, row.ac + (group.weakened?.change ?? 0), 1, tables)
  const blow = { times: 1, chance, multiplier: 1 }
  const { hits, damage, beheaded, hp } = landBlows(member, attack, blow, aimed, group.monsterId, {
    dice,
    tables,
  })
  // 外れたら、相手は気づかない
  if (hits === 0) {
    return accept(dropAmmo(fired, landsAt, attack.ammo, tables), [
      { type: 'ShotMissed', character, seen: isSeen },
      ...revealed.events,
    ])
  }

  const left = survivorsOf(withHp(target, 0, index, hp))
  const provoked = left && chase(changeMonsters(left, wake), position)
  const shot = changeParties(fired, (party) => (party.id === target.id ? provoked : party))
  const killed = hp === 0 ? shareXp(shot, row.xp) : accept(shot)
  const fallen = provoked ? accept(killed.game) : clearParties(killed.game, [target], context)
  const isNoticed = isSeen && hasNoticed(target, provoked)
  return accept(fallen.game, [
    { type: 'ShotHit', character, foe, damage, killed: hp === 0 && !beheaded },
    ...(beheaded ? [{ type: 'FoeBeheaded' as const, character, foe }] : []),
    ...killed.events,
    ...fallen.events,
    ...(isNoticed ? [{ type: 'Noticed' as const }] : []),
    ...revealed.events,
  ])
}

/** 束から1つ減らす。なくなれば、持ち物の枠が空く */
const spend = (member: Member, { id }: DeepReadonly<Item>): Member => ({
  ...member,
  inventory: member.inventory.flatMap((entry) => {
    if (entry.item.id !== id) return [entry]
    const quantity = entry.item.quantity - 1
    return quantity === 0 ? [] : [{ ...entry, item: { ...entry.item, quantity } }]
  }),
})

/** 弾を1つ、床に落とす。同じ弾の束があれば、上限までまとめる */
function dropAmmo(game: Game, { x, y }: Cell, definitionId: string, tables: Tables): Game {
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
