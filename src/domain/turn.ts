import type { Arrival } from './arrival.ts'
import type { Rules } from '../generated/rules.ts'
import { placeOf } from './cells.ts'
import { actMonsters } from './behavior.ts'
import {
  closeRound,
  failToFlee,
  fightRound,
  meet,
  sufferRound,
  tryFlee,
  type CombatCommand,
} from './combat.ts'
import { executeChest, type Ambush, type ChestCommand } from './chest.ts'
import { shuffle } from './dice.ts'
import { disarmTrap, type DisarmCommand } from './disarm.ts'
import { besieging, changeParties, combatOf, joinCombat, startCombat } from './engagement.ts'
import { executeEquipment, wieldWeapon, type EquipmentCommand, type WieldCommand } from './equipment.ts'
import { reorder, type FormationCommand } from './formation.ts'
import { castInField, type FieldSpellCommand } from './fieldSpells.ts'
import type { DeepReadonly, Game, Phase } from './game.ts'
import { executeGuild, type GuildCommand } from './guild.ts'
import { returnToTown } from './homecoming.ts'
import { executeInn, type InnCommand } from './inn.ts'
import { enterDungeon, executeMovement, swapWith, type MovementCommand } from './movement.ts'
import { deadMembers, hasAbleMember, isDead } from './party.ts'
import { canSee } from './pursuit.ts'
import { followThrough } from './relocation.ts'
import { isRepelled } from './repel.ts'
import { rest } from './rest.ts'
import { accept, reject, type Accepted, type Context, type GameEvent, type Rejected } from './result.ts'
import { executeCreation, executeRoster, type CreationCommand, type RosterCommand } from './roster.ts'
import { search } from './search.ts'
import { shoot, type ShootCommand } from './shooting.ts'
import { executeShop, type ShopCommand } from './shop.ts'
import { executeCampSpell, type CampSpellCommand, type Released } from './spells.ts'
import { executeTemple, type TempleCommand } from './temple.ts'
import { unlockDoor, type UnlockCommand } from './unlock.ts'
import { useInField, useItem, type FieldItemCommand, type UseItemCommand } from './itemUse.ts'
import { recordSeen, visibleMonsters } from './vision.ts'
import {
  answerWarpChoice,
  executeMarker,
  hasFreeSlot,
  registerWarp,
  type MarkerCommand,
  type WarpCommand,
} from './warp.ts'
import { sufferPoison } from './foePoison.ts'
import { changeHpOverTurn, wipeOut } from './wipe.ts'

export type { Accepted, Context, GameEvent, Reason, Rejected } from './result.ts'

/** プレイヤーの操作。Wait は、方向の入力で Enter を押して turn だけ進めること（REQ-38, 65） */
export type Command =
  | { readonly type: 'EnterCamp' }
  | { readonly type: 'LeaveCamp' }
  | { readonly type: 'Wait' }
  | { readonly type: 'Rest' }
  | { readonly type: 'EnterDungeon' }
  | { readonly type: 'Search' }
  | FriendlyCommand
  | CombatCommand
  | UnlockCommand
  | ShootCommand
  | FieldSpellCommand
  | FieldItemCommand
  | DisarmCommand
  | ChestCommand
  | MovementCommand
  | GuildCommand
  | WarpCommand
  | MarkerCommand
  | RosterCommand
  | CreationCommand
  | ShopCommand
  | EquipmentCommand
  | WieldCommand
  | FormationCommand
  | CampSpellCommand
  | UseItemCommand
  | InnCommand
  | TempleCommand

/** 友好的なモンスターパーティに出会ったときの答え（REQ-131）。LeaveFriendly は、何もせずにやめる */
export interface FriendlyCommand {
  readonly type: 'FightFriendly' | 'PassFriendly' | 'LeaveFriendly'
}

