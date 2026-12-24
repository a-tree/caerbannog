import { definitionOf, itemName } from '../domain/equipment.ts'
import type { Game } from '../domain/game.ts'
import type { Tables } from '../domain/tables.ts'
import type { GameEvent } from '../domain/turn.ts'

// ダンジョンで起きたことの知らせ。game は起きた後の状態。
// 罠、イベント、キーアイテムの名前は、T-10 と T-14 ができてから加える

export function newsOf(events: readonly GameEvent[], game: Game, tables: Tables): string[] {
  return events.flatMap((event) => textOf(event, game, tables) ?? [])
}

function textOf(event: GameEvent, game: Game, tables: Tables): string | undefined {
  const nameOf = (id: number) => game.roster.find((c) => c.id === id)?.name ?? ''
  const itemOf = (definitionId: string) => definitionOf(definitionId, tables).name
  switch (event.type) {
    case 'ItemPickedUp': {
      const count = event.quantity > 1 ? ` × ${event.quantity} ` : ''
      return `${nameOf(event.character)}は${itemOf(event.definitionId)}${count}を拾った`
    }
    case 'ItemLeft':
      return `${itemOf(event.definitionId)}がある。持ち物が一杯で拾えない`
    case 'KeyItemFound':
      return 'キーアイテムを手に入れた'
    case 'CurseDetected': {
      const owner = game.roster.find((c) => c.id === event.character)
      const entry = owner?.inventory.find(({ item }) => item.id === event.item)
      return entry && `${itemName(entry.item, tables)}は呪われている`
    }
    case 'ConditionAchieved':
      return '必要なものが揃い、通れるようになった'
    case 'TrapSprung':
      return '罠が作動した！'
    case 'OneTimeEventOccurred':
    case 'RepeatableEventOccurred':
      return '何かが起きた'
    case 'WarpRegistered':
      return `${warpName(event.warp, game)}を登録した`
    case 'WokeUp':
      return `${nameOf(event.character)}は目を覚ました`
    case 'ScenarioCompleted':
      return 'シナリオを達成した！'
    case 'AbrielUnlocked':
      return `${nameOf(event.character)}は ABRIEL を使えるようになった`
    // ダンジョンでは起きない
    case 'CursedItemEquipped':
    case 'LeveledUp':
    case 'SpellLearned':
    case 'AttributeChanged':
    case 'DiedOfOldAge':
      return undefined
  }
}

/** ワープ先の名前（T-14）ができるまでは、階で表す */
export function warpName(id: string, { dungeon }: Game): string {
  const point = dungeon?.warpPoints.find(({ warpDestinationId }) => warpDestinationId === id)
  return point ? `地下${point.position.depth}階のワープ先` : 'ワープ先'
}

/** 画面に残すメッセージの行数 */
export const LOG_LINES = 5
export const addLines = (log: readonly string[], lines: readonly string[]): readonly string[] =>
  [...log, ...lines].slice(-LOG_LINES)
