import { expect, test } from 'vitest'
import type { Game } from '../../src/domain/game.ts'
import type { MonsterParty } from '../../src/generated/save-data.ts'
import {
  actionItems,
  aimItems,
  commanders,
  foeGroups,
  friendlyItems,
  orderLines,
} from '../../src/ui/fight.ts'
import { newsOf } from '../../src/ui/news.ts'
import { character } from '../schema/sample.ts'
import { gameIn, tables } from '../domain/games.ts'

type Group = MonsterParty['groups'][number]
const orcs = (identified: boolean, ...statuses: Group['members'][number]['status'][]): Group => ({
  ...{ monsterId: 'orc', identified },
  members: statuses.map((status) => ({ hp: 3, status, silenced: false })),
})
const fighting = (groups: Group[], members = 1, spells: string[] = []): Game =>
  gameIn('Combat', (save) => {
    const foe = save.dungeon?.floors[0]?.monsters[0]
    if (!foe) throw new Error('見本に敵がいない')
    foe.groups = groups
    for (let id = 2; id <= members; id++) {
      save.roster.push(character(id, `${id}人目`))
      save.party.members.push(id)
    }
    save.party.activeEffects = spells.map((spell) => ({
      ...{ spell, duration: 'WholeExpedition' as const, remainingTurns: null },
    }))
  })
const orc = tables.monsters.monsters.find(({ id }) => id === 'orc')

test('REQ-132: 敵の数と行動できる数を、正体が分かるまでは不確定名で示す', () => {
  const groups = [orcs(false, 'Ok', 'Asleep'), orcs(true, 'Ok')]
  expect(foeGroups(fighting(groups), tables).map(({ label }) => label)).toEqual([
    `2 ${orc?.unidentifiedName} (1)`,
    `1 ${orc?.name} (1)`,
  ])
  const revealed = foeGroups(fighting(groups, 1, ['latumapic']), tables)
  expect(revealed[0]?.label).toBe(`2 ${orc?.name} (1)`)
})
test('REQ-83: 行動可能な者が並び順に選ぶ。4人目からは、戦えない理由を示す', () => {
  const game = fighting([orcs(true, 'Ok')], 5)
  const sleepy = {
    ...game,
    roster: game.roster.map((c) => (c.id === 2 ? { ...c, status: 'Asleep' as const } : c)),
  }
  expect(commanders(sleepy).map(({ id }) => id)).toEqual([1, 3, 4, 5])
  const canFight = commanders(game).map((c) => actionItems(game, c, tables)[0]?.disabled === undefined)
  expect(canFight).toEqual([true, true, true, false, false])
})
test('REQ-195: 届かないグループと、弾がなくて使えない弓は、理由を示す', () => {
  const game = fighting([1, 2, 3].map(() => orcs(true, 'Ok')))
  const [wielder] = commanders(game)
  if (!wielder) throw new Error('行動できる者がいない')
  expect(aimItems(game, wielder, tables).map(({ key, disabled }) => [key, disabled !== undefined])).toEqual([
    ['1', false],
    ['2', false],
    ['3', true],
  ])
  const item = { id: 2000, definitionId: 'long-bow', quantity: 1, curseKnown: false }
  const archer = { ...wielder, inventory: [{ item, equipped: true }] }
  expect(actionItems(game, archer, tables)[0]?.disabled).toContain('石弓には太矢')
})
test('確認の一覧に、狙うグループの番号を示す', () => {
  const orders = [
    { character: 1, action: { type: 'Fight' as const, target: { monsterParty: 101, group: 1 } } },
    { character: 2, action: { type: 'Defend' as const } },
  ]
  const game = fighting([orcs(true, 'Ok'), orcs(true, 'Ok')], 2)
  expect(orderLines(game, orders, tables)).toEqual(['魔法使いティム: 戦う → 2', '2人目: 防御'])
})
test('REQ-131: 「やめる」を先頭に置く。入れ替われなければ、理由を示す', () => {
  expect(friendlyItems(() => null).map(({ command, disabled }) => [command.type, disabled])).toEqual([
    ['LeaveFriendly', undefined],
    ['PassFriendly', undefined],
    ['FightFriendly', undefined],
  ])
  const narrow = friendlyItems((command) => (command.type === 'PassFriendly' ? 'NoRoom' : null))
  expect(narrow[1]?.disabled).toContain('狭くて')
})
test('REQ-132: 攻撃の結果も、正体が分からなければ不確定名で知らせる', () => {
  const foe = { monsterId: 'orc', identified: false }
  const lines = newsOf(
    [
      { type: 'MemberAttacked', character: 1, foe, hits: 2, damage: 7, killed: true },
      { type: 'MonsterAttacked', foe, character: 1, hits: 0, damage: 0 },
    ],
    fighting([orcs(false, 'Ok')]),
    tables,
  )
  expect(lines[0]).toBe(
    `魔法使いティムは${orc?.unidentifiedName}を攻撃した。2回当たって 7 のダメージ。倒した！`,
  )
  expect(lines[1]).toContain('当たらなかった')
})
