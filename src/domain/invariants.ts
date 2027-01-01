import type { Commission, Item, Position, Scenario } from '../generated/save-data.ts'
import { mapAreas } from './areas.ts'
import type { Cell, DungeonView, FloorView } from './cells.ts'
import { engaged } from './engagement.ts'
import { fitsClass, isCursedFor } from './equipment.ts'
import type { DeepReadonly, Game } from './game.ts'
import { findUnsolvable, graphOf, isSafeNode } from './judgement.ts'
import { isValidName, normalizeName } from './name.ts'
import { isDead, isDown, isWiped, membersOf } from './party.ts'
import type { Context } from './result.ts'
import { defiesPoison } from './poison.ts'
import { BOARD_RANKS, BOARD_SIZE, isOngoing, LEGACY_BOARD_RANKS, STAGES } from './guild.ts'
import { missingForGoal } from './scenario.ts'
import { usedSlots } from './warp.ts'
import { beastTierIds, hasTarget } from './tables.ts'

export interface Violation {
  /**
   * INV か REQ の ID。どちらにもないものは次の名前にする
   * - ID: 番号の重複。REF: 参照先がない。SHAPE: 地図や範囲の形がおかしい。LIMIT: 数が上限を超える
   */
  readonly rule: string
  readonly detail: string
}

type Data = Pick<Context, 'rules' | 'tables'>

type Report = (rule: string, detail: string) => void
type ScenarioView = DeepReadonly<Scenario>

/**
 * スキーマで表せない規則を調べ、破られているものを全て返す。
 * 読み込んだデータと、テストでの全ての操作の後の状態に使う（docs/design/architecture.md）。
 */
export function findViolations(game: Game, { rules, tables }: Data): Violation[] {
  const found: Violation[] = []
  const report: Report = (rule, detail) => found.push({ rule, detail })
  const { scenario, dungeon } = game

  checkNumbers(game, report)
  checkCharacters(game, report)
  checkItems(game, { rules, tables }, report)
  checkMode(game, report)
  if (scenario) {
    checkScenario(scenario, rules, report)
    checkParts(scenario, dungeon, tables, report)
    checkMonsterIds(scenario, dungeon, tables, report)
  }
  checkGuild(game, { rules, tables }, report)
  if (dungeon && !scenario) report('REF', 'シナリオがないのに形状がある')
  if (dungeon && scenario) {
    checkFloors(dungeon, scenario, report)
    checkCharmed(game, dungeon, report)
    checkStunned(dungeon, report)
    checkPoisoned(dungeon, { rules, tables }, report)
    checkTraps(dungeon, tables, report)
    checkPlacement(dungeon, scenario, report)
    checkMonsters(game, dungeon, scenario, report)
    checkCombat(game, rules, report)
    if (usedSlots(dungeon, scenario) > rules.limits.warpSlots) {
      report('INV-27', '目印と登録済みのワープ先が多すぎる')
    }
    // 参照先や要素の数が正しくないと計算できないので、ほかに違反がないときだけ調べる
    if (found.length === 0) checkAreas(game, dungeon, scenario, report)
  }
  return found
}

/** 2回以上出てくる値 */
function duplicates<T>(values: readonly T[]): T[] {
  const seen = new Set<T>()
  return values.filter((value) => seen.size === seen.add(value).size)
}

/** 商店の在庫を除く、全てのアイテム */
function itemsOf({ roster, dungeon }: Game): DeepReadonly<Item>[] {
  const floors = dungeon?.floors ?? []
  return [
    ...roster.flatMap((c) => c.inventory.map((entry) => entry.item)),
    ...floors.flatMap((floor) => floor.items.map((placed) => placed.item)),
    ...floors.flatMap((floor) => floor.chests.flatMap((chest) => chest.items)),
  ]
}

/** キャラクター、アイテム、モンスターパーティは、nextId から採った1続きの番号を使う */
function checkNumbers(game: Game, report: Report): void {
  const floors = game.dungeon?.floors ?? []
  const itemIds = itemsOf(game).map((item) => item.id)
  const others = [
    ...game.roster.map((c) => c.id),
    ...floors.flatMap((floor) => floor.monsters.map((m) => m.id)),
  ]
  for (const id of duplicates(itemIds)) report('INV-04', `アイテム ${id} が2か所にある`)
  for (const id of duplicates([...new Set(itemIds), ...others])) report('ID', `番号 ${id} が重複している`)
  for (const id of [...itemIds, ...others]) {
    if (id >= game.nextId) report('ID', `番号 ${id} が、次に使う番号 ${game.nextId} 以上`)
  }
}

function checkCharacters({ roster, party }: Game, report: Report): void {
  for (const name of duplicates(roster.map((c) => c.name))) report('REQ-21', `名前「${name}」が重複している`)
  for (const c of roster) {
    if (!isValidName(c.name) || normalizeName(c.name) !== c.name) {
      report('REQ-21', `${c.id} の名前が、登録できる形でない`)
    }
    if (c.hp > c.maxHp) report('INV-03', `${c.id} の hp が上限を超えている`)
    if ((c.hp === 0) !== isDead(c)) report('INV-03', `${c.id} の hp ${c.hp} と ${c.status} が合わない`)
    for (const school of ['Mage', 'Priest'] as const) {
      if (c.mp[school].some((points, level) => points > (c.maxMp[school][level] ?? 0))) {
        report('INV-06', `${c.id} の MP が上限を超えている`)
      }
    }
  }
  const alignments = new Set(roster.filter((c) => party.members.includes(c.id)).map((c) => c.alignment))
  if (alignments.has('Good') && alignments.has('Evil')) report('INV-02', 'Good と Evil が混在している')
  const ids = new Set(roster.map((c) => c.id))
  for (const id of party.members) if (!ids.has(id)) report('INV-02', `パーティの ${id} が名簿にいない`)
  for (const { spell, duration, remainingTurns } of party.activeEffects) {
    if ((remainingTurns === null) !== (duration === 'WholeExpedition')) {
      report('REQ-94', `${spell} の残りターンが、効果の長さと合わない`)
    }
  }
}

