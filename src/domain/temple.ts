import { memberOf } from './equipment.ts'
import { rollDice } from './dice.ts'
import type { Game } from './game.ts'
import { accept, reject, type Accepted, type Context, type Rejected } from './result.ts'
import type { Tables } from './tables.ts'

/** 寺院の治療。規則は docs/design/town-rules.md の「寺院」 */
export interface TempleCommand {
  readonly type: 'HealAtTemple'
  /** 治す相手。パーティにいなくてもよい */
  readonly target: number
  /** 料金を払う者。患者と同じでもよい */
  readonly payer: number
}

type Member = Game['roster'][number]

/** 治療の料金と、失敗することがあるか。治療できない状態なら null */
export function treatmentOf({ status, level }: Member, { townServices }: Tables) {
  const row = townServices.temple.find(({ id }) => id === status)
  return row ? { ...row, cost: row.costPerLevel * level } : null
}

/** 呼ぶ側が、街の入力待ちであることを確かめておく */
export function executeTemple(
  game: Game,
  { target, payer }: TempleCommand,
  { dice, tables }: Context,
): Accepted | Rejected {
  const patient = game.roster.find((c) => c.id === target)
  if (!patient) return reject('NoCharacter')
  const treatment = treatmentOf(patient, tables)
  if (!treatment) return reject('NotTreatable')
  const donor = memberOf(game, payer)
  if (!donor) return reject('NotInParty')
  if (donor.gold < treatment.cost) return reject('NoGold')

  const { success, hp } = treatment
  const probability = success
    ? Math.min(1, (success.base + success.perVitality * patient.attributes.vitality) / 100)
    : 1
  const healed = !success || dice.chance({ kind: 'TreatmentSucceeds', character: target }, probability)
  const weeks = healed
    ? rollDice(dice, { kind: 'TreatmentWeeks', character: target }, tables.townServices.templeAging.weeks)
    : 0
  const after: Pick<Member, 'status' | 'hp'> = healed
    ? { status: 'Ok', hp: { Unchanged: patient.hp, One: 1, Full: patient.maxHp }[hp] }
    : { status: patient.status === 'Dead' ? 'Ashes' : 'Lost', hp: 0 }

  // 患者が自分で払うこともあるので、お金と状態を順に変える
  const roster = game.roster
    .map((c) => (c.id === payer ? { ...c, gold: c.gold - treatment.cost } : c))
    .map((c) => (c.id === target ? { ...c, ...after, age: c.age + weeks } : c))
  return accept({ ...game, roster })
}