/** 操作を1つ行う。拒否なら状態も turn も変えない（REQ-06） */
export function execute(game: Game, command: Command, context: Context): Accepted | Rejected {
  if (command.type === 'CreateCharacter' || command.type === 'CancelCreation') {
    if (game.phase.kind === 'BonusAllocation') return executeCreation(game, game.phase, command, context)
    return reject(game.phase.kind === 'Input' ? 'WrongMode' : 'Busy')
  }
  if (command.type === 'RegisterWarp' || command.type === 'DeclineWarp') {
    if (game.phase.kind === 'WarpChoice') return answerWarpChoice(game, game.phase, command, context.rules)
    return reject(game.phase.kind === 'Input' ? 'WrongMode' : 'Busy')
  }
  if (
    command.type === 'FightFriendly' ||
    command.type === 'PassFriendly' ||
    command.type === 'LeaveFriendly'
  ) {
    if (game.phase.kind === 'FriendlyChoice') return answerFriendly(game, game.phase, command, context)
    return reject(game.phase.kind === 'Input' ? 'WrongMode' : 'Busy')
  }
  if (game.phase.kind !== 'Input') return reject('Busy')
  switch (command.type) {
    case 'EnterCamp':
      if (game.mode !== 'Exploration') return reject('WrongMode')
      if (!hasAbleMember(game)) return reject('NoAbleMember')
      return isWatched(game, context) ? reject('SeenByHostile') : accept({ ...game, mode: 'Camp' })
    case 'LeaveCamp':
      if (game.mode !== 'Camp') return reject('WrongMode')
      return leaveCamp(game, context)
    case 'Wait':
      if (game.mode !== 'Exploration') return reject('WrongMode')
      if (!hasAbleMember(game)) return reject('NoAbleMember')
      return settle(deadMembers(game), { ...accept(game), next: 'Stay' }, context)
    case 'Search':
    case 'Shoot':
    case 'CastInField':
    case 'UseItemInField':
    case 'WieldWeapon':
    case 'UnlockDoor': {
      if (game.mode !== 'Exploration') return reject('WrongMode')
      if (!hasAbleMember(game)) return reject('NoAbleMember')
      const result = useSkill(game, command, context)
      return result.type === 'Rejected'
        ? result
        : settle(deadMembers(game), { ...result, next: 'Stay' }, context)
    }
    // 行動可能な者がいなくてもできる（REQ-168）
    case 'Rest':
      if (game.mode !== 'Exploration') return reject('WrongMode')
      return endTurn(rest(game, context), deadMembers(game), context, { kind: 'MonsterPhase', rested: true })
    case 'EnterDungeon':
      return game.mode === 'Town' ? enterDungeon(game, context) : reject('WrongMode')
    case 'OpenGuild':
    case 'AcceptCommission':
    case 'ReportCommission':
    case 'AbandonCommission':
      return game.mode === 'Town' ? executeGuild(game, command, context) : reject('WrongMode')
    case 'Move':
    case 'PickUp':
    case 'UseStairs':
    case 'RideElevator':
    case 'DisarmTrap':
    case 'InspectChest':
    case 'OpenChest':
    case 'DisarmChest': {
      if (game.mode !== 'Exploration') return reject('WrongMode')
      if (!hasAbleMember(game)) return reject('NoAbleMember')
      const met = command.type === 'Move' ? meet(game, command, context) : undefined
      if (met) return met
      const result = act(game, command, context)
      if (result.type === 'Rejected') return result
      return result.type === 'Ambushed'
        ? sufferAmbush(result, context)
        : settle(deadMembers(game), result, context)
    }
    case 'ResolveRound': {
      if (game.mode !== 'Combat') return reject('WrongMode')
      const result = fightRound(game, command.actions, context)
      if (result.type === 'Rejected') return result
      return 'next' in result ? settle(deadMembers(game), result, context) : endRound(game, result, context)
    }
    case 'Flee': {
      if (game.mode !== 'Combat') return reject('WrongMode')
      if (!hasAbleMember(game)) return reject('NoAbleMember')
      const fled = tryFlee(game, context)
      return typeof fled === 'string'
        ? endRound(game, failToFlee(game, fled, context), context)
        : settle(deadMembers(game), fled, context)
    }
    case 'StartCreation':
    case 'ChangeClass':
    case 'DeleteCharacter':
    case 'RenameCharacter':
    case 'AddToParty':
    case 'RemoveFromParty':
      return game.mode === 'Town' ? executeRoster(game, command, context) : reject('WrongMode')
    case 'BuyItem':
    case 'SellItem':
    case 'UncurseItem':
    case 'ShareGold':
      return game.mode === 'Town' ? executeShop(game, command, context) : reject('WrongMode')
    // 分けることと違い、キャンプの「仲間を見る」でもできる（REQ-182）
    case 'GatherGold':
      if (game.mode !== 'Town' && game.mode !== 'Camp') return reject('WrongMode')
      return executeShop(game, command, context)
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
    case 'UseItem':
      if (game.mode !== 'Town' && game.mode !== 'Camp') return reject('WrongMode')
      return finish(game, useItem(game, command, game.mode, context), game.mode === 'Camp', context)
    case 'ReorderParty':
      if (game.mode !== 'Town' && game.mode !== 'Camp') return reject('WrongMode')
      return reorder(game, command)
    case 'CastInCamp':
    case 'CancelEffect': {
      if (game.mode !== 'Camp') return reject('WrongMode')
      return finish(game, executeCampSpell(game, command, context), command.type === 'CastInCamp', context)
    }
    case 'PlaceMarker':
    case 'RemoveWarp': {
      if (game.mode !== 'Camp') return reject('WrongMode')
      return finish(game, executeMarker(game, command, context), command.type === 'PlaceMarker', context)
    }
  }
}