function checkItems(game: Game, { rules, tables }: Data, report: Report): void {
  const definitions = new Map(tables.items.items.map((row) => [row.id, row]))
  for (const { id, definitionId, quantity, coated } of itemsOf(game)) {
    const definition = definitions.get(definitionId)
    if (!definition) report('REF', `アイテム ${id} の ${definitionId} が表にない`)
    else if (quantity > definition.maxStack) report('LIMIT', `アイテム ${id} の数が、束の上限を超えている`)
    if (coated && definition && definition.slot !== 'Weapon')
      report('SHAPE', `武器でないアイテム ${id} に、毒が塗ってある`)
  }
  const stocked = game.shopStock.map((row) => row.definitionId)
  for (const id of stocked) if (!definitions.has(id)) report('REF', `在庫の ${id} が表にない`)
  for (const id of duplicates(stocked)) report('ID', `在庫の ${id} が重複している`)

  for (const c of game.roster) {
    if (c.inventory.length > rules.limits.inventory) report('LIMIT', `${c.id} の持ち物が多すぎる`)
    const worn = c.inventory.flatMap(({ equipped, item }) => {
      const definition = definitions.get(item.definitionId)
      return equipped && definition ? [{ item, definition }] : []
    })
    const slots = worn.map(({ definition }) => definition.slot)
    if (slots.includes(null)) report('INV-05', `${c.id} が、装備できない品を装備している`)
    if (duplicates(slots.filter((slot) => slot !== null)).length > 0) {
      report('INV-05', `${c.id} が、同じ部位に2つ以上装備している`)
    }
    for (const { item, definition } of worn) {
      // 呪いで外せない品だけは、転職の後にクラスが合わなくなっても残る
      if (item.curseKnown || definition.slot === null) continue
      if (isCursedFor(definition, c)) report('REQ-119', `装備中の ${item.id} の呪いが判明していない`)
      if (!fitsClass(definition, c)) {
        report('REQ-49', `${c.id} が、クラスの合わない ${item.id} を装備している`)
      }
    }
  }
}

function checkMode(game: Game, report: Report): void {
  const { mode, party, scenario, dungeon, roster } = game
  if ((game.combat !== null) !== (mode === 'Combat')) report('INV-14', '戦闘の状態が Combat と合わない')
  // 街に戻ると治り、パーティから外せるのは街だけなので、ダンジョンにいるパーティのほかには残らない
  const inDungeon = new Set(mode === 'Town' ? [] : party.members)
  for (const c of roster) {
    if (!inDungeon.has(c.id) && (c.status === 'Asleep' || c.poisoned || c.silenced)) {
      report('REQ-96', `街にいる ${c.id} に、眠り・毒・沈黙が残っている`)
    }
  }
  if (mode === 'Town') {
    if (party.position) report('INV-14', '街にいるのに、ダンジョン内の位置がある')
    if (party.heldTurns !== undefined) report('REQ-191', '街にいるのに、トラバサミで動けない')
    if (party.activeEffects.length > 0) report('INV-22', '街で効果が残っている')
    if (dungeon && dungeon.markers.length > 0) report('INV-27', '街で目印が残っている')
    if (scenario?.status === 'GoalMet') report('REQ-143', '街に戻ったのに、シナリオが達成になっていない')
    if (scenario?.status === 'Active' && !dungeon) report('REF', '進行中のシナリオの形状がない')
    if (dungeon?.floors.some(({ monsters }) => monsters.some((m) => m.mode === 'Hostile'))) {
      report('REQ-121', '街にいるのに、Hostile のモンスターがいる')
    }
    return
  }
  if (!party.position) report('INV-14', 'ダンジョンにいるのに、位置がない')
  if (!scenario) report('INV-14', 'ダンジョンにいるのに、シナリオがない')
  else if (!dungeon) report('REF', 'ダンジョンにいるのに、形状がない')
  if (scenario && scenario.status !== 'Active' && scenario.status !== 'GoalMet') {
    report('INV-14', `ダンジョンにいるのに、シナリオが ${scenario.status}`)
  }
  if (party.members.length === 0) report('INV-14', 'ダンジョンに誰もいない')
  if (isWiped(game)) report('REQ-108', '全滅しているのに、街に戻っていない')
}

