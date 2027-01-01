import { describe, expect, test } from 'vitest'
import { findViolations } from '../../src/domain/invariants.ts'
import type { Floor, SaveData, Scenario } from '../../src/generated/save-data.ts'
import { trustOf } from '../schema/sample.ts'
import { achieveGoal, commissionOf, giveKeyItem, openPassage, withCommission } from './commissions.ts'
import { addMember, data, freeze, gameIn, MODES } from './games.ts'

type Saved = SaveData['game']

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('見本にない')
  return value
}
const hero = (g: Saved) => must(g.roster[0])
const floor = (g: Saved, depth = 1): Floor => must(g.dungeon?.floors[depth - 1])
const scenario = (g: Saved): Scenario => must(g.scenario)
const foe = (g: Saved, depth = 1) => must(floor(g, depth).monsters[0])

const entry = (
  definitionId: string,
  change: { id?: number; quantity?: number; curseKnown?: boolean } = {},
) => ({
  item: { id: 5, definitionId, quantity: 1, curseKnown: false, ...change },
  equipped: false,
})
const equipOnly = (g: Saved, definitionId: string, curseKnown = false) => {
  hero(g).inventory = [{ ...entry(definitionId, { curseKnown }), equipped: true }]
}

test.each(MODES)('正しい状態には違反がない: %s', (mode) => {
  expect(findViolations(freeze(gameIn(mode)), data)).toEqual([])
})

function addDoor(g: Saved): void {
  floor(g).terrain[1] = '|..+...|'
  floor(g).doors.push({ x: 3, y: 1, hidden: false, locked: false, conditionId: null })
}
const townWarp = (x: number) => ({
  ...{ x, y: 1, definitionId: 'town-warp', effect: 'TownWarp' as const, warpDestinationId: null },
})
describe('冒険の途中の、正しい状態を違反にしない', () => {
  test.each<[string, (g: Saved) => unknown]>([
    [
      'ドアがある',
      (g) => {
        addDoor(g)
      },
    ],
    [
      '眠り、毒、沈黙を受けた仲間',
      (g) => {
        addMember(g, { status: 'Asleep', poisoned: true, silenced: true })
      },
    ],
    [
      '判明した呪いの品を装備している',
      (g) => {
        equipOnly(g, 'cursed-robe', true)
      },
    ],
    [
      '転職の後も外せない、クラスの合わない呪いの品',
      (g) => {
        equipOnly(g, 'cursed-helmet', true)
      },
    ],
    ['まだ装備していない、判明していない呪いの品', (g) => hero(g).inventory.push(entry('cursed-robe'))],
    ['束の上限ちょうど', (g) => hero(g).inventory.push(entry('marker', { quantity: 8 }))],
    ['イベントA でキーアイテムを得た', giveKeyItem],
    ['通行条件を達成した', openPassage],
    ['ボスを倒して、まだ街に戻っていない', achieveGoal],
    ['ワープ先を登録した', (g) => (must(scenario(g).warpDestinations[0]).registered = true)],
    ['宝箱を開けて、中身を持っている', (g) => (must(floor(g).chests[0]).opened = true)],
    ['モンスターを倒した', (g) => floor(g).monsters.pop()],
    [
      '床に置かれた未入手のキーアイテム',
      (g) => {
        must(scenario(g).events[0]).grants = []
        floor(g, 3).keyItems.push({ x: 5, y: 1, keyItemId: 'k1' })
      },
    ],
    [
      '仲間が死亡している',
      (g) => {
        addMember(g, { status: 'Dead', hp: 0 })
      },
    ],
    [
      '上限ちょうどの目印',
      (g) => {
        must(g.dungeon).markers = [1, 2, 3, 4].flatMap((depth) => [1, 2].map((x) => ({ depth, x, y: 1 })))
      },
    ],
  ])('%s', (_name, edit) => {
    expect(findViolations(gameIn('Camp', edit), data)).toEqual([])
  })
})