/**
 * 呪文か品でパーティが移るなら、続けて移し、キャンプを出る。移らず、usesTurn なら、turn を進める（REQ-277）。
 * before は、操作の前の状態
 */
function finish(
  before: Game,
  released: Released | Rejected,
  usesTurn: boolean,
  context: Context,
): Accepted | Rejected {
  if (released.type === 'Rejected') return released
  const result = followThrough(released, context)
  if ('next' in result) return leaveCampBySpell(deadMembers(before), result, context)
  if (!usesTurn) return result
  const ended = endTurn(result.game, deadMembers(before), context)
  return accept(ended.game, [...result.events, ...ended.events])
}

function answerFriendly(
  game: Game,
  { monsterParty, pickUp }: Extract<Phase, { kind: 'FriendlyChoice' }>,
  { type }: FriendlyCommand,
  context: Context,
): Accepted | Rejected {
  const asked: Game = { ...game, phase: { kind: 'Input' } }
  switch (type) {
    case 'LeaveFriendly':
      return accept(asked)
    // 選んでいる間に、相手も気づいているので、奇襲にはならない
    case 'FightFriendly':
      return startCombat(asked, monsterParty, false, context)
    case 'PassFriendly': {
      const result = swapWith(asked, monsterParty, pickUp, context)
      return result.type === 'Rejected' ? result : settle(deadMembers(asked), result, context)
    }
  }
}

/** ラウンドの終わり。before は、ラウンドの初めの状態。毒と品による HP の増減を、勝敗の判定より先に行う。相打ちなら全滅になる（REQ-174） */
function endRound(before: Game, { game, events }: Accepted, context: Context): Accepted {
  const ended = endTurn(game, combatOf(game).deadAtStart, context)
  const told: GameEvent[] = [...events, { type: 'RoundEnded' }, ...ended.events]
  if (ended.game.mode !== 'Combat') return accept(ended.game, told)
  const closed = closeRound(ended.game, before, context)
  return accept(closed.game, [...told, ...closed.events])
}

/** 不意を突かれて戦闘に入り、味方の行動できないラウンドを続ける（REQ-276）。操作の turn は、このラウンドの分になる */
function sufferAmbush({ game, events, monsterParty }: Ambush, context: Context): Accepted {
  const started = startCombat(game, monsterParty, false, context)
  const suffered = sufferRound(started.game, context)
  const told: GameEvent[] = [...events, ...started.events, { type: 'Ambushed' }, ...suffered.events]
  return endRound(started.game, accept(suffered.game, told), context)
}

/** キャンプ中に、敵が隣まで来て戦闘に入った。並びが乱れ、味方の行動できないラウンドを続ける（REQ-278）。ほかの組は、その後に加わる */
function raidCamp({ game, events }: Accepted, context: Context): Accepted {
  const { members } = game.party
  const shuffled = shuffle({ kind: 'RaidedOrder' }, members, context.dice)
  const isScattered = shuffled.some((id, i) => id !== members[i])
  const raided: Game = {
    ...game,
    phase: { kind: 'Input' },
    party: { ...game.party, members: shuffled },
    combat: { ...combatOf(game), formation: members },
  }
  const suffered = sufferRound(raided, context)
  const told: GameEvent[] = [...events, { type: 'Ambushed', inCamp: { isScattered } }, ...suffered.events]
  return endRound(raided, accept(suffered.game, told), context)
}

/** その場を動かずに、ターンを使う操作 */
function useSkill(
  game: Game,
  command:
    | { readonly type: 'Search' }
    | UnlockCommand
    | ShootCommand
    | FieldSpellCommand
    | FieldItemCommand
    | WieldCommand,
  context: Context,
): Accepted | Rejected {
  switch (command.type) {
    case 'Search':
      return search(game, context)
    case 'Shoot':
      return shoot(game, command, context)
    case 'CastInField':
      return castInField(game, command, context)
    case 'UseItemInField':
      return useInField(game, command, context)
    case 'WieldWeapon':
      return wieldWeapon(game, command, context)
    case 'UnlockDoor':
      return unlockDoor(game, command, context)
  }
}