function checkScenario(scenario: ScenarioView, rules: Data['rules'], report: Report): void {
  const { goal, keyItems, collectionItems, events, conditions, warpDestinations, letterMap } = scenario
  const parts = [...keyItems, ...collectionItems, ...events, ...conditions, ...warpDestinations].map(
    (part) => part.id,
  )
  for (const id of duplicates(parts)) report('ID', `シナリオ内の ID ${id} が重複している`)

  const keyItemIds = new Set(keyItems.map((item) => item.id))
  const obtainable = new Set([...keyItemIds, ...events.map((event) => event.id)])
  const requires = [...goal.requires, ...conditions.flatMap((condition) => condition.requires)]
  for (const id of requires) if (!obtainable.has(id)) report('REF', `必要なもの ${id} がない`)
  const collected = new Set(collectionItems.map(({ id }) => id))
  if (requires.some((id) => collected.has(id))) report('INV-39', '収集品が、条件か目的に必要になっている')
  for (const id of events.flatMap((event) => event.grants)) {
    if (!keyItemIds.has(id)) report('REF', `イベントが与える ${id} がない`)
  }
  for (const id of duplicates(events.flatMap((event) => event.grants))) {
    report('REQ-155', `${id} を得る場所が2か所以上ある`)
  }

  // 見逃すと、下の要素の数が少なく数えられ、判定の計算が終わらなくなる
  const granted = new Set(events.filter((event) => event.occurred).flatMap((event) => event.grants))
  for (const { id, state } of keyItems) {
    if (state === 'NotFound' && granted.has(id))
      report('INV-26', `起きたイベントが与えた ${id} を持っていない`)
  }

  // 同時に手に入るイベントと品は1つに数える（docs/design/dungeon-generation.md の「要素」）
  const grantedBy = new Map(events.flatMap((event) => event.grants.map((id) => [id, event.id] as const)))
  const elements = new Set(requires.map((id) => grantedBy.get(id) ?? id))
  if (elements.size > rules.generation.maxElements) report('LIMIT', '必要な品とイベントが多すぎる')
  if (conditions.length > rules.generation.maxConditions) report('LIMIT', '通行条件が多すぎる')
  if (conditions.length > scenario.floorCount - 1) report('INV-37', '通行条件が、階の間の数より多い')
  if (scenario.commission?.capsStrength && warpDestinations.length > 0)
    report('INV-38', '小さな依頼に、ワープ先がある')

  const obtained = new Set([
    ...keyItems.filter((item) => item.state === 'Used').map((item) => item.id),
    ...events.filter((event) => event.occurred).map((event) => event.id),
  ])
  for (const condition of conditions) {
    if (condition.achieved && condition.requires.some((id) => obtainable.has(id) && !obtained.has(id))) {
      report('REQ-167', `条件 ${condition.id} が、揃わないまま達成されている`)
    }
  }

  if (scenario.status === 'GoalMet' || scenario.status === 'Completed' || scenario.status === 'Reported') {
    const { boss, target, treasure } = goal
    const met =
      (!boss || boss.defeated) &&
      (!target || target.defeated) &&
      (!treasure || treasure.taken) &&
      collectionItems.every(({ taken }) => taken)
    if (!met || missingForGoal(scenario).some((id) => obtainable.has(id))) {
      report('REQ-143', '目的を果たしていないのに、果たしたことになっている')
    }
  }

  if (
    scenario.status === 'Active' &&
    collectionItems.length > 0 &&
    collectionItems.every(({ taken }) => taken)
  )
    report('REQ-291', '収集品が揃ったのに、果たしたことになっていない')

  for (const key of duplicates(letterMap.map(({ depth, letter }) => letterKey(depth, letter)))) {
    report('INV-13', `文字 ${key} に2つの編成がある`)
  }
  for (const { depth, letter, formation } of letterMap) {
    if (formation.some(({ min, max }) => min > max)) {
      report('SHAPE', `文字 ${letterKey(depth, letter)} の編成の数の範囲がおかしい`)
    }
  }
}

/** 依頼の一覧と、受けた依頼 */
function checkGuild(game: Game, { rules, tables }: Data, report: Report): void {
  const { commissionBoard, scenario } = game
  const accepted = scenario?.commission ?? null
  if (commissionBoard.length !== 0 && commissionBoard.length !== BOARD_SIZE) {
    report('INV-35', `依頼の一覧が ${commissionBoard.length} 件ある`)
  }
  for (const id of duplicates(commissionBoard.map(({ goalId }) => goalId))) {
    report('REQ-306', `目的 ${id} の依頼が、一覧に2件以上ある`)
  }
  if (
    scenario &&
    accepted &&
    (accepted.goalId !== scenario.goal.definitionId || accepted.floorCount !== scenario.floorCount)
  ) {
    report('INV-36', '受けた依頼の目的か階数が、中身と違う')
  }
  if (scenario && accepted && !matchesQuarry(accepted, scenario))
    report('INV-36', '受けた依頼の収集品か標的が、中身と違う')
  if (scenario && isOngoing(scenario) && commissionBoard.length > 0) {
    const listed = commissionBoard.find(({ goalId }) => goalId === accepted?.goalId)
    if (!listed) report('INV-35', '受けている依頼が、一覧にない')
    else if (accepted && !sameCommission(listed, accepted)) {
      report('INV-36', '受けている依頼が、一覧で示した内容と違う')
    }
  }
  for (const commission of [...commissionBoard, ...(accepted ? [accepted] : [])]) {
    checkCommission(commission, { rules, tables }, report)
  }
  checkTrust(game, tables, report)
  if (scenario) checkExclusive(game, scenario, tables, report)
}

/** 出たら、いつも1件ずつ載せる討伐と、載り始める段階（INV-43） */
const LASTING = [
  ['EvilWizard', 'WizardHunt'],
  ['RabbitSlaying', 'RabbitHunt'],
  ['BeastSlaying', 'BeastHunt'],
] as const

