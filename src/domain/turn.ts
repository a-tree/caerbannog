import { executeEquipment, type EquipmentCommand } from './equipment.ts'
import type { Game } from './game.ts'
import { executeInn, type InnCommand } from './inn.ts'
import { enterDungeon, executeMovement, type MovementCommand } from './movement.ts'
import { hasAbleMember } from './party.ts'
import { accept, reject, type Accepted, type Context, type Rejected } from './result.ts'
import { executeCreation, executeRoster, type CreationCommand, type RosterCommand } from './roster.ts'
import { executeShop, type ShopCommand } from './shop.ts'
import { executeTemple, type TempleCommand } from './temple.ts'
import { recordSeen } from './vision.ts'

export type { Accepted, Context, GameEvent, Reason, Rejected } from './result.ts'

/** プレイヤーの操作。Wait は、方向の入力で Enter を押して turn だけ進めること（REQ-38, 65） */
export type Command =
  | { readonly type: 'LeaveCamp' }
  | { readonly type: 'Wait' }
  | { readonly type: 'EnterDungeon' }
  | MovementCommand
  | RosterCommand
  | CreationCommand
  | ShopCommand
  | EquipmentCommand
  | InnCommand
  | TempleCommand

/** 操作を1つ行う。拒否なら状態も turn も変えない（REQ-06） */
export function execute(game: Game, command: Command, context: Context): Accepted | Rejected {
  if (command.type === 'CreateCharacter' || command.type === 'CancelCreation') {
    if (game.phase.kind === 'BonusAllocation') return executeCreation(game, game.phase, command, context)
    return reject(game.phase.kind === 'Input' ? 'WrongMode' : 'Busy')
  }
  if (game.phase.kind !== 'Input') return reject('Busy')
  switch (command.type) {
    case 'LeaveCamp':
      if (game.mode !== 'Camp') return reject('WrongMode')
      return accept(recordSeen({ ...game, mode: 'Exploration' }, context.tables))
    case 'Wait':
      if (game.mode !== 'Exploration') return reject('WrongMode')
      if (!hasAbleMember(game)) return reject('NoAbleMember')
      return accept(endTurn({ ...game, consecutiveRests: 0 }))
    case 'EnterDungeon':
      return game.mode === 'Town' ? enterDungeon(game, context) : reject('WrongMode')
    case 'Move':
    case 'PickUp': {
      if (game.mode !== 'Exploration') return reject('WrongMode')
      if (!hasAbleMember(game)) return reject('NoAbleMember')
      const result = executeMovement(game, command, context)
      if (result.type === 'Rejected') return result
      return accept(endTurn({ ...result.game, consecutiveRests: 0 }), result.events)
    }
    case 'StartCreation':
    case 'ChangeClass':
    case 'DeleteCharacter':
    case 'AddToParty':
    case 'RemoveFromParty':
      return game.mode === 'Town' ? executeRoster(game, command, context) : reject('WrongMode')
    case 'BuyItem':
    case 'SellItem':
    case 'UncurseItem':
    case 'GatherGold':
    case 'ShareGold':
      return game.mode === 'Town' ? executeShop(game, command, context) : reject('WrongMode')
    case 'RestAtInn':
      return game.mode === 'Town' ? executeInn(game, command, context) : reject('WrongMode')
    case 'HealAtTemple':
      return game.mode === 'Town' ? executeTemple(game, command, context) : reject('WrongMode')
    case 'EquipItem':
    case 'UnequipItem':
    case 'GiveItem':
    case 'DiscardItem':
    case 'InspectCharacter':
      if (game.mode !== 'Town' && game.mode !== 'Camp') return reject('WrongMode')
      return executeEquipment(game, command, context)
  }
}

/** ターンを使う行動の終わり（REQ-05）。毒（REQ-174）は Issue #8、効果の期限（REQ-94）は Issue #11 で足す */
function endTurn(game: Game): Game {
  return { ...game, turn: game.turn + 1, phase: { kind: 'MonsterPhase' } }
}

/** 処理の途中なら true。false なら、プレイヤーの入力か選択を待っている */
export function canAdvance({ phase }: Game): boolean {
  return phase.kind === 'MonsterPhase' || phase.kind === 'JoinPhase'
}

/** 途中の処理（MonsterTurn か JoinCombat）を1つ進める */
export function advance(game: Game, context: Context): Accepted {
  if (game.phase.kind !== 'MonsterPhase') throw new Error(`進める処理がない: ${game.phase.kind}`)
  return monsterTurn(game, context)
}

/** 眠っている味方の目覚め → モンスターの行動（REQ-172）。モンスターの分は Issue #9 で足す */
function monsterTurn(game: Game, { dice, rules, tables }: Context): Accepted {
  const probability = rules.wakePercent.individual / 100
  const woken = game.party.members.filter((id) => {
    const sleeping = game.roster.some((c) => c.id === id && c.status === 'Asleep')
    return sleeping && dice.chance({ kind: 'Wake', character: id }, probability)
  })
  const next: Game = {
    ...game,
    phase: { kind: 'Input' },
    roster: game.roster.map((c) => (woken.includes(c.id) ? { ...c, status: 'Ok' } : c)),
  }
  return accept(
    next.mode === 'Exploration' ? recordSeen(next, tables) : next,
    woken.map((character) => ({ type: 'WokeUp', character })),
  )
}
