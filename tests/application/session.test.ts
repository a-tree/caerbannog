import { describe, expect, test, vi } from 'vitest'
import { createSession, type ParsedSave, type Ports, type SaveSource } from '../../src/application/session.ts'
import type { Game } from '../../src/domain/game.ts'
import { initialStock } from '../../src/domain/shop.ts'
import type { Command } from '../../src/domain/turn.ts'
import type { SaveData } from '../../src/generated/save-data.ts'
import { gameIn, MODES, rules, tables } from '../domain/games.ts'
import { walkIn } from '../domain/walks.ts'
import { sampleSave as savedGame } from '../schema/sample.ts'

/** 見本に、今の版の在庫を全て入れたもの */
function sampleSave(): SaveData {
  const save = savedGame()
  save.game.shopStock = initialStock(tables).map((row) => ({ ...row }))
  return save
}
const ACCEPTED = { type: 'Accepted' }
const SOURCE: SaveSource = { size: 1, text: () => Promise.resolve('') }
const parsed = (save: SaveData): ParsedSave => ({ type: 'Parsed', save })

function start(overrides: Partial<Ports> = {}, game: Game | null = null) {
  const downloaded: unknown[] = []
  const session = createSession(
    {
      newRngState: () => [1, 2, 3, 4],
      download: (save) => downloaded.push(save),
      parse: () => Promise.resolve(parsed(sampleSave())),
      ...overrides,
    },
    { rules, tables },
    game,
  )
  return { session, downloaded }
}
/** 眠った仲間がいるデータ。turn ごとに、目覚める抽選が起きる */
function withSleeper(): SaveData {
  const save = sampleSave()
  const [hero] = save.game.roster
  if (!hero) throw new Error('見本に名簿がない')
  save.game.roster.push({ ...hero, id: 2, name: '眠り役', status: 'Asleep', inventory: [] })
  save.game.party.members.push(2)
  return save
}
/** 見本を読み込んだ（Camp の）セッション */
async function startInCamp(overrides: Partial<Ports> = {}, save = sampleSave()) {
  const started = start({ parse: () => Promise.resolve(parsed(save)), ...overrides })
  expect(await started.session.load(SOURCE, { confirmed: false })).toEqual(ACCEPTED)
  return started
}

describe('REQ-165, REQ-116: 始め方', () => {
  test('開いた直後はゲームがなく、操作もセーブもできない', () => {
    const { session, downloaded } = start()
    expect(session.getState().game).toBeNull()
    expect(session.dispatch({ type: 'Wait' })).toEqual({ type: 'Rejected', reason: 'WrongMode' })
    expect(session.save()).toEqual({ type: 'Rejected', reason: 'WrongMode' })
    expect(downloaded).toEqual([])
  })

  test('ゲームがなければ、確認なしで始められる', () => {
    const { session } = start()
    expect(session.newGame({ confirmed: false })).toEqual(ACCEPTED)
    expect(session.getState().game).toMatchObject({
      ...{ mode: 'Town', turn: 0, rngState: [1, 2, 3, 4], roster: [] },
      ...{ scenario: null, commissionBoard: [], guildTrust: { reports: 0 } },
    })
  })

  test.each(MODES)('進行中（%s）は、確認するまで上書きしない', async (mode) => {
    const parse = vi.fn(() => Promise.resolve(parsed(sampleSave())))
    const { session } = start({ parse }, gameIn(mode))
    const before = session.getState()
    const listener = vi.fn()
    session.subscribe(listener)

    const needs = { type: 'Rejected', reason: 'NeedsConfirmation' }
    expect(session.newGame({ confirmed: false })).toEqual(needs)
    expect(await session.load(SOURCE, { confirmed: false })).toEqual(needs)
    expect(parse).not.toHaveBeenCalled()
    expect(session.getState()).toBe(before)
    expect(listener).not.toHaveBeenCalled()

    expect(await session.load(SOURCE, { confirmed: true })).toEqual(ACCEPTED)
    expect(session.getState().game).toMatchObject({ mode: 'Camp', turn: 12 })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(session.newGame({ confirmed: true })).toEqual(ACCEPTED)
    expect(session.getState().game).toMatchObject({ mode: 'Town', turn: 0 })
    expect(listener).toHaveBeenCalledTimes(2)
  })
})