/** 一覧が信頼の段階に合うか（REQ-295、INV-41, 43）と、解決した予兆（REQ-297） */
function checkTrust(
  { commissionBoard, guildTrust, scenario }: Game,
  { scenarioParts }: Data['tables'],
  report: Report,
): void {
  const { stage, solvedOmens } = guildTrust
  if (commissionBoard.length === BOARD_SIZE) {
    const listed = commissionBoard.map(({ rank }) => rank)
    const count = (ranks: readonly unknown[], rank: unknown) => ranks.filter((other) => other === rank).length
    const reached = (from: Game['guildTrust']['stage']) => STAGES.indexOf(stage) >= STAGES.indexOf(from)
    // 格を持たない依頼があるのは、古いセーブデータから続けている間だけ。段階はまだ進んでいない
    const isLegacy = listed.includes(null)
    const expected = isLegacy ? LEGACY_BOARD_RANKS : BOARD_RANKS[stage]
    if (
      (isLegacy && stage !== 'Newcomer') ||
      [...listed, ...expected].some((rank) => count(listed, rank) !== count(expected, rank))
    )
      report('REQ-295', `一覧が、信頼の段階 ${stage} の表に合わない`)
    const [next] = BOARD_RANKS[stage]
    if (
      !(scenario && isOngoing(scenario)) &&
      reached('Trusted') &&
      !reached('Legend') &&
      count(listed, next) !== 1
    )
      report('INV-41', '次の段階へ進む依頼が、一覧にちょうど1件ない')
    if (!reached('BeastHunt') && !listed.includes('Minor')) report('INV-43', '小さな依頼が、一覧にない')
    for (const [rank, from] of LASTING)
      if (count(listed, rank) !== (reached(from) ? 1 : 0))
        report('INV-43', `段階 ${stage} の一覧に、${rank} が ${count(listed, rank)} 件ある`)
  }
  for (const id of duplicates(solvedOmens)) report('REQ-297', `予兆 ${id} を、2回以上解決している`)
  for (const id of solvedOmens)
    if (!scenarioParts.goals.some((goal) => goal.id === id)) report('REF', `解決した予兆 ${id} が表にない`)
  for (const { goalId } of commissionBoard)
    if (solvedOmens.includes(goalId)) report('REQ-297', `解決した予兆 ${goalId} が、一覧にある`)
}

/** 1つの依頼にだけ現れるモンスターが、ほかの依頼にいないか（INV-42）。格を持たない古い依頼では調べない */
function checkExclusive(
  { dungeon }: Game,
  { commission, goal, letterMap }: ScenarioView,
  tables: Data['tables'],
  report: Report,
): void {
  const rank = commission?.rank
  if (!rank) return
  const owners = new Map<string, string>([
    ...tables.scenarioParts.goals.flatMap(({ rank: owner, boss }) =>
      boss && (owner === 'EvilWizard' || owner === 'RabbitSlaying' || owner === 'BeastSlaying')
        ? [[boss.monster, owner] as const]
        : [],
    ),
    ...beastTierIds(tables).map((id) => [id, 'BeastSlaying'] as const),
  ])
  for (const id of monsterIdsIn({ goal, letterMap }, dungeon)) {
    const owner = owners.get(id)
    if (owner !== undefined && owner !== rank) report('INV-42', `${id} が、${owner} でない依頼にいる`)
  }
}

type CommissionView = DeepReadonly<Commission>

/** 集める品と倒す相手が、依頼で示したとおりか */
function matchesQuarry({ collection, target }: CommissionView, { goal, collectionItems }: ScenarioView) {
  return (
    collectionItems.length === (collection?.count ?? 0) &&
    collectionItems.every(({ definitionId }) => definitionId === collection?.definitionId) &&
    goal.target?.monsterId === target?.formation[0]?.monsterId
  )
}

type Same<T> = { readonly [K in keyof T]: (a: T[K], b: T[K]) => boolean }
const same = <T>(a: T, b: T): boolean => a === b
/** 項目を増やしたら、ここに足さないと型エラーになる */
const SAME: Same<CommissionView> = {
  goalId: same,
  rank: same,
  clientId: same,
  backgroundId: same,
  floorCount: same,
  strengthRange: (a, b) => a.shallowest === b.shallowest && a.deepest === b.deepest,
  recommendedLevel: same,
  capsStrength: same,
  collection: (a, b) => a?.definitionId === b?.definitionId && a?.count === b?.count,
  target: (a, b) =>
    a?.isLarge === b?.isLarge &&
    a?.formation.length === b?.formation.length &&
    (a?.formation ?? []).every(({ monsterId, min, max }, i) => {
      const other = b?.formation[i]
      return monsterId === other?.monsterId && min === other.min && max === other.max
    }),
  reward: (a, b) =>
    a.gold === b.gold && a.items.length === b.items.length && a.items.every((id, i) => id === b.items[i]),
}
const sameCommission = (a: CommissionView, b: CommissionView): boolean => {
  const isSame = (key: keyof CommissionView) =>
    (SAME[key] as (x: unknown, y: unknown) => boolean)(a[key], b[key])
  return (Object.keys(SAME) as (keyof CommissionView)[]).every(isSame)
}