/** パーティが別のマスへ移ることのある操作 */
function act(
  game: Game,
  command: MovementCommand | DisarmCommand | ChestCommand,
  context: Context,
): Arrival | Ambush | Rejected {
  switch (command.type) {
    case 'DisarmTrap':
      return disarmTrap(game, command, context)
    case 'InspectChest':
    case 'OpenChest':
    case 'DisarmChest':
      return executeChest(game, command, context)
    case 'Move':
    case 'PickUp':
    case 'UseStairs':
    case 'RideElevator':
      return executeMovement(game, command, context)
  }
}

/** 着いた後を片付けて、turn を進める。deadBefore は、操作の前の deadMembers（REQ-110）。全滅するか街に戻るなら、ターンの終わりの処理はしない */
function settle(deadBefore: readonly number[], { game, events, next }: Arrival, context: Context): Accepted {
  const advanced = { ...game, turn: game.turn + 1 }
  const home = wipeOut(advanced, deadBefore, context)
  if (home) return accept(home.game, [...events, ...home.events])
  if (next === 'Town') {
    const returned = returnToTown(advanced, context)
    return accept(returned.game, [...events, ...returned.events])
  }
  const ended = endTurn(game, deadBefore, context)
  const told = [...events, ...ended.events]
  // 毒か品で全滅したら、もう登録する場所にいない
  if (next === 'Stay' || ended.game.mode === 'Town') return accept(ended.game, told)
  return accept({ ...ended.game, phase: { kind: 'WarpChoice', warp: next.warp, monstersNext: true } }, told)
}

/** キャンプの呪文か品で着いた後を片付ける。移る呪文と品だけは、turn が進まず、モンスターも行動しない */
function leaveCampBySpell(
  deadBefore: readonly number[],
  { game, events, next }: Arrival,
  context: Context,
): Accepted {
  const home =
    wipeOut(game, deadBefore, context) ?? (next === 'Town' ? returnToTown(game, context) : undefined)
  if (home) return accept(home.game, [...events, ...home.events])
  const seen = recordSeen(game, context.tables)
  if (typeof next === 'string') return accept(seen, events)
  return accept({ ...seen, phase: { kind: 'WarpChoice', warp: next.warp, monstersNext: false } }, events)
}

/** Hostile のモンスターパーティに見られているか（REQ-126）。退魔で近づけない組は、襲ってこないので数えない */
function isWatched(game: Game, { rules, tables }: Context): boolean {
  const { position, floor } = placeOf(game)
  return floor.monsters.some(
    (party) =>
      party.mode === 'Hostile' && canSee(floor, party, position, rules) && !isRepelled(game, party, tables),
  )
}

/** ターンを使う行動の終わり（REQ-05, 174, 200, 272）。毒か、持っている品で全滅したら街に戻る。敵の毒は、その後に減らす */
function endTurn(
  game: Game,
  deadBefore: readonly number[],
  context: Context,
  phase: Phase = { kind: 'MonsterPhase' },
): Accepted {
  const { game: worn, events: ended } = wearEffects({ ...game, turn: game.turn + 1 })
  const { game: hurt, events: changed } = changeHpOverTurn(worn, context)
  const events = [...ended, ...changed]
  const home = wipeOut(hurt, deadBefore, context)
  if (home) return accept(home.game, [...events, ...home.events])
  const { game: rotted, events: fallen } = sufferPoison(hurt, context)
  return accept({ ...rotted, phase }, [...events, ...fallen])
}

/** 続いている効果を1ターン分だけ短くし、期限が来たものを消す（REQ-94）。唱えたターンも数える */
function wearEffects(game: Game): Accepted {
  const worn = game.party.activeEffects.map((effect) =>
    effect.remainingTurns === null ? effect : { ...effect, remainingTurns: effect.remainingTurns - 1 },
  )
  const activeEffects = worn.filter(({ remainingTurns }) => remainingTurns !== 0)
  return accept(
    { ...game, party: { ...game.party, activeEffects } },
    worn
      .filter(({ remainingTurns }) => remainingTurns === 0)
      .map(({ spell }) => ({ type: 'EffectEnded', spell })),
  )
}

/** 処理の途中なら true。false なら、プレイヤーの入力か選択を待っている */
export function canAdvance(game: Game, rules: DeepReadonly<Rules>): boolean {
  const { kind } = game.phase
  // ワープ先は、枠に空きがあれば選ばせずに登録する（REQ-139, 161）
  return (
    kind === 'MonsterPhase' || kind === 'JoinPhase' || (kind === 'WarpChoice' && hasFreeSlot(game, rules))
  )
}

