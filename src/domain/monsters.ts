import type { Dungeon, Floor, LetterAssignment, MonsterParty, Scenario } from '../generated/save-data.ts'
import { mapAreas, SIDES } from './areas.ts'
import { isSameCell, type Cell, type DungeonView } from './cells.ts'
import { rollDice } from './dice.ts'
import type { DeepReadonly, Game } from './game.ts'
import { membersOf } from './party.ts'
import type { Context, DungeonContext } from './result.ts'
import { rowOf, type Tables } from './tables.ts'
import { freeCells } from './vacancy.ts'

// モンスターの配置と、友好的かどうかの決定

/**
 * 合否判定に合格した形状に、モンスターを置く（REQ-31, 121）。1つの部屋に1組までにし、ドアの前と、
 * 落とし穴などの通り抜けられないマスのある部屋を避ける。眠っていて動かない相手が、通り道をふさがないようにするため。
 * 入った直後に襲われないように、入口の部屋も避ける。
 * 最後に、強い徘徊者を1組、確率で加える。
 * 部屋は縦も横も2マス以上あるので、空きマスも残る（REQ-164）
 */
export function placeMonsters(
  dungeon: Dungeon,
  { letterMap, goal, commission }: DeepReadonly<Scenario>,
  context: DungeonContext,
): Dungeon {
  const { dice, rules, tables } = context
  const { minMonsters, maxMonsters } = rules.placement
  const { minDepth, percent } = rules.strongWanderer
  let { nextId } = context
  const areas = mapAreas(dungeon)
  const boss =
    goal.boss?.defeated === false ? rowOf(tables.scenarioParts.goals, goal.definitionId).boss : null
  const target =
    goal.target?.defeated === false && commission?.target
      ? { letter: goal.target.letter, formation: commission.target.formation }
      : null
  /** 目的の場所に置く組（REQ-242, 309） */
  const createLair = (): MonsterParty[] => {
    if (boss) return [createBossParty(nextId++, dungeon.goalAt, boss, context)]
    if (!target) return []
    const party = createParty(nextId++, dungeon.goalAt, { ...target, strongWanderer: false }, context)
    return [{ ...party, target: true }]
  }
  const floors = dungeon.floors.map((floor): Floor => {
    const { depth, doors } = floor
    const here = letterMap.filter((row) => row.depth === depth)
    const rows = here.filter(({ strongWanderer }) => !strongWanderer)
    const strong = here.filter(({ strongWanderer }) => strongWanderer)
    const lair = depth === dungeon.goalAt.depth ? createLair() : []
    if (rows.length === 0) return { ...floor, monsters: lair }
    const beside = ({ x, y }: Cell) => SIDES.map(({ dx, dy }) => ({ depth, x: x + dx, y: y + dy }))
    const barriers = barriersOf(floor, tables).flatMap(beside)
    const blocked = new Set(
      [dungeon.entrance, ...(lair.length > 0 ? [dungeon.goalAt] : []), ...barriers].map((position) =>
        areas.at(position),
      ),
    )
    let free = freeCells(dungeon, floor).filter(
      (cell) =>
        !beside(cell).some((next) => doors.some((door) => isSameCell(door, next))) &&
        !blocked.has(areas.at({ depth, ...cell })),
    )
    const count = dice.roll({ kind: 'MonsterCount' }, minMonsters, maxMonsters)
    const monsters: MonsterParty[] = []
    const place = (candidates: typeof rows) => {
      const cell = dice.pick({ kind: 'MonsterCell' }, free)
      const room = areas.at({ depth, ...cell })
      free = free.filter((other) => areas.at({ depth, ...other }) !== room)
      monsters.push(createParty(nextId++, cell, dice.pick({ kind: 'MonsterLetter' }, candidates), context))
    }
    while (monsters.length < count && free.length > 0) place(rows)
    const canAdd = depth >= minDepth && strong.length > 0 && free.length > 0
    if (canAdd && dice.chance({ kind: 'StrongWanderer' }, percent / 100)) place(strong)
    return { ...floor, monsters: [...lair, ...monsters] }
  })
  return { ...dungeon, floors }
}