function checkCommission(
  { goalId, rank, clientId, backgroundId, strengthRange, reward, collection, target }: CommissionView,
  { rules, tables }: Data,
  report: Report,
): void {
  const { goals, clients, collectionItems } = tables.scenarioParts
  const goal = goals.find(({ id }) => id === goalId)
  if (!goal) report('REF', `依頼の目的 ${goalId} が表にない`)
  else if (!goal.backgrounds.some(({ id }) => id === backgroundId)) {
    report('REF', `依頼の背景 ${backgroundId} が表にない`)
  }
  if (goal && rank !== null && rank !== goal.rank) report('INV-36', '依頼の格が、目的と合わない')
  if (goal && (collection !== null) !== (goal.collects !== null))
    report('INV-36', '集める品の有無が、目的と合わない')
  if (goal && (target !== null) !== hasTarget(goal)) report('INV-36', '標的の有無が、目的と合わない')
  if (collection && !collectionItems.some(({ id }) => id === collection.definitionId))
    report('REF', `収集品 ${collection.definitionId} が表にない`)
  for (const { monsterId, min, max } of target?.formation ?? []) {
    if (!tables.monsters.monsters.some(({ id }) => id === monsterId))
      report('REF', `標的の組の ${monsterId} が表にない`)
    if (min > max) report('SHAPE', '標的の編成の数の範囲がおかしい')
  }
  if (!clients.some(({ id }) => id === clientId)) report('REF', `依頼者 ${clientId} が表にない`)
  if (strengthRange.shallowest > strengthRange.deepest) report('SHAPE', '依頼の強さの範囲が逆さ')
  if (reward.items.length > rules.limits.inventory) report('LIMIT', '報酬の品が、1人で持てる数より多い')
  for (const id of reward.items) {
    const definition = tables.items.items.find((row) => row.id === id)
    if (!definition) report('REF', `報酬の品 ${id} が表にない`)
    else if (definition.cursed) report('REQ-307', `報酬の品 ${id} が呪われている`)
  }
}

/** 部品の ID が T-14 にあるか */
function checkParts(
  { goal, keyItems, collectionItems, events, warpDestinations }: ScenarioView,
  dungeon: Game['dungeon'],
  { scenarioParts }: Data['tables'],
  report: Report,
): void {
  type Row = { readonly id: string }
  const check = (name: string, rows: readonly Row[], used: readonly { readonly definitionId: string }[]) => {
    const known = new Set(rows.map(({ id }) => id))
    for (const { definitionId } of used) {
      if (!known.has(definitionId)) report('REF', `${name}の部品 ${definitionId} が表にない`)
    }
  }
  check('目的', scenarioParts.goals, [goal])
  check('宝', scenarioParts.treasures, goal.treasure ? [goal.treasure] : [])
  check('キーアイテム', scenarioParts.keyItems, keyItems)
  check('収集品', scenarioParts.collectionItems, collectionItems)
  check('イベントA', scenarioParts.events, events)
  check('ワープ先', scenarioParts.warpDestinations, warpDestinations)
  const repeatable = dungeon?.floors.flatMap((floor) => floor.repeatableEvents) ?? []
  check('イベントB', scenarioParts.repeatableEvents, repeatable)
}

/** モンスターの ID が T-09 にあるか */
function checkMonsterIds(
  { goal, letterMap }: ScenarioView,
  dungeon: Game['dungeon'],
  { monsters }: Data['tables'],
  report: Report,
): void {
  const known = new Set(monsters.monsters.map(({ id }) => id))
  for (const id of monsterIdsIn({ goal, letterMap }, dungeon))
    if (!known.has(id)) report('REF', `モンスター ${id} が表にない`)
}

/** 依頼の中身と形状に現れる、全てのモンスターの ID */
const monsterIdsIn = (
  { goal, letterMap }: Pick<ScenarioView, 'goal' | 'letterMap'>,
  dungeon: Game['dungeon'],
): ReadonlySet<string> =>
  new Set([
    ...(goal.boss ? [goal.boss.monsterId] : []),
    ...(goal.target ? [goal.target.monsterId] : []),
    ...letterMap.flatMap(({ formation }) => formation.map(({ monsterId }) => monsterId)),
    ...(dungeon?.floors ?? []).flatMap((floor) =>
      floor.monsters.flatMap(({ groups }) => groups.map(({ monsterId }) => monsterId)),
    ),
    ...(dungeon?.floors ?? []).flatMap(({ chests }) => chests.flatMap(({ mimic }) => mimic ?? [])),
  ])

const letterKey = (depth: number, letter: string) => `${depth}:${letter}`

/** 通行できる地形か。区画と扉の状態は見ない */
function isPassable(floor: FloorView | undefined, { x, y }: Cell): boolean {
  const terrain = floor?.terrain[y]?.[x]
  return terrain === '.' || terrain === '#' || terrain === '+'
}