/** 途中の処理（ワープ先の登録、MonsterTurn、JoinCombat のどれか）を1つ進める */
export function advance(game: Game, context: Context): Accepted {
  if (game.phase.kind === 'WarpChoice' && hasFreeSlot(game, context.rules)) {
    return registerWarp(game, game.phase)
  }
  if (game.phase.kind === 'JoinPhase') return joinCombat(game, context)
  if (game.phase.kind !== 'MonsterPhase') throw new Error(`進める処理がない: ${game.phase.kind}`)
  return monsterTurn(game, game.phase.rested === true, context)
}

/** 眠っている味方の目覚めと、沈黙の回復 → モンスターの行動（REQ-172, 207） */
function monsterTurn(game: Game, rested: boolean, context: Context): Accepted {
  const { dice, rules, tables } = context
  const probability = rules.wakePercent.individual / 100
  const woken = game.party.members.filter((id) => {
    const sleeping = game.roster.some((c) => c.id === id && c.status === 'Asleep')
    return sleeping && dice.chance({ kind: 'Wake', character: id }, probability)
  })
  // 戦闘が続いていれば、ラウンドの終わりに判定してある
  const voiced = game.party.members.filter((id) => {
    const isSilenced =
      game.mode !== 'Combat' && game.roster.some((c) => c.id === id && c.silenced && !isDead(c))
    return isSilenced && dice.chance({ kind: 'VoiceReturns', character: id }, rules.wakePercent.voice / 100)
  })
  const roster = game.roster.map((c) => ({
    ...c,
    status: woken.includes(c.id) ? ('Ok' as const) : c.status,
    silenced: c.silenced && !voiced.includes(c.id),
  }))
  const moved = actMonsters({ ...game, phase: { kind: 'Input' }, roster }, rested, context)
  const acted = accept(keepRevealed(game, moved.game), moved.events)
  // 戦闘に入っても、入力を待つ状態になったので、見えている所を記録する。キャンプのままなら、出るときに記録する
  const isWatching = game.mode !== 'Combat' && acted.game.mode !== 'Camp'
  const seen = isWatching ? recordSeen(acted.game, tables) : acted.game
  const next: Game =
    seen.mode === 'Combat' && besieging(seen, tables).length > 0
      ? { ...seen, phase: { kind: 'JoinPhase' } }
      : seen
  const isCamping = game.mode === 'Camp'
  const turned = accept(next, [
    ...woken.map((character) => ({ type: 'WokeUp' as const, character })),
    ...voiced.map((character) => ({ type: 'VoiceReturned' as const, character })),
    ...acted.events,
    // キャンプ中は、気づかれたことを知らせない（REQ-278）
    ...(!isCamping && isNoticed(game, next, tables) ? [{ type: 'Noticed' as const }] : []),
  ])
  return isCamping && next.mode === 'Combat' ? raidCamp(turned, context) : turned
}

/** 見破られた turn に、ほかの組との戦闘が始まっても、正体を現した組は、その turn には加わらない（REQ-275）。次の MonsterTurn で動けるようになる */
function keepRevealed(before: Game, after: Game): Game {
  if (before.mode !== 'Exploration' || after.mode !== 'Combat') return after
  const revealed = placeOf(before).floor.monsters.filter(({ mimic, dazed }) => mimic && dazed)
  return changeParties(after, (party) =>
    revealed.some(({ id }) => id === party.id) ? { ...party, dazed: true } : party,
  )
}

/** キャンプを出る。キャンプ中に気づかれていて、その組が見えていれば、ここで知らせる（REQ-278） */
function leaveCamp(game: Game, context: Context): Accepted {
  const left = recordSeen({ ...game, mode: 'Exploration' }, context.tables)
  const visible = visibleMonsters(left, context.tables)
  const isHunted = isWatched(left, context) && huntersIn(left).some((id) => visible.includes(id))
  return accept(left, isHunted ? [{ type: 'Noticed' }] : [])
}

/** 見えているモンスターパーティが、新しくパーティに気づいたか。見えない相手のことは、教えない */
function isNoticed(before: Game, after: Game, tables: Context['tables']): boolean {
  const hunting = new Set(huntersIn(before))
  const started = huntersIn(after).filter((id) => !hunting.has(id))
  if (started.length === 0) return false
  const visible = visibleMonsters(after, tables)
  return started.some((id) => visible.includes(id))
}
const huntersIn = (game: Game): number[] =>
  placeOf(game)
    .floor.monsters.filter(({ mode }) => mode === 'Hostile')
    .map(({ id }) => id)
