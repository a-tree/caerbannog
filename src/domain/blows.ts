import { memberBeheadingChance } from './afflictions.ts'
import { rollDice } from './dice.ts'
import type { Game } from './game.ts'
import type { MemberAttack } from './melee.ts'
import type { MonsterView } from './pursuit.ts'
import type { Context } from './result.ts'
import { rowOf, type Tables } from './tables.ts'

// 味方の一打。戦闘の打撃（combat.ts）と、移動画面の射撃と投擲（shooting.ts）で同じ計算をする。モンスターの一打は、相手がパーティでも、モンスターでも同じ

export interface Blows {
  /** 当たった回数と、その分のダメージの合計 */
  readonly hits: number
  readonly damage: number
  readonly beheaded: boolean
  /** 相手の残りの HP */
  readonly hp: number
}

/** 相手の1体を times 回打つ。chance は1回ごとに当たる確率、multiplier はダメージの倍率。端数は四捨五入する */
export function landBlows(
  { id, level }: Game['roster'][number],
  attack: MemberAttack,
  { times, chance, multiplier }: { times: number; chance: number; multiplier: number },
  target: MonsterView,
  monsterId: string,
  { dice, tables }: Pick<Context, 'dice' | 'tables'>,
): Blows {
  const { asleepMultiplier, slayMultiplier } = tables.combat.damage
  const row = rowOf(tables.monsters.monsters, monsterId)
  let hits = 0
  let sum = 0
  for (let i = 0; i < times; i++) {
    if (!dice.chance({ kind: 'MemberHits', character: id }, chance)) continue
    hits++
    sum += rollDice(dice, { kind: 'MemberDamage', character: id }, attack.dice)
  }
  const damage = Math.round(
    sum *
      multiplier *
      (target.status === 'Asleep' ? asleepMultiplier : 1) *
      (attack.slays.includes(row.kind) ? slayMultiplier : 1),
  )
  const left = Math.max(0, target.hp - damage)
  const beheaded =
    attack.beheads &&
    damage > 0 &&
    left > 0 &&
    dice.chance({ kind: 'MemberBeheads', character: id }, memberBeheadingChance(level, row.hp.count, tables))
  return { hits, damage, beheaded, hp: beheaded ? 0 : left }
}

/** モンスターの1体の、1ラウンドの打撃。chance は1回ごとに当たる確率。damage は、倍率を掛ける前の合計 */
export function landMonsterBlows(
  { attacks }: Tables['monsters']['monsters'][number],
  monsterParty: number,
  chance: number,
  { dice }: Pick<Context, 'dice'>,
): Pick<Blows, 'hits' | 'damage'> {
  let hits = 0
  let damage = 0
  for (const attack of attacks) {
    if (!dice.chance({ kind: 'MonsterHits', monsterParty }, chance)) continue
    hits++
    damage += rollDice(dice, { kind: 'MonsterDamage', monsterParty }, attack)
  }
  return { hits, damage }
}