function checkFloors(dungeon: DungeonView, scenario: ScenarioView, report: Report): void {
  const { floors } = dungeon
  if (floors.length !== scenario.floorCount) report('INV-07', '階数がシナリオと違う')
  if (floors.some((floor, i) => floor.depth !== i + 1)) report('INV-07', '階が順番に並んでいない')

  const conditions = new Set(scenario.conditions.map((condition) => condition.id))
  const checkCondition = (id: string | null, name: string) => {
    if (id !== null && !conditions.has(id)) report('REF', `${name}の条件 ${id} がない`)
  }
  const checkCell = (position: DeepReadonly<Position>, name: string) => {
    if (!isPassable(floors[position.depth - 1], position)) report('SHAPE', `${name}が、通れるマスにない`)
  }

  for (const floor of floors) {
    const { depth, width, height } = floor
    for (const rows of [floor.terrain, floor.lighting, floor.explored]) {
      if (rows.length !== height || rows.some((row) => row.length !== width)) {
        report('SHAPE', `${depth} 階の地図の大きさが違う`)
      }
    }
    const contents = { 罠: floor.traps, 宝箱: floor.chests, 階段: floor.stairs, 床のアイテム: floor.items }
    const events = {
      キーアイテム: floor.keyItems,
      収集品: floor.collectionItems,
      イベントA: floor.oneTimeEvents,
      イベントB: floor.repeatableEvents,
    }
    for (const [name, cells] of Object.entries<readonly Cell[]>({ ...contents, ...events })) {
      for (const cell of cells) checkCell({ depth, x: cell.x, y: cell.y }, `${depth} 階の${name}`)
    }
    const doorCells = floor.terrain.flatMap((row, y) =>
      Array.from(row).flatMap((cell, x) => (cell === '+' ? [`${x},${y}`] : [])),
    )
    const doors = floor.doors.map(({ x, y }) => `${x},${y}`)
    if (new Set(doors).size !== doors.length || doorCells.some((cell) => !doors.includes(cell))) {
      report('SHAPE', `${depth} 階のドアのマスと、ドアの情報が1対1でない`)
    }
    for (const door of floor.doors) {
      if (floor.terrain[door.y]?.[door.x] !== '+') report('SHAPE', `${depth} 階のドアが、ドアのマスにない`)
      checkCondition(door.conditionId, 'ドア')
    }
    const warps = floor.repeatableEvents
      .filter(({ effect }) => effect === 'TownWarp')
      .map(({ x, y }) => `${x},${y}`)
    if (duplicates(warps).length > 0 || warps.some((cell) => doorCells.includes(cell))) {
      report('SHAPE', `${depth} 階の街へのワープ地点が、ドアかほかのワープ地点と重なっている`)
    }
    for (const { dropsTo } of floor.traps) {
      if (!dropsTo) continue
      checkCell(dropsTo, '落とし穴の着く先')
      if (dropsTo.depth <= depth) report('SHAPE', '落とし穴の着く先が下の階でない')
    }
    for (const stairs of floor.stairs) {
      checkCondition(stairs.conditionId, '階段')
      if (!stairsLeadToStairs(floors, depth, stairs)) report('SHAPE', `${depth} 階の階段の着く先がおかしい`)
    }
  }
  for (const { stops } of dungeon.elevators) {
    for (const { position, conditionId } of stops) {
      checkCell(position, 'エレベーター')
      checkCondition(conditionId, 'エレベーター')
    }
  }
  if (dungeon.entrance.depth !== 1) report('REQ-16', '入口が地下1階にない')
  checkCell(dungeon.entrance, '入口')
  checkCell(dungeon.goalAt, '目的の場所')
  for (const marker of dungeon.markers) {
    checkCell(marker, '目印')
    if (floors[marker.depth - 1]?.terrain[marker.y]?.[marker.x] === '+')
      report('REQ-239', '目印が、ドアのマスにある')
  }
  if (duplicates(dungeon.markers.map(({ depth, x, y }) => `${depth},${x},${y}`)).length > 0)
    report('SHAPE', '目印が、同じマスに重なっている')
  for (const { position } of dungeon.warpPoints) checkCell(position, 'ワープ先')
}

/** 下りは1つ下の上り階段へ、上りは1つ上の下り階段へ着く。地下1階の上りだけは街へ出る */
function stairsLeadToStairs(
  floors: readonly FloorView[],
  depth: number,
  { direction, to }: FloorView['stairs'][number],
): boolean {
  if (direction === 'Up' && depth === 1) return to === null
  if (to?.depth !== depth + (direction === 'Up' ? -1 : 1)) return false
  const landing = floors[to.depth - 1]?.stairs ?? []
  return landing.some((stairs) => stairs.x === to.x && stairs.y === to.y && stairs.direction !== direction)
}

function checkStunned({ floors }: DungeonView, report: Report): void {
  const foes = floors.flatMap(({ monsters }) => monsters.flatMap(({ groups }) => groups))
  if (foes.some(({ members }) => members.some((m) => m.stunned && m.status !== 'Paralyzed')))
    report('SHAPE', '麻痺していないモンスターに、解けにくい麻痺の印がある')
}

/** 毒の効かない敵は、毒を受けない（REQ-271） */
function checkPoisoned({ floors }: DungeonView, { rules, tables }: Data, report: Report): void {
  const immune = tables.monsters.monsters.filter((row) => defiesPoison(row, rules.foePoison))
  for (const { monsterId, members } of floors.flatMap(({ monsters }) => monsters.flatMap((p) => p.groups))) {
    if (members.some(({ poison }) => poison) && immune.some(({ id }) => id === monsterId))
      report('SHAPE', `毒の効かない ${monsterId} が、毒を受けている`)
  }
}

/** 魅了は、参加している戦闘の間だけ（INV-32） */
function checkCharmed({ combat }: Game, { floors }: DungeonView, report: Report): void {
  for (const party of floors.flatMap(({ monsters }) => monsters)) {
    const isCharmed = party.groups.some(({ members }) => members.some(({ status }) => status === 'Charmed'))
    if (isCharmed && !combat?.participants.includes(party.id))
      report('INV-32', `戦っていない ${party.id} が、魅了されている`)
  }
}

function checkTraps({ floors }: DungeonView, { traps }: Data['tables'], report: Report): void {
  for (const { trapType, dropsTo } of floors.flatMap((floor) => floor.traps)) {
    const row = traps.floorTraps.find(({ id }) => id === trapType)
    if (!row) report('REF', `罠の ${trapType} が表にない`)
    else if ((row.effect === 'Fall') !== (dropsTo !== null)) {
      report('SHAPE', `罠の ${trapType} の、落ちる先の有無がおかしい`)
    }
  }
  for (const { trap, opened, foundSafe, mimic, gold, items } of floors.flatMap((floor) => floor.chests)) {
    // 化けたモンスターは、正体が分かると宝箱でなくなる（REQ-274, 275）
    if (mimic !== undefined && (opened || trap || foundSafe || gold > 0 || items.length > 0))
      report('SHAPE', '化けたモンスターの宝箱が、開いているか、罠か中身がある')
    // 解除すると、そのまま開く
    if (trap?.state === 'Disarmed' && !opened) report('SHAPE', '罠を解除した宝箱が、開いていない')
    if (trap && foundSafe) report('SHAPE', '罠がないと分かった宝箱に、罠がある')
    if (trap && !traps.chestTraps.some(({ id }) => id === trap.trapType)) {
      report('REF', `宝箱の罠の ${trap.trapType} が表にない`)
    }
  }
}