describe('REQ-05, REQ-07: 操作の処理', () => {
  test('1つの操作で turn は 1 だけ進み、終わったときには入力待ちに戻っている', async () => {
    const { session } = await startInCamp()
    session.dispatch({ type: 'LeaveCamp' })
    const listener = vi.fn()
    session.subscribe(listener)
    for (const turn of [13, 14, 15]) {
      expect(session.dispatch({ type: 'Wait' })).toEqual(ACCEPTED)
      expect(session.getState().game).toMatchObject({ turn, phase: { kind: 'Input' } })
    }
    // 途中の状態は知らせない
    expect(listener).toHaveBeenCalledTimes(3)
  })

  test('REQ-06: 拒否したら、状態は同じ値のままで、変化も知らせない', async () => {
    const { session } = await startInCamp()
    const before = session.getState()
    const listener = vi.fn()
    session.subscribe(listener)
    expect(session.dispatch({ type: 'Wait' })).toEqual({ type: 'Rejected', reason: 'WrongMode' })
    expect(session.getState()).toBe(before)
    expect(listener).not.toHaveBeenCalled()
  })

  test('購読をやめると知らせない', async () => {
    const { session } = await startInCamp()
    const listener = vi.fn()
    session.subscribe(listener)()
    session.dispatch({ type: 'LeaveCamp' })
    expect(listener).not.toHaveBeenCalled()
  })

  test('INV-21: 抽選で進んだ乱数の状態を Game に書き戻し、読み込み直して同じ操作をすると同じ結果になる', async () => {
    const save = withSleeper()
    const { session } = await startInCamp({}, save)
    const play = () => {
      session.dispatch({ type: 'LeaveCamp' })
      return Array.from({ length: 10 }, () => {
        session.dispatch({ type: 'Wait' })
        return session.getState()
      })
    }
    const first = play()
    expect(first[0]?.game?.rngState).not.toEqual(save.game.rngState)
    expect(await session.load(SOURCE, { confirmed: true })).toEqual(ACCEPTED)
    expect(play()).toEqual(first)
  })
})

test('途中の処理で起きた出来事も渡し、次の操作の後には残さない', async () => {
  const { session } = await startInCamp({}, withSleeper())
  session.dispatch({ type: 'LeaveCamp' })
  const statusOf = () => session.getState().game?.roster[1]?.status
  let turns = 0
  while (statusOf() === 'Asleep') {
    expect(session.getState().events).toEqual([])
    if (++turns > 200) throw new Error('目覚めない')
    session.dispatch({ type: 'Wait' })
  }
  expect(session.getState().events).toEqual([{ type: 'WokeUp', character: 2 }])
  await session.load(SOURCE, { confirmed: true })
  expect(session.getState().events).toEqual([])
})

describe('REQ-111, REQ-113, REQ-115: セーブ', () => {
  test('Camp でセーブすると、読み込んだものと同じ内容を渡し、状態は変わらない', async () => {
    const { session, downloaded } = await startInCamp()
    const before = session.getState()
    expect(session.save()).toEqual(ACCEPTED)
    expect(downloaded).toEqual([sampleSave()])
    expect(session.getState()).toBe(before)
  })

  test('Town でもセーブできる', () => {
    const { session, downloaded } = start()
    session.newGame({ confirmed: false })
    expect(session.save()).toEqual(ACCEPTED)
    expect(downloaded).toHaveLength(1)
  })

  test('Exploration では拒否し、何も渡さない', async () => {
    const { session, downloaded } = await startInCamp()
    session.dispatch({ type: 'LeaveCamp' })
    expect(session.save()).toEqual({ type: 'Rejected', reason: 'WrongMode' })
    expect(downloaded).toEqual([])
  })

  test('ダウンロードに失敗しても状態を保ち、やり直せる', async () => {
    let broken = true
    const download = vi.fn(() => {
      if (broken) throw new Error('失敗')
    })
    const { session } = await startInCamp({ download })
    const before = session.getState()
    expect(session.save()).toEqual({ type: 'Rejected', reason: 'DownloadFailed' })
    expect(session.getState()).toBe(before)
    broken = false
    expect(session.save()).toEqual(ACCEPTED)
  })
})