describe('破られた規則を見つける', () => {
  test.each<[string, string, (g: Saved) => unknown]>([
    // 番号
    ['ID', 'キャラクターの番号の重複', (g) => g.roster.push({ ...hero(g), name: '別人', inventory: [] })],
    [
      'INV-04',
      '1つのアイテムが2か所にある',
      (g) => floor(g).items.push({ x: 1, y: 1, item: must(hero(g).inventory[0]).item }),
    ],
    [
      'INV-04',
      '宝箱の中との重複',
      (g) => must(floor(g).chests[0]).items.push(must(hero(g).inventory[0]).item),
    ],
    ['ID', '違う階のモンスターパーティの番号の重複', (g) => (foe(g, 2).id = foe(g, 1).id)],
    ['ID', '次に使う番号が、使用中の番号以下', (g) => (g.nextId = 1001)],
    // キャラクター
    [
      'REQ-21',
      '同じ名前',
      (g) => {
        addMember(g, { name: hero(g).name })
      },
    ],
    ['REQ-21', '空白だけの名前', (g) => (hero(g).name = '　 ')],
    ['REQ-21', '前後に空白がある名前', (g) => (hero(g).name = 'ティム ')],
    ['REQ-21', '見えない文字だけの名前', (g) => (hero(g).name = '\u200b')],
    ['REQ-21', '合成済みでない文字の名前', (g) => (hero(g).name = 'カ\u3099')],
    [
      'INV-02',
      'Good と Evil の混在',
      (g) => {
        addMember(g, { alignment: 'Evil' })
      },
    ],
    ['INV-02', '名簿にいない者', (g) => g.party.members.push(99)],
    ['INV-03', 'hp が maxHp を超える', (g) => (hero(g).hp = 5)],
    ['INV-03', 'hp 0 で Ok', (g) => (hero(g).hp = 0)],
    [
      'INV-03',
      'hp があるのに Dead',
      (g) => {
        addMember(g, { status: 'Dead' })
      },
    ],
    ['INV-06', 'MP が上限を超える', (g) => (hero(g).mp.Mage[0] = 3)],
    // 状態
    ['INV-14', 'Camp なのに位置がない', (g) => (g.party.position = null)],
    [
      'INV-14',
      'Camp なのにシナリオも形状もない',
      (g) => {
        g.scenario = null
        g.dungeon = null
      },
    ],
    ['INV-14', 'Camp なのに誰もいない', (g) => (g.party.members = [])],
    ['REQ-108', '全滅したままの Camp', (g) => Object.assign(hero(g), { status: 'Paralyzed' })],
    ['REQ-94', '残りターンのない短い効果', (g) => (must(g.party.activeEffects[0]).remainingTurns = null)],
    [
      'REQ-94',
      '残りターンのある冒険中の効果',
      (g) => (must(g.party.activeEffects[0]).duration = 'WholeExpedition'),
    ],
    // シナリオ
    ['REF', 'シナリオが進行中なのに形状がない', (g) => (g.dungeon = null)],
    [
      'ID',
      'シナリオ内の ID の重複',
      (g) => {
        must(scenario(g).events[0]).id = 'k1'
        must(floor(g).oneTimeEvents[0]).eventId = 'k1'
      },
    ],
    [
      'REF',
      '編成のモンスターが T-09 にない',
      (g) => (must(must(scenario(g).letterMap[0]).formation[0]).monsterId = 'none'),
    ],
    ['REF', '階のモンスターが T-09 にない', (g) => (must(foe(g).groups[0]).monsterId = 'none')],
    ['REF', 'ボスが T-09 にない', (g) => (must(scenario(g).goal.boss).monsterId = 'none')],
    ['REF', '目的に必要なものがない', (g) => scenario(g).goal.requires.push('none')],
    ['REF', 'イベントが与える品がない', (g) => must(scenario(g).events[0]).grants.push('none')],
    ['REF', '通行条件に必要なものがない', (g) => must(scenario(g).conditions[0]).requires.push('none')],
    ['INV-07', '階数がシナリオと違う', (g) => (scenario(g).floorCount = 6)],
    [
      'INV-13',
      '同じ階の同じ文字に2つの編成',
      (g) => scenario(g).letterMap.push(must(scenario(g).letterMap[0])),
    ],
    ['SHAPE', '最少が最多より多い編成', (g) => (must(must(scenario(g).letterMap[0]).formation[0]).min = 4)],
    [
      'INV-27',
      '目印とワープ先の合計が 8 を超える',
      (g) => {
        must(scenario(g).warpDestinations[0]).registered = true
        must(g.dungeon).markers = [1, 2, 3, 4].flatMap((depth) => [1, 2].map((x) => ({ depth, x, y: 1 })))
      },
    ],
    // 形状
    ['SHAPE', '行の数が高さと違う', (g) => floor(g).terrain.pop()],
    ['SHAPE', '地形の行の長さが幅と違う', (g) => (floor(g).terrain[1] = '|....|')],
    ['SHAPE', '明るさの行の長さが幅と違う', (g) => (floor(g).lighting[1] = 'L')],
    ['SHAPE', '踏破の行の長さが幅と違う', (g) => (floor(g).explored[1] = '0')],
    [
      'SHAPE',
      'ドアのないマスのドア',
      (g) => floor(g).doors.push({ x: 3, y: 1, hidden: false, locked: false, conditionId: null }),
    ],
    ['SHAPE', '地図の外の宝箱', (g) => (must(floor(g).chests[0]).x = 7)],
    [
      'SHAPE',
      '罠を解除したのに、開いていない宝箱',
      (g) => (must(floor(g).chests[0]).trap = { trapType: 'alarm', state: 'Disarmed' }),
    ],
    [
      'SHAPE',
      '罠がないと分かったのに、罠のある宝箱',
      (g) =>
        Object.assign(must(floor(g).chests[0]), {
          trap: { trapType: 'alarm', state: 'Hidden' },
          foundSafe: true,
        }),
    ],
    [
      'SHAPE',
      '化けたモンスターの宝箱に、中身がある',
      (g) => Object.assign(must(floor(g).chests[0]), { mimic: 'mimic', trap: null, opened: false, gold: 5 }),
    ],
    [
      'REF',
      '宝箱に化けたモンスターが T-09 にない',
      (g) =>
        Object.assign(must(floor(g).chests[0]), {
          ...{ mimic: 'none', trap: null, opened: false, gold: 0, items: [] },
        }),
    ],
    [
      'SHAPE',
      '麻痺していないのに、解けにくい麻痺の印がある',
      (g) =>
        Object.assign(must(floor(g).monsters[0]?.groups[0]?.members[0]), { status: 'Ok', stunned: true }),
    ],
    ['SHAPE', '壁の中の罠', (g) => (must(floor(g).traps[0]).y = 0)],
    [
      'SHAPE',
      '壁の中の床のアイテム',
      (g) =>
        floor(g).items.push({
          x: 0,
          y: 1,
          item: { id: 5, definitionId: 'staff', quantity: 1, curseKnown: false },
        }),
    ],
    ['SHAPE', '壁の中の入口', (g) => (must(g.dungeon).entrance.y = 0)],
    ['SHAPE', '壁の中の目的地', (g) => (must(g.dungeon).goalAt.y = 0)],
    [
      'SHAPE',
      '同じマスに2つの目印',
      (g) => must(g.dungeon).markers.push({ ...must(must(g.dungeon).markers[0]) }),
    ],
    ['SHAPE', '壁の中の目印', (g) => (must(must(g.dungeon).markers[0]).y = 0)],
    ['SHAPE', '壁の中のワープ先', (g) => (must(must(g.dungeon).warpPoints[0]).position.y = 0)],
    ['SHAPE', '壁の中に着く落とし穴', (g) => (must(must(floor(g).traps[0]).dropsTo).y = 0)],
    ['SHAPE', '別の落とし穴に着く落とし穴', (g) => (must(must(floor(g).traps[0]).dropsTo).x = 6)],
    [
      'REF',
      '表にない宝箱の罠',
      (g) => (must(floor(g).chests[0]).trap = { trapType: 'pit', state: 'Hidden' }),
    ],
    ['REF', '表にない罠', (g) => (must(floor(g).traps[0]).trapType = 'no-such-trap')],
    ['SHAPE', '落ちる先のない落とし穴', (g) => (must(floor(g).traps[0]).dropsTo = null)],
    ['SHAPE', '落ちる先のある矢の罠', (g) => (must(floor(g).traps[0]).trapType = 'arrow')],
    ['SHAPE', '上へ落ちる落とし穴', (g) => (must(must(floor(g, 2).traps[0]).dropsTo).depth = 1)],
    ['SHAPE', '2階下へ降りる階段', (g) => (must(must(floor(g).stairs[1]).to).depth = 3)],
    ['SHAPE', '着く先のない下り階段', (g) => (must(floor(g).stairs[1]).to = null)],
    ['SHAPE', '地下2階から街へ出る階段', (g) => (must(floor(g, 2).stairs[0]).to = null)],
    [
      'SHAPE',
      '壁の中に止まるエレベーター',
      (g) =>
        must(g.dungeon).elevators.push({
          stops: [1, 2].map((depth) => ({ position: { depth, x: 0, y: 1 }, conditionId: null })),
        }),
    ],
    ['REF', '階段の条件がない', (g) => (must(floor(g).stairs[1]).conditionId = 'none')],
    [
      'REF',
      'エレベーターの条件がない',
      (g) =>
        must(g.dungeon).elevators.push({
          stops: [1, 2].map((depth) => ({ position: { depth, x: 3, y: 1 }, conditionId: 'none' })),
        }),
    ],
    [
      'REF',
      '置かれたキーアイテムがシナリオにない',
      (g) => floor(g).keyItems.push({ x: 3, y: 1, keyItemId: 'none' }),
    ],
    ['REF', '目的が T-14 にない', (g) => (scenario(g).goal.definitionId = 'none')],
    ['REF', 'キーアイテムが T-14 にない', (g) => (must(scenario(g).keyItems[0]).definitionId = 'none')],
    ['REF', 'イベントA が T-14 にない', (g) => (must(scenario(g).events[0]).definitionId = 'none')],
    ['REF', 'ワープ先が T-14 にない', (g) => (must(scenario(g).warpDestinations[0]).definitionId = 'none')],
    ['REF', 'イベントB が T-14 にない', (g) => (must(floor(g, 2).repeatableEvents[0]).definitionId = 'none')],
    ['REF', '宝が T-14 にない', (g) => (scenario(g).goal.treasure = { definitionId: 'none', taken: false })],
    [
      'REF',
      '置かれたイベントがシナリオにない',
      (g) => floor(g).oneTimeEvents.push({ x: 3, y: 1, eventId: 'none' }),
    ],
    [
      'REF',
      'イベントB の登録するワープ先がない',
      (g) =>
        floor(g).repeatableEvents.push({
          x: 3,
          y: 1,
          definitionId: 'r',
          effect: 'WarpRegistration',
          warpDestinationId: null,
        }),
    ],
    [
      'REQ-155',
      '手に入れたキーアイテムが置かれている',
      (g) => {
        must(scenario(g).keyItems[0]).state = 'Held'
        floor(g).keyItems.push({ x: 3, y: 1, keyItemId: 'k1' })
      },
    ],
    [
      'REQ-155',
      '発生済みのイベントA が置かれている',
      (g) => {
        must(scenario(g).events[0]).occurred = true
        must(scenario(g).keyItems[0]).state = 'Held'
      },
    ],
    ['REQ-155', '未発生のイベントA が置かれていない', (g) => (floor(g).oneTimeEvents = [])],
    [
      'REQ-155',
      '未発生のイベントA が2か所にある',
      (g) => floor(g, 2).oneTimeEvents.push({ x: 5, y: 1, eventId: 'e1' }),
    ],
    ['REQ-155', '未入手のキーアイテムを得る方法がない', (g) => (must(scenario(g).events[0]).grants = [])],
    ['REQ-156', 'ワープ先の場所がない', (g) => (must(g.dungeon).warpPoints = [])],
    [
      'REQ-155',
      '未入手のキーアイテムが2か所にある',
      (g) => {
        must(scenario(g).events[0]).grants = []
        for (const x of [3, 5]) floor(g, 2).keyItems.push({ x, y: 1, keyItemId: 'k1' })
      },
    ],
    ['REQ-156', 'ワープ先を登録するイベントB がない', (g) => (floor(g, 2).repeatableEvents = [])],
    [
      'REQ-167',
      '品が揃っていないのに達成済みの条件',
      (g) => (must(scenario(g).conditions[0]).achieved = true),
    ],
    ['INV-10', '倒していないボスがいない', (g) => floor(g, 5).monsters.pop()],
    ['REQ-121', '倒したボスがいる', (g) => (must(scenario(g).goal.boss).defeated = true)],
    ['REQ-16', '地下2階の入口', (g) => (must(g.dungeon).entrance.depth = 2)],
    ['SHAPE', '下り階段の着く先が、上り階段でない', (g) => (must(must(floor(g).stairs[1]).to).x = 3)],
    ['SHAPE', '上り階段の着く先が、下り階段でない', (g) => (must(must(floor(g, 2).stairs[0]).to).x = 3)],
    [
      'LIMIT',
      '条件と目的に必要な品が 9 個',
      (g) => {
        for (let i = 0; i < 8; i++) {
          scenario(g).keyItems.push({ id: `x${i}`, definitionId: 'bronze-key', state: 'NotFound' })
          floor(g).keyItems.push({ x: 3, y: 1, keyItemId: `x${i}` })
          const user = i < 4 ? must(scenario(g).conditions[0]) : scenario(g).goal
          user.requires.push(`x${i}`)
        }
      },
    ],
    ['SHAPE', 'ドアの情報がないドアのマス', (g) => (floor(g).terrain[1] = '|..+...|')],
    [
      'SHAPE',
      '同じマスに2つのドア',
      (g) => {
        addDoor(g)
        addDoor(g)
      },
    ],
    ['INV-13', 'ボスと同じ文字の編成', (g) => (must(floor(g, 5).monsters[1]).letter = 'a')],
    ['REQ-143', 'ボスを倒していないのに GoalMet', (g) => (scenario(g).status = 'GoalMet')],
    [
      'REQ-143',
      '宝を手に入れていないのに GoalMet',
      (g) => {
        achieveGoal(g)
        scenario(g).goal.treasure = { definitionId: 'temple-relic', taken: false }
      },
    ],
    [
      'REQ-143',
      '必要な品が揃わないのに GoalMet',
      (g) => {
        achieveGoal(g)
        scenario(g).keyItems.push({ id: 'k2', definitionId: 'bronze-key', state: 'NotFound' })
        scenario(g).goal.requires.push('k2')
        floor(g).keyItems.push({ x: 3, y: 1, keyItemId: 'k2' })
      },
    ],
    [
      'REQ-96',
      'パーティにいない者が眠っている',
      (g) => {
        addMember(g, { status: 'Asleep' })
        g.party.members.pop()
      },
    ],
    // モンスター
    ['INV-15', 'モンスターパーティが壁の中', (g) => (foe(g).y = 0)],
    ['INV-15', 'パーティが壁の中', (g) => (must(g.party.position).y = 0)],
    ['INV-15', 'パーティとモンスターパーティが同じマス', (g) => (foe(g).x = 1)],
    ['REF', '表にない所持品', (g) => (must(hero(g).inventory[0]).item.definitionId = 'nothing')],
    ['REF', '表にない在庫', (g) => (must(g.shopStock[0]).definitionId = 'nothing')],
    ['ID', '同じ品の在庫が2行ある', (g) => g.shopStock.push({ definitionId: 'staff', quantity: 1 })],
    ['LIMIT', '束の上限を超える数', (g) => hero(g).inventory.push(entry('marker', { quantity: 9 }))],
    [
      'LIMIT',
      '持ち物が9つ',
      (g) => {
        for (let i = 0; i < 8; i++) hero(g).inventory.push(entry('dagger', { id: 10 + i }))
      },
    ],
    [
      'INV-05',
      '同じ部位に2つ装備している',
      (g) => hero(g).inventory.push({ ...entry('dagger'), equipped: true }),
    ],
    [
      'INV-05',
      '装備しない品を装備している',
      (g) => {
        equipOnly(g, 'marker')
      },
    ],
    [
      'REQ-49',
      'クラスの合わない品を装備している',
      (g) => {
        equipOnly(g, 'plate-mail')
      },
    ],
    [
      'REQ-119',
      '呪われた品を装備したのに、判明していない',
      (g) => {
        equipOnly(g, 'cursed-robe')
      },
    ],
    [
      'REQ-119',
      '属性の合わない品を装備したのに、判明していない',
      (g) => {
        hero(g).class = 'Fighter'
        equipOnly(g, 'evil-helm-plus-2')
      },
    ],
    ['INV-15', '2組のモンスターパーティが同じマス', (g) => floor(g).monsters.push({ ...foe(g), id: 200 })],
    [
      'INV-26',
      '起きたイベントが与えた品を、まだ手に入れていない',
      (g) => {
        must(scenario(g).events[0]).occurred = true
        floor(g).oneTimeEvents = []
        floor(g).keyItems.push({ x: 3, y: 1, keyItemId: 'k1' })
      },
    ],
    [
      'SHAPE',
      'ドアのマスにある、街へのワープ地点',
      (g) => {
        addDoor(g)
        floor(g).repeatableEvents.push(townWarp(3))
      },
    ],
    [
      'SHAPE',
      '同じマスにある、2つの街へのワープ地点',
      (g) => floor(g).repeatableEvents.push(townWarp(3), townWarp(3)),
    ],
    // 区画
    [
      'INV-08',
      '入口から行けない部屋',
      (g) => {
        // 5階の右の部屋へ落ちる穴をなくす
        floor(g, 5).terrain[1] = '|. ....|'
        floor(g, 4).traps = []
      },
    ],
    [
      'INV-09',
      '必要な品が、その条件の扉の先にある',
      (g) => {
        addDoor(g)
        must(floor(g).doors[0]).conditionId = 'c1'
      },
    ],
    [
      'INV-24',
      'パーティのいる場所から、街に戻れない',
      (g) => {
        // 5階の右の部屋へは、4階から落ちて入れるが、出られない
        floor(g, 5).terrain[1] = '|. ....|'
      },
    ],
    [
      'INV-15',
      '空きマスのない区画',
      (g) => {
        // 5階の右端の1マスをドアで仕切り、モンスターでふさぐ
        floor(g, 5).terrain[1] = '|....+.|'
        floor(g, 5).doors.push({ x: 5, y: 1, hidden: false, locked: false, conditionId: null })
        must(floor(g, 5).monsters[0]).x = 6
      },
    ],
    [
      'REQ-155',
      '2つのイベントが同じ品を与える',
      (g) => {
        scenario(g).events.push({ id: 'e2', definitionId: 'old-hermit', grants: ['k1'], occurred: false })
        floor(g).oneTimeEvents.push({ x: 3, y: 1, eventId: 'e2' })
      },
    ],
    ['REQ-77', '追跡していない相手の、最後に見た場所', (g) => (foe(g).lastSeen = { x: 1, y: 1 })],
    [
      'REQ-77',
      '壁の中の、最後に見た場所',
      (g) => Object.assign(foe(g), { mode: 'Hostile', lastSeen: { x: 0, y: 0 } }),
    ],
    ['REQ-241', '追跡していないのに怒っている', (g) => (foe(g).provoked = true)],
    ['INV-28', '友好的な Hostile', (g) => Object.assign(foe(g), { friendly: true, mode: 'Hostile' })],
    ['INV-13', 'ほかの階にだけ割り当てのある文字の', (g) => scenario(g).letterMap.shift()],
    ['INV-13', '編成と同じ文字の、宝箱に化けていた組', (g) => (foe(g).mimic = true)],
    ['INV-13', '割り当てのない文字のモンスターパーティ', (g) => (foe(g).letter = 'Z')],
  ])('%s: %s', (rule, _name, edit) => {
    const found = findViolations(gameIn('Camp', edit), data)
    // ほかの規則に引っかかっただけの偶然の成功を防ぐ
    expect([...new Set(found.map((v) => v.rule))]).toEqual([rule])
  })

  test.each<[string, string, (g: Saved) => unknown]>([
    ['REF', 'シナリオがないのに形状がある', (g) => (g.scenario = null)],
    ['REQ-96', '眠ったまま', (g) => (hero(g).status = 'Asleep')],
    ['REQ-96', '毒が残っている', (g) => (hero(g).poisoned = true)],
    ['REQ-96', '沈黙が残っている', (g) => (hero(g).silenced = true)],
    ['REQ-143', 'ボスを倒していないのに達成', (g) => (scenario(g).status = 'Completed')],
    ['REQ-143', 'ボスを倒していないのに報告済み', (g) => (scenario(g).status = 'Reported')],
    ['INV-14', '位置がある', (g) => (g.party.position = { depth: 1, x: 1, y: 1 })],
    [
      'INV-22',
      '有効な効果がある',
      (g) => g.party.activeEffects.push({ spell: 'milwa', duration: 'LongTurns', remainingTurns: 3 }),
    ],
    ['REQ-191', 'トラバサミで動けない', (g) => (g.party.heldTurns = 1)],
    ['INV-27', '目印がある', (g) => (must(g.dungeon).markers = [{ depth: 1, x: 1, y: 1 }])],
    ['REQ-143', '目的を果たしたのに達成になっていない', (g) => (scenario(g).status = 'GoalMet')],
    ['REQ-121', 'Hostile のモンスターがいる', (g) => (foe(g).mode = 'Hostile')],
  ])('Town で %s: %s', (rule, _name, edit) => {
    const found = findViolations(gameIn('Town', edit), data)
    expect(found.map((v) => v.rule)).toContain(rule)
  })

  test('街では、全員が戦闘不能のパーティも、空のパーティも正しい', () => {
    expect(
      findViolations(
        gameIn('Town', (g) => (hero(g).status = 'Paralyzed')),
        data,
      ),
    ).toEqual([])
    expect(
      findViolations(
        gameIn('Town', (g) => (g.party.members = [])),
        data,
      ),
    ).toEqual([])
  })

  test('INV-24: 着いた時点の状態から調べる。品を手に入れた後なら出られる場所を、違反にしない', () => {
    // 1階の右の部屋は、条件つきの扉の先。ワープ先への MALOR で入ったときの違いを見る
    const edit = (g: Saved) => {
      addDoor(g)
      must(floor(g).doors[0]).conditionId = 'c1'
      floor(g).oneTimeEvents = [{ x: 2, y: 1, eventId: 'e1' }]
      g.party.position = { depth: 1, x: 5, y: 1 }
    }
    expect(findViolations(gameIn('Camp', edit), data).map((v) => v.rule)).toEqual(['INV-24'])
    const opened = (g: Saved) => {
      edit(g)
      openPassage(g)
    }
    expect(findViolations(gameIn('Camp', opened), data)).toEqual([])
    // 街にいるなら、入口から調べる
    expect(
      findViolations(
        gameIn('Town', (g) => {
          edit(g)
          g.party.position = null
        }),
        data,
      ),
    ).toEqual([])
  })

  test.each([
    ['Completed', achieveGoal],
    ['Reported', achieveGoal],
    ['Abandoned', () => undefined],
  ] as const)('%s のシナリオは街でだけ正しい', (status, prepare) => {
    const edit = (g: Saved) => {
      prepare(g)
      scenario(g).status = status
    }
    expect(findViolations(gameIn('Town', edit), data)).toEqual([])
    expect(findViolations(gameIn('Camp', edit), data)).not.toEqual([])
  })

  describe('冒険者ギルド（INV-35, 36）', () => {
    const rulesWith = (edit: (g: Saved) => void, status: Scenario['status'] = 'Active') =>
      findViolations(withCommission(status, edit), data).map((v) => v.rule)
    const offer = (g: Saved, index = 0) => must(g.commissionBoard[index])
    const accepted = (g: Saved) => must(scenario(g).commission)
    const HUNTED = { monsterId: 'm1', min: 1, max: 2 }
    test('一覧があり、依頼を受けている状態は正しい', () => {
      for (const status of ['Active', 'Completed', 'Reported', 'Abandoned'] as const)
        expect(
          rulesWith(() => undefined, status),
          status,
        ).toEqual([])
    })
    test('依頼を受けていても、一覧は未作成でよい。古い版のファイルを読んだ後は、次に開くまで空になる', () => {
      for (const status of ['Active', 'Completed'] as const)
        expect(
          rulesWith((g) => (g.commissionBoard = []), status),
          status,
        ).toEqual([])
    })
    test.each<[string, string, (g: Saved) => unknown]>([
      ['INV-35', '一覧が2件', (g) => g.commissionBoard.pop()],
      ['INV-36', '依頼者', (g) => (offer(g).clientId = 'old-tomb-guard')],
      ['INV-36', '背景', (g) => (offer(g).backgroundId = 'captive-princess-plea')],
      ['INV-36', '階数', (g) => (offer(g).floorCount = 6)],
      ['INV-36', '強さの範囲の浅い方', (g) => (offer(g).strengthRange.shallowest = 2)],
      ['INV-36', '強さの範囲の深い方', (g) => (offer(g).strengthRange.deepest = 9)],
      ['INV-36', '目安のレベル', (g) => (offer(g).recommendedLevel = 12)],
      ['INV-36', '報酬のお金', (g) => (offer(g).reward.gold += 1)],
      ['INV-36', '報酬の品', (g) => (offer(g).reward.items = ['dagger'])],
      ['INV-36', '報酬の品の数', (g) => offer(g).reward.items.push('staff')],
      [
        'INV-36',
        '受けた依頼の目的が、中身と違う',
        (g) => {
          g.commissionBoard[0] = commissionOf('old-tomb')
          scenario(g).commission = commissionOf('old-tomb')
        },
      ],
      [
        'INV-36',
        '受けた依頼の階数が、中身と違う',
        (g) => {
          offer(g).floorCount = 6
          accepted(g).floorCount = 6
        },
      ],
      ['INV-36', '報酬を上限で止めるか', (g) => (offer(g).capsStrength = true)],
      ['INV-36', '集める品', (g) => (offer(g).collection = { definitionId: 'herb', count: 3 })],
      ['INV-36', '標的', (g) => (offer(g).target = { formation: [HUNTED], isLarge: false })],
      [
        'REF',
        '表にない収集品',
        (g) =>
          (g.commissionBoard[1] = commissionOf('herbs', {
            collection: { definitionId: 'nothing', count: 3 },
          })),
      ],
      [
        'REF',
        '表にない標的',
        (g) =>
          (g.commissionBoard[1] = commissionOf('pests', {
            target: { formation: [{ ...HUNTED, monsterId: 'x' }], isLarge: false },
          })),
      ],
      ['REQ-306', '同じ目的が2件', (g) => (g.commissionBoard[2] = offer(g, 1))],
      ['REF', '表にない目的', (g) => (offer(g, 1).goalId = 'nothing')],
      ['REF', '表にない依頼者', (g) => (offer(g, 1).clientId = 'nobody')],
      ['REF', '目的にない背景', (g) => (offer(g, 1).backgroundId = 'nothing')],
      ['REF', '表にない報酬の品', (g) => (offer(g, 1).reward.items = ['nothing'])],
      ['SHAPE', '逆さの強さの範囲', (g) => (offer(g, 1).strengthRange = { shallowest: 3, deepest: 2 })],
    ])('%s: %s', (rule, _name, edit) => {
      expect([...new Set(rulesWith(edit))]).toEqual([rule])
    })
    test.each(['Active', 'GoalMet', 'Completed'] as const)(
      'INV-33, 35: %s の依頼は、一覧に要る',
      (status) => {
        // GoalMet は、街に戻るまでの間だけ
        const mode = status === 'GoalMet' ? 'Camp' : 'Town'
        const rulesOf = (edit: (g: Saved) => void) =>
          findViolations(withCommission(status, edit, undefined, mode), data).map((v) => v.rule)
        expect(rulesOf(() => undefined)).toEqual([])
        expect(rulesOf((g) => (g.commissionBoard[0] = commissionOf('stolen-relic')))).toEqual(['INV-35'])
        expect(rulesOf((g) => (scenario(g).commission = null))).toEqual(['INV-35'])
        expect(rulesOf((g) => (offer(g).reward.gold += 1))).toEqual(['INV-36'])
      },
    )
    test.each<[string, string, (g: Saved) => unknown]>([
      ['INV-36', '格', (g) => (accepted(g).rank = null)],
      ['INV-36', '目的の行と違う格', (g) => (offer(g, 1).rank = 'Main')],
      ['REQ-295', '小さな依頼が足りない', (g) => (g.commissionBoard[1] = commissionOf('old-tomb'))],
      ['REQ-295', '早すぎる予兆', (g) => (g.commissionBoard[1] = commissionOf('omen-raven'))],
      [
        'REQ-295',
        '古い依頼を受けているのに、段階が進んでいる',
        (g) => {
          offer(g).rank = null
          accepted(g).rank = null
        },
      ],
      ['INV-43', '早すぎる悪い魔法使い', (g) => (g.commissionBoard[1] = commissionOf('wizard-hunt'))],
      ['INV-43', '早すぎるウサギ', (g) => (g.commissionBoard[1] = commissionOf('rabbit-hunt'))],
      ['INV-43', '早すぎる獣', (g) => (g.commissionBoard[1] = commissionOf('beast-hunt'))],
      ['INV-43', '出し続ける討伐がない', (g) => (g.guildTrust.stage = 'WizardHunt')],
      [
        'INV-43',
        '小さな依頼が1件もない',
        (g) => {
          g.commissionBoard = [offer(g), commissionOf('old-tomb'), commissionOf('stolen-relic')]
        },
      ],
      ['REF', '表にない予兆', (g) => (g.guildTrust.solvedOmens = ['nothing'])],
      [
        'REQ-297',
        '解決した予兆の依頼',
        (g) => {
          g.guildTrust = trustOf('Omens', {}, ['omen-raven'])
          g.commissionBoard = [offer(g), commissionOf('omen-raven'), commissionOf('herbs')]
        },
      ],
      ['REQ-297', '同じ予兆を2回解決した', (g) => (g.guildTrust.solvedOmens = ['omen-raven', 'omen-raven'])],
    ])('%s: %s', (rule, _name, edit) => {
      expect(rulesWith(edit)).toContain(rule)
    })
    test('INV-41: 依頼を受けていなければ、次へ進む依頼が一覧に要る', () => {
      const advance = (g: Saved) => (g.guildTrust.stage = 'Omens')
      for (const status of ['Reported', 'Abandoned'] as const)
        expect(rulesWith(advance, status), status).toContain('INV-41')
      expect(rulesWith(advance, 'Active')).not.toContain('INV-41')
    })
    test('古い依頼を受けている間の一覧は、残りが小さな依頼なら正しい', () => {
      const old = (g: Saved) => {
        g.guildTrust = trustOf('Newcomer', { minor: 9 })
        offer(g).rank = null
        accepted(g).rank = null
      }
      for (const status of ['Active', 'Completed'] as const) expect(rulesWith(old, status)).toEqual([])
    })
    test('REQ-307: 呪われた品は、報酬にできない', () => {
      const cursed = must(data.tables.items.items.find((row) => row.cursed)).id
      expect(rulesWith((g) => (offer(g, 1).reward.items = [cursed]))).toEqual(['REQ-307'])
    })
    test('報告か中止の後は、受けた依頼が一覧になくてよい', () => {
      for (const status of ['Reported', 'Abandoned'] as const)
        expect(rulesWith((g) => (g.commissionBoard[0] = commissionOf('old-tomb')), status)).toEqual([])
    })
  })

  describe('収集品と標的（INV-10, 26, 39, REQ-155, 309）', () => {
    const rulesWith = (edit: (g: Saved) => void) =>
      [...new Set(findViolations(gameIn('Camp', edit), data).map(({ rule }) => rule))].sort()
    /** 見本のボスを除き、収集品を2つ置く。1つ目は、もう拾ってある */
    const collecting = (g: Saved) => {
      floor(g, 5).monsters.pop()
      scenario(g).goal.boss = null
      scenario(g).goal.requires = []
      scenario(g).collectionItems = [true, false].map((taken, i) => ({
        ...{ id: `i${i + 1}`, definitionId: 'herb', taken },
      }))
      floor(g, 5).collectionItems = [{ x: 3, y: 1, collectionItemId: 'i2' }]
    }
    /** 見本のボスの組を、標的の組にする */
    const hunting = (g: Saved) => {
      const prey = must(floor(g, 5).monsters.pop())
      scenario(g).goal.boss = null
      scenario(g).goal.requires = []
      scenario(g).goal.target = { monsterId: 'rabbit', letter: 'R', defeated: false }
      floor(g, 5).monsters.push({ ...prey, boss: false, target: true })
    }
    test('収集の途中も、標的のいる状態も正しい', () => {
      expect(rulesWith(collecting)).toEqual([])
      expect(rulesWith(hunting)).toEqual([])
    })
    test.each<[string, string, (g: Saved) => unknown]>([
      ['REQ-155', '拾っていない収集品が、置かれていない', (g) => (floor(g, 5).collectionItems = [])],
      [
        'REQ-155',
        '拾った収集品が、まだ置かれている',
        (g) => floor(g, 5).collectionItems.push({ x: 2, y: 1, collectionItemId: 'i1' }),
      ],
      ['REF', '知らない収集品', (g) => floor(g).collectionItems.push({ x: 2, y: 1, collectionItemId: 'z' })],
      ['REF', '表にない収集品', (g) => (must(scenario(g).collectionItems[1]).definitionId = 'nothing')],
      ['INV-39', '通行条件に要る', (g) => (must(scenario(g).conditions[0]).requires = ['i2'])],
      [
        'REQ-143',
        '揃っていないのに、果たしたことになっている',
        (g) => {
          scenario(g).status = 'GoalMet'
        },
      ],
      [
        'REQ-291',
        '揃ったのに、果たしたことになっていない',
        (g) => {
          must(scenario(g).collectionItems[1]).taken = true
          floor(g, 5).collectionItems = []
        },
      ],
    ])('%s: %s', (rule, _name, edit) => {
      const found = rulesWith((g) => {
        collecting(g)
        edit(g)
      })
      expect(found).toContain(rule)
    })
    test.each<[string, string, (g: Saved) => unknown]>([
      ['INV-10', '標的の組がいない', (g) => floor(g, 5).monsters.pop()],
      ['INV-10', '標的の種類が、その組にいない', (g) => (must(scenario(g).goal.target).monsterId = 'm1')],
      ['INV-13', '標的の組の文字が違う', (g) => (must(floor(g, 5).monsters.at(-1)).letter = 'Q')],
      ['REQ-309', '標的の組が友好的', (g) => (must(floor(g, 5).monsters.at(-1)).friendly = true)],
      ['REQ-121', '倒した標的がいる', (g) => (must(scenario(g).goal.target).defeated = true)],
      [
        'REQ-143',
        '倒していないのに、果たしたことになっている',
        (g) => {
          scenario(g).status = 'GoalMet'
        },
      ],
    ])('%s: %s', (rule, _name, edit) => {
      const found = rulesWith((g) => {
        hunting(g)
        edit(g)
      })
      expect(found).toContain(rule)
    })
    test('REQ-310: 倒した後に残った組は、標的の文字のままでよい', () => {
      const found = rulesWith((g) => {
        hunting(g)
        const left = must(floor(g, 5).monsters.at(-1))
        delete left.target
        left.groups = [
          { monsterId: 'm1', identified: false, members: [{ hp: 3, status: 'Ok', silenced: false }] },
        ]
        must(scenario(g).goal.target).defeated = true
        scenario(g).status = 'GoalMet'
      })
      expect(found).toEqual([])
    })
    test('INV-37, 38: 通行条件は階数 - 1 以下、上限で止める小さな依頼にワープ先はない', () => {
      const scenarioOf = (edit: (g: Saved) => void) =>
        findViolations(withCommission('Active', edit), data).map(({ rule }) => rule)
      expect(
        scenarioOf((g) => {
          const { conditions } = scenario(g)
          for (let i = 2; i <= 5; i++) conditions.push({ id: `c${i}`, requires: ['k1'], achieved: false })
        }),
      ).toContain('INV-37')
      expect(
        scenarioOf((g) => {
          must(g.commissionBoard[0]).capsStrength = true
          must(scenario(g).commission).capsStrength = true
        }),
      ).toContain('INV-38')
    })
  })

  test('INV-07: 階の番号が順番どおりでない', () => {
    const found = findViolations(
      gameIn('Camp', (g) => (floor(g, 2).depth = 3)),
      data,
    )
    // 階の番号がずれると、階段や落とし穴の着く先もおかしくなる
    expect(found.map((v) => v.rule)).toContain('INV-07')
  })

  test('INV-14, INV-22: 戦闘の状態は Combat のときだけある', () => {
    const { combat } = gameIn('Combat')
    expect(findViolations({ ...gameIn('Camp'), combat }, data)).not.toEqual([])
    expect(findViolations({ ...gameIn('Combat'), combat: null }, data)).not.toEqual([])
  })

  test('REQ-121: 戦闘に参加中なら、倒したボスがまだ階にいてもよい', () => {
    const game = gameIn('Combat', (g) => {
      const boss = must(floor(g, 5).monsters.pop())
      floor(g, 5).monsters.push(boss)
      achieveGoal(g)
      floor(g, 5).monsters.push({ ...boss, mode: 'Hostile', groups: [] })
    })
    const combat = { ...must(game.combat), participants: [101, 199] }
    expect(findViolations({ ...game, combat }, data)).toEqual([])
    expect(findViolations(game, data).map((v) => v.rule)).toEqual(['REQ-121'])
  })

  test('INV-16: 戦闘の参加者は Hostile', () => {
    const found = findViolations(
      gameIn('Combat', (g) => (foe(g).mode = 'IdleWandering')),
      data,
    )
    expect(found.map((v) => v.rule)).toContain('INV-16')
  })

  const rulesOf = (edit: (g: Saved) => void) =>
    findViolations(gameIn('Combat', edit), data).map((v) => v.rule)
  test('INV-16: 入力を待つときは、味方にも敵にも、戦える者がいる', () => {
    expect(rulesOf((g) => (foe(g).groups = []))).toEqual(['INV-16'])
    expect(rulesOf((g) => (hero(g).status = 'Paralyzed'))).toContain('INV-16')
    expect(rulesOf((g) => (hero(g).status = 'Asleep'))).toEqual([])
  })
  test('INV-30: 隠れているのは、戦闘不能でない THIEF と NINJA だけ', () => {
    const hiding = (change: Partial<Saved['roster'][number]>) => {
      const game = gameIn('Combat', (g) => Object.assign(hero(g), change))
      const combat = { ...must(game.combat), hiddenCharacters: [1] }
      return findViolations({ ...game, combat }, data).map((v) => v.rule)
    }
    expect(hiding({ class: 'Thief', status: 'Asleep' })).toEqual([])
    expect(hiding({ class: 'Thief', status: 'Paralyzed' })).toContain('INV-30')
    expect(hiding({ class: 'Fighter' })).toContain('INV-30')
  })
  test('INV-31: 召喚した組は1つまでで、倒れた者を残さない', () => {
    const summoned = (...hps: number[]) => {
      const game = gameIn('Combat')
      const groups = hps.map((hp) => ({
        ...{ monsterId: 'orc', identified: true },
        members: [{ hp, status: 'Ok' as const, silenced: false }],
      }))
      return findViolations({ ...game, combat: { ...must(game.combat), summoned: groups } }, data).map(
        (v) => v.rule,
      )
    }
    expect(summoned(5)).toEqual([])
    expect(summoned(0)).toEqual(['INV-31'])
    expect(summoned(5, 5)).toEqual(['INV-31'])
  })
  test('INV-29: 参加する敵のグループは、合わせて4つまで', () => {
    const groups = (count: number) => (g: Saved) => {
      const [group] = foe(g).groups
      foe(g).groups = Array.from({ length: count }, () => must(group))
    }
    expect(rulesOf(groups(4))).toEqual([])
    expect(rulesOf(groups(5))).toEqual(['INV-29'])
  })
  test('INV-29: 参加する敵のグループは、並びにちょうど1回ずつ現れる', () => {
    const game = gameIn('Combat')
    const combat = must(game.combat)
    const lined = (line: typeof combat.line) =>
      findViolations({ ...game, combat: { ...combat, line } }, data).map((v) => v.rule)
    expect(lined(combat.line)).toEqual([])
    expect(lined([])).toEqual(['INV-29'])
    expect(lined([...combat.line, ...combat.line])).toEqual(['INV-29'])
  })
})