function checkPlacement(dungeon: DungeonView, scenario: ScenarioView, report: Report): void {
  const { floors, warpPoints } = dungeon
  const keyItems = countBy(floors.flatMap((floor) => floor.keyItems.map((placed) => placed.keyItemId)))
  const collected = countBy(
    floors.flatMap((floor) => floor.collectionItems.map((placed) => placed.collectionItemId)),
  )
  const events = countBy(floors.flatMap((floor) => floor.oneTimeEvents.map((placed) => placed.eventId)))

  // 未入手の品は、置かれているか、これから起きるイベントが与えるかのどちらか
  const pending = new Set(scenario.events.filter((event) => !event.occurred).flatMap((event) => event.grants))
  for (const { id, state } of scenario.keyItems) {
    const expected = state === 'NotFound' && !pending.has(id) ? 1 : 0
    if ((keyItems.get(id) ?? 0) !== expected) report('REQ-155', `キーアイテム ${id} の置かれた数がおかしい`)
    keyItems.delete(id)
  }
  for (const { id, taken } of scenario.collectionItems) {
    if ((collected.get(id) ?? 0) !== (taken ? 0 : 1)) report('REQ-155', `収集品 ${id} の置かれた数がおかしい`)
    collected.delete(id)
  }
  for (const { id, occurred } of scenario.events) {
    if ((events.get(id) ?? 0) !== (occurred ? 0 : 1))
      report('REQ-155', `イベントA ${id} の置かれた数がおかしい`)
    events.delete(id)
  }
  for (const id of [...keyItems.keys(), ...collected.keys(), ...events.keys()])
    report('REF', `置かれた ${id} がシナリオにない`)

  const points = countBy(warpPoints.map((point) => point.warpDestinationId))
  const registrations = new Set<string>()
  const warps = new Set(scenario.warpDestinations.map((warp) => warp.id))
  for (const { effect, warpDestinationId: id } of floors.flatMap((floor) => floor.repeatableEvents)) {
    const valid = effect === 'WarpRegistration' ? id !== null && warps.has(id) : id === null
    if (!valid) report('REF', `イベントB のワープ先 ${id ?? 'なし'} がおかしい`)
    if (id !== null) registrations.add(id)
  }
  for (const id of warps) {
    if (points.get(id) !== 1) report('REQ-156', `ワープ先 ${id} の場所の数がおかしい`)
    if (!registrations.has(id)) report('REQ-156', `ワープ先 ${id} を登録するイベントB がない`)
  }
  for (const id of points.keys()) if (!warps.has(id)) report('REF', `ワープ先 ${id} がシナリオにない`)
}

/** 区画の計算が要る不変条件。生成のときだけの規則（REQ-123, 124, 157）は調べない */
function checkAreas(game: Game, dungeon: DungeonView, scenario: ScenarioView, report: Report): void {
  const areas = mapAreas(dungeon)
  // モンスターを避けて着けるように、着く先は1マスだけの区画（ドア、落とし穴、街へのワープ地点）にしない（REQ-158）
  const landings = [
    dungeon.entrance,
    ...dungeon.elevators.flatMap(({ stops }) => stops.map(({ position }) => position)),
    ...dungeon.floors.flatMap(({ stairs, traps }) => [
      ...stairs.flatMap(({ to }) => to ?? []),
      ...traps.flatMap(({ dropsTo }) => dropsTo ?? []),
    ]),
  ]
  for (const landing of landings) {
    if (areas.kindOf[areas.at(landing) ?? -1] !== 'Area') {
      report('SHAPE', `${landing.depth} 階の着く先が、ドア・落とし穴・街へのワープ地点と重なっている`)
    }
  }
  const free = new Set(
    dungeon.floors.flatMap(({ depth, terrain, monsters }) => {
      const taken = new Set(monsters.map(({ x, y }) => `${x},${y}`))
      return terrain.flatMap((row, y) =>
        Array.from(row, (_, x) => (taken.has(`${x},${y}`) ? undefined : areas.at({ depth, x, y }))),
      )
    }),
  )
  areas.kindOf.forEach((kind, area) => {
    if (kind === 'Area' && !free.has(area)) {
      report('INV-15', `${areas.depthOf[area] ?? 0} 階に、空きマスのない区画がある`)
    }
  })

  // INV-10 は、この2つから必ず成り立つ（ADR 0001 の「根拠」）
  const graph = graphOf(dungeon, scenario, areas)
  const unsolvable = findUnsolvable(graph)
  if (unsolvable) {
    report(unsolvable, unsolvable === 'INV-08' ? '入口から行けない区画がある' : '達成できない通行条件がある')
    return
  }
  const node = areas.at(game.party.position ?? dungeon.entrance)
  if (node === undefined || !isSafeNode(graph, node)) {
    report('INV-24', 'パーティのいる場所か、そこから行ける場所から、街に戻れない')
  }
}

function countBy(values: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  return counts
}