describe('REQ-254: 設定', () => {
  const chosen = { messageSeconds: null }
  test('初めは1秒。変えてもゲームの状態は変わらず、操作と新しいゲームの後にも残る', async () => {
    const { session } = await startInCamp()
    const { game, settings } = session.getState()
    expect(settings).toEqual({ messageSeconds: 1 })
    expect(session.configure(chosen)).toEqual(ACCEPTED)
    expect(session.getState().game).toBe(game)
    session.dispatch({ type: 'LeaveCamp' })
    expect(session.getState().settings).toEqual(chosen)
    session.newGame({ confirmed: true })
    expect(session.getState().settings).toEqual(chosen)
  })
  test('セーブデータに入り、読み込むとその設定になる', async () => {
    const file = { ...sampleSave(), settings: { messageSeconds: 5 } }
    const { session, downloaded } = await startInCamp({}, file)
    expect(session.getState().settings).toEqual({ messageSeconds: 5 })
    session.configure(chosen)
    session.save()
    expect(downloaded).toEqual([{ ...sampleSave(), settings: chosen }])
    await session.load(SOURCE, { confirmed: true })
    expect(session.getState().settings).toEqual({ messageSeconds: 5 })
  })
})

test('REQ-112: 読み込めない内容になっていたら、ファイルは渡したうえで知らせる', () => {
  const broken = gameIn('Camp', (g) => (g.party.members = [99]))
  const { session, downloaded } = start({}, broken)
  expect(session.save()).toEqual({
    type: 'Accepted',
    violations: [{ rule: 'INV-02', detail: expect.any(String) as string }],
  })
  expect(downloaded).toHaveLength(1)
})

describe('REQ-112, REQ-114: 読み込み', () => {
  test('形状を含めて、保存したときの状態に戻す', async () => {
    const { session } = await startInCamp()
    expect(session.getState().game).toEqual({ ...sampleSave().game, phase: { kind: 'Input' }, combat: null })
  })

  test('形式の検査に落ちたら、内訳を示して今の状態を保つ', async () => {
    let result: ParsedSave = parsed(sampleSave())
    const { session } = await startInCamp({ parse: () => Promise.resolve(result) })
    const before = session.getState()
    result = { type: 'Broken', problem: 'NotJson' }
    expect(await session.load(SOURCE, { confirmed: true })).toEqual({
      type: 'Rejected',
      reason: 'BrokenFile',
      problem: 'NotJson',
    })
    expect(session.getState()).toBe(before)
    expect(session.dispatch({ type: 'LeaveCamp' })).toEqual(ACCEPTED)
  })

  test('形式が正しくても、不変条件を破るデータは拒否する', async () => {
    const save = sampleSave()
    save.game.party.members = [99]
    const { session } = start({ parse: () => Promise.resolve(parsed(save)) })
    expect(await session.load(SOURCE, { confirmed: false })).toEqual({
      type: 'Rejected',
      reason: 'BrokenFile',
      problem: 'RuleViolation',
      violations: [{ rule: 'INV-02', detail: expect.any(String) as string }],
    })
    expect(session.getState().game).toBeNull()
    expect(session.newGame({ confirmed: false })).toEqual(ACCEPTED)
  })

  test('ファイルを読めなかったときも、壊れたファイルとして扱い、やり直せる', async () => {
    let fail = true
    const parse = () => (fail ? Promise.reject(new Error('読めない')) : Promise.resolve(parsed(sampleSave())))
    const { session } = start({ parse })
    expect(await session.load(SOURCE, { confirmed: false })).toMatchObject({ reason: 'BrokenFile' })
    fail = false
    expect(await session.load(SOURCE, { confirmed: false })).toEqual(ACCEPTED)
  })

  test('REQ-07: 読み込みの途中に届いた操作は、どれも受け付けない', async () => {
    let finish: (value: ParsedSave) => void = () => undefined
    let slow = false
    const parse = () =>
      slow ? new Promise<ParsedSave>((resolve) => (finish = resolve)) : Promise.resolve(parsed(sampleSave()))
    const { session, downloaded } = await startInCamp({ parse })
    slow = true
    const before = session.getState()
    const loading = session.load(SOURCE, { confirmed: true })
    const busy = { type: 'Rejected', reason: 'Busy' }
    expect(session.dispatch({ type: 'LeaveCamp' })).toEqual(busy)
    expect(session.newGame({ confirmed: true })).toEqual(busy)
    expect(session.save()).toEqual(busy)
    expect(session.configure({ messageSeconds: 5 })).toEqual(busy)
    expect(await session.load(SOURCE, { confirmed: true })).toEqual(busy)
    expect(session.getState()).toBe(before)
    expect(downloaded).toEqual([])
    finish(parsed(sampleSave()))
    expect(await loading).toEqual(ACCEPTED)
    expect(session.dispatch({ type: 'LeaveCamp' })).toEqual(ACCEPTED)
  })
})