/** 入ると必ずほかへ移るので、通り抜けられないマス */
function barriersOf({ traps, repeatableEvents }: Floor, { traps: { floorTraps } }: Tables): Cell[] {
  return [
    ...traps.filter(({ trapType }) => ['Fall', 'Teleport'].includes(rowOf(floorTraps, trapType).effect)),
    ...repeatableEvents.filter(({ effect }) => effect === 'TownWarp'),
  ]
}

function createParty(
  id: number,
  { x, y }: Cell,
  { letter, formation, strongWanderer }: Omit<DeepReadonly<LetterAssignment>, 'depth'>,
  { dice, rules, tables }: DungeonContext,
): MonsterParty {
  // 強い徘徊者は、必ず起きている
  const isAsleep =
    !strongWanderer && dice.chance({ kind: 'MonsterAsleep' }, rules.monster.asleepPercent / 100)
  return {
    ...{ id, x, y, letter, boss: false, lostSightTurns: 0, dazed: false },
    mode: isAsleep ? 'IdleAsleep' : 'IdleWandering',
    // ダンジョンに入るときに決める
    friendly: false,
    groups: formation.map(({ monsterId, min, max }) => ({
      monsterId,
      identified: false,
      members: Array.from({ length: dice.roll({ kind: 'GroupSize' }, min, max) }, () => ({
        hp: rollDice(dice, { kind: 'MonsterHp' }, rowOf(tables.monsters.monsters, monsterId).hp),
        status: isAsleep ? 'Asleep' : 'Ok',
        silenced: false,
      })),
    })),
  }
}

/** 種類と数から、元気なモンスターを作る */
export function freshMonsters(
  monsterId: string,
  count: number,
  { dice, tables }: Pick<DungeonContext, 'dice' | 'tables'>,
): readonly MonsterParty['groups'][number]['members'][number][] {
  const { hp } = rowOf(tables.monsters.monsters, monsterId)
  return Array.from({ length: count }, () => ({
    ...{ hp: rollDice(dice, { kind: 'MonsterHp' }, hp), status: 'Ok', silenced: false },
  }))
}

/** ボスと、その手下（REQ-242）。どちらも起きている */
function createBossParty(
  id: number,
  { x, y }: Cell,
  { monster, letter, minions }: NonNullable<Tables['scenarioParts']['goals'][number]['boss']>,
  { dice, tables }: DungeonContext,
): MonsterParty {
  const groupOf = (monsterId: string, count: number): MonsterParty['groups'][number] => ({
    monsterId,
    identified: false,
    members: [...freshMonsters(monsterId, count, { dice, tables })],
  })
  return {
    ...{ id, x, y, letter, boss: true, lostSightTurns: 0, dazed: false, friendly: false },
    mode: 'IdleWandering',
    groups: [groupOf(monster, 1), groupOf(minions.monster, minions.count)],
  }
}

/** 全ての階のモンスターが友好的かどうかを、入るときに決める（REQ-131）。Good の者がいなければ、全て友好的でない */
export function decideFriendly(
  dungeon: DungeonView,
  party: Pick<Game, 'party' | 'roster'>,
  { dice, tables }: Pick<Context, 'dice' | 'tables'>,
): DungeonView {
  const hasGood = membersOf(party).some(({ alignment }) => alignment === 'Good')
  const isFriendly = (monsters: DeepReadonly<MonsterParty>): boolean => {
    const percent = hasGood && !monsters.boss && !monsters.target ? friendlyPercent(monsters, tables) : 0
    return percent > 0 && dice.chance({ kind: 'Friendly', monsterParty: monsters.id }, percent / 100)
  }
  return {
    ...dungeon,
    floors: dungeon.floors.map((floor) => ({
      ...floor,
      monsters: floor.monsters.map((monsters) => ({ ...monsters, friendly: isFriendly(monsters) })),
    })),
  }
}

/** 先頭のグループの種類で決まる */
function friendlyPercent({ groups }: DeepReadonly<MonsterParty>, { monsters }: Tables): number {
  const [lead] = groups
  if (!lead) return 0
  const { canBeFriendly, kind } = rowOf(monsters.monsters, lead.monsterId)
  return canBeFriendly ? rowOf(monsters.kinds, kind).friendlyPercent : 0
}