function checkMonsters(game: Game, dungeon: DungeonView, scenario: ScenarioView, report: Report): void {
  const { floors } = dungeon
  const { boss, target } = scenario.goal
  const letters = new Set(scenario.letterMap.map(({ depth, letter }) => letterKey(depth, letter)))
  for (const floor of floors) {
    for (const party of floor.monsters) {
      // 倒した者を hp 0 で残すのは、ラウンドの途中だけ
      if (party.groups.some(({ members }) => members.some(({ hp }) => hp < 1)))
        report('SHAPE', `${party.id} に、倒したモンスターが残っている`)
      if (!isPassable(floor, party)) report('INV-15', `モンスターパーティ ${party.id} が通れるマスにいない`)
      if (party.friendly && party.mode === 'Hostile') report('INV-28', `友好的な ${party.id} が Hostile`)
      if (party.provoked && party.mode !== 'Hostile')
        report('REQ-241', `${party.id} が、追跡していないのに、怒っている`)
      const { lastSeen } = party
      if (lastSeen && (party.mode !== 'Hostile' || !isPassable(floor, lastSeen))) {
        report('REQ-77', `${party.id} の最後に見た場所が、追跡していないのにあるか、通れないマスにある`)
      }
      // ボスと標的と、宝箱に化けていた組は、編成とは別に置き、編成に使っていない文字で表す。ボスが倒れた後も、残った手下はその文字のまま（REQ-244）
      const isAssigned = letters.has(letterKey(floor.depth, party.letter))
      const isLeft =
        !party.boss &&
        (boss?.defeated === true || (target?.defeated === true && target.letter === party.letter))
      const isOwn = party.boss || party.target === true || party.mimic === true
      if (isAssigned ? isOwn : !isOwn && !isLeft) {
        report('INV-13', `${floor.depth} 階の文字 ${party.letter} が、編成の割り当てと合わない`)
      }
    }
    const cells = floor.monsters.map(({ x, y }) => `${x},${y}`)
    if (duplicates(cells).length > 0)
      report('INV-15', `${floor.depth} 階で、モンスターパーティが重なっている`)
  }

  const { position } = game.party
  if (position) {
    const floor = floors[position.depth - 1]
    if (!isPassable(floor, position)) report('INV-15', 'パーティが通れるマスにいない')
    if (floor?.monsters.some(({ x, y }) => x === position.x && y === position.y)) {
      report('INV-15', 'パーティとモンスターパーティが重なっている')
    }
  }

  // 倒した敵が階から消えるのは、戦闘が終わったとき
  const fighting = new Set(game.combat?.participants)
  const bosses = floors.flatMap((floor) => floor.monsters).filter((party) => party.boss)
  if ((!boss || boss.defeated) && bosses.some((party) => !fighting.has(party.id))) {
    report('REQ-121', '倒したボスか、いないはずのボスがいる')
  }
  if (boss && !boss.defeated && scenario.status === 'Active' && bosses.length !== 1) {
    report('INV-10', '倒していないボスが、ちょうど1組いない')
  }

  const targets = floors.flatMap((floor) => floor.monsters).filter((party) => party.target)
  if ((!target || target.defeated) && targets.length > 0)
    report('REQ-121', '倒した標的か、いないはずの標的がいる')
  if (target && !target.defeated && scenario.status === 'Active') {
    const [only] = targets
    if (targets.length !== 1 || !only?.groups.some(({ monsterId }) => monsterId === target.monsterId))
      report('INV-10', '倒していない標的が、ちょうど1組いない')
  }
  if (target && targets.some(({ letter }) => letter !== target.letter))
    report('INV-13', '標的の組の文字が、決めたものと違う')
  if (target && scenario.letterMap.some(({ letter }) => letter === target.letter))
    report('INV-13', '標的の文字が、編成に使われている')
  if (targets.some(({ friendly }) => friendly)) report('REQ-309', '標的の組が、友好的になっている')

  const hostile = new Set(
    floors.flatMap((floor) =>
      floor.monsters.filter((party) => party.mode === 'Hostile').map((party) => party.id),
    ),
  )
  for (const id of game.combat?.participants ?? []) {
    if (!hostile.has(id)) report('INV-16', `戦闘に参加している ${id} が Hostile でない`)
  }
}

/** ラウンドの開始時に成り立つこと */
function checkCombat(game: Game, { limits }: Data['rules'], report: Report): void {
  if (!game.combat || !game.party.position) return
  const foes = engaged(game)
  if (isWiped(game) || foes.length === 0) report('INV-16', '戦える者が、味方か敵にいない')
  if (foes.flatMap(({ groups }) => groups).length > limits.enemyGroups) {
    report('INV-29', '戦闘に参加する敵のグループが多すぎる')
  }
  const keyOf = (monsterParty: number, group: number) => `${monsterParty}/${group}`
  const present = foes.flatMap(({ id, groups }) => groups.map((_, group) => keyOf(id, group)))
  const lined = game.combat.line.map(({ monsterParty, group }) => keyOf(monsterParty, group))
  if (present.toSorted().join() !== lined.toSorted().join()) {
    report('INV-29', '敵のグループの並びに、過不足がある')
  }
  const { summoned } = game.combat
  if (summoned.length > 1 || summoned.some(({ members }) => members.some(({ hp }) => hp === 0)))
    report('INV-31', '召喚した組が多すぎるか、倒れた者が残っている')
  const hiders = membersOf(game).filter((c) => !isDown(c) && (c.class === 'Thief' || c.class === 'Ninja'))
  if (game.combat.hiddenCharacters.some((id) => !hiders.some((c) => c.id === id))) {
    report('INV-30', '隠れられない者が隠れている')
  }
}