test('REQ-11: 在庫のない古いセーブデータは、最初の在庫で補う。売り切れた品は補わない', async () => {
  const old = sampleSave()
  old.game.shopStock = [{ definitionId: 'halito-scroll', quantity: 0 }]
  const { session } = await startInCamp({}, old)
  const stock = new Map(session.getState().game?.shopStock.map((row) => [row.definitionId, row.quantity]))
  expect(stock.get('halito-scroll')).toBe(0)
  expect(stock.get('long-sword')).toBeNull()
  expect(stock.has('cursed-robe')).toBe(false)
})

describe('REQ-06: check は、操作を試すだけで何も変えない', () => {
  const begin = (name: string): Command => ({
    type: 'StartCreation',
    name,
    race: 'Human',
    alignment: 'Good',
    generation: 'Teens',
  })

  test('できるなら null、できなければ拒否の理由を返す', () => {
    const { session } = start({}, gameIn('Town'))
    const before = session.getState()
    const listener = vi.fn()
    session.subscribe(listener)
    // 抽選が起きる操作でも、乱数の状態を含めて変わらない
    expect(session.check(begin('勇者'))).toBeNull()
    expect(session.check(begin(''))).toBe('InvalidName')
    expect(session.getState()).toBe(before)
    expect(listener).not.toHaveBeenCalled()
  })
  test('ゲームがなければ WrongMode', () => {
    expect(start().session.check(begin('勇者'))).toBe('WrongMode')
  })
})

test('できるかを調べるだけなら、街に戻る操作でも、形状を作り直さない', () => {
  // 作り直そうとすると例外になる規則
  const impossible = { ...rules, generation: { ...rules.generation, maxConditions: rules.floor.minCount } }
  const { game } = walkIn(['------', '|<@.>|', '------'], ({ save, at }) => (save.party.position = at('<')))
  const session = createSession(
    {
      newRngState: () => [1, 2, 3, 4],
      download: () => undefined,
      parse: () => Promise.reject(new Error('使わない')),
    },
    { rules: impossible, tables },
    game,
  )
  const goHome: Command = { type: 'UseStairs', direction: 'Up' }
  expect(session.check(goHome)).toBeNull()
  expect(session.getState().game).toBe(game)
  expect(() => session.dispatch(goHome)).toThrow('maxConditions')
})
