import { describe, expect, test } from 'vitest'
import {
  safePlaces,
  judge,
  judgeDungeon,
  violatesReq124,
  type Edge,
  type Graph,
} from '../../src/domain/judgement.ts'
import type { Dungeon, Position, Scenario } from '../../src/generated/save-data.ts'
import { random, sample } from '../bench/graphs.ts'
import { digPit, draw, floorAt, lock, putEvent, putKeyItem, scenarioWith } from './dungeons.ts'
import { freeze } from './games.ts'

type Edit = (dungeon: Dungeon, at: (mark: string) => Position, scenario: Scenario) => void

/** 地図とシナリオから作った形状を判定する */
function verdict(maps: string[][], scenario: Scenario, edit: Edit = () => undefined) {
  const { dungeon, at } = draw(...maps)
  edit(dungeon, at, scenario)
  return judgeDungeon(freeze(dungeon), freeze(scenario))
}
const plain = scenarioWith({})
const oneCondition = () => scenarioWith({ c1: ['k1'] })

/** 条件つきの扉（x = 3）の手前に品がある、正しい形状 */
const GATE = ['<AB+G>', '------']
const gate: Edit = (dungeon, at) => {
  lock(dungeon, { depth: 1, x: 3, y: 0 }, 'c1')
  putKeyItem(dungeon, at('A'), 'k1')
}

describe('形状とシナリオの判定（REQ-33）', () => {
  test('規則を満たす形状', () => {
    expect(verdict([GATE, ['<.....']], oneCondition(), gate)).toBeNull()
  })

  describe('INV-08, REQ-27: 入口から全ての区画に行ける', () => {
    test('どこからも行けない部屋がある', () => {
      expect(verdict([['<.. ..']], plain)).toBe('INV-08')
    })
    test('街へのワープ地点の先のドアへは行けない', () => {
      expect(verdict([['<.W+B.']], plain)).toBe('INV-08')
    })
    test('施錠ドアと隠しドアは、開けられるものとして通す', () => {
      expect(
        verdict([['<.+..']], plain, (dungeon) => {
          Object.assign(floorAt(dungeon, dungeon.entrance).doors[0] ?? {}, { hidden: true, locked: true })
        }),
      ).toBeNull()
    })
    test('REQ-28: 別の階を通らないと行けない部屋があってもよい', () => {
      const maps = [['<.> A.>'], ['<....<.']]
      expect(
        verdict(maps, plain, (dungeon, at) => {
          // 2つ目の上り階段は、離れた部屋の下り階段と組にする
          const up = floorAt(dungeon, { depth: 2, x: 0, y: 0 }).stairs.find((s) => s.x === 5)
          const down = floorAt(dungeon, at('A')).stairs.find((s) => s.x === 6)
          if (!up || !down) throw new Error('階段がない')
          up.to = { depth: 1, x: 6, y: 0 }
          down.to = { depth: 2, x: 5, y: 0 }
        }),
      ).toBeNull()
    })
    test('落とし穴でしか行けない部屋も、出口があればよい', () => {
      const dig: Edit = (dungeon, at) => {
        digPit(dungeon, at('P'), at('B'))
      }
      expect(
        verdict(
          [
            ['<P>', '...'],
            ['<. BW', '     '],
          ],
          plain,
          dig,
        ),
      ).toBeNull()
      expect(
        verdict(
          [
            ['<P>', '...'],
            ['<. B.', '     '],
          ],
          plain,
          dig,
        ),
      ).toBe('INV-24')
    })
    test('解除済みの落とし穴も、判定ではあるものとして扱う', () => {
      expect(
        verdict(
          [
            ['<P>', '...'],
            ['<. BW', '     '],
          ],
          plain,
          (dungeon, at) => {
            digPit(dungeon, at('P'), at('B'))
            const trap = floorAt(dungeon, at('P')).traps[0]
            if (trap) trap.state = 'Disarmed'
          },
        ),
      ).toBeNull()
    })
  })

  describe('INV-09, REQ-29: 条件を順に達成できる', () => {
    test('必要な品が、その条件の先にある', () => {
      expect(
        verdict([GATE, ['<.....']], oneCondition(), (dungeon, at) => {
          lock(dungeon, { depth: 1, x: 3, y: 0 }, 'c1')
          putKeyItem(dungeon, at('G'), 'k1')
        }),
      ).toBe('INV-09')
    })
    test.each(['Held', 'Used'] as const)('品を手に入れた後（%s）なら、置き場所がなくてもよい', (state) => {
      expect(
        verdict([GATE, ['<.....']], oneCondition(), (dungeon, _at, scenario) => {
          lock(dungeon, { depth: 1, x: 3, y: 0 }, 'c1')
          Object.assign(scenario.keyItems[0] ?? {}, { state })
        }),
      ).toBeNull()
    })
    test('互いの先に、相手の条件の品がある', () => {
      const scenario = scenarioWith({ c1: ['k1'], c2: ['k2'] })
      expect(
        verdict([['A+<+B']], scenario, (dungeon, at) => {
          lock(dungeon, { depth: 1, x: 1, y: 0 }, 'c1')
          lock(dungeon, { depth: 1, x: 3, y: 0 }, 'c2')
          putKeyItem(dungeon, at('A'), 'k2')
          putKeyItem(dungeon, at('B'), 'k1')
        }),
      ).toBe('INV-09')
    })
    test('イベントA が与える品は、そのイベントの場所で手に入る', () => {
      const scenario = () => scenarioWith({ c1: ['k1'] }, { grants: { e1: ['k1'] } })
      const put =
        (mark: string): Edit =>
        (dungeon, at) => {
          lock(dungeon, { depth: 1, x: 3, y: 0 }, 'c1')
          putEvent(dungeon, at(mark), 'e1')
        }
      expect(verdict([GATE, ['<.....']], scenario(), put('A'))).toBeNull()
      expect(verdict([GATE, ['<.....']], scenario(), put('G'))).toBe('INV-09')
    })
    test('品とイベントの両方が要る条件', () => {
      const put =
        (event: string): Edit =>
        (dungeon, at) => {
          gate(dungeon, at, plain)
          putEvent(dungeon, at(event), 'e1')
        }
      const scenario = () => scenarioWith({ c1: ['k1', 'e1'] })
      expect(verdict([GATE, ['<.....']], scenario(), put('B'))).toBeNull()
      expect(verdict([GATE, ['<.....']], scenario(), put('G'))).toBe('INV-09')
    })
  })

  test('INV-10: 目的に必要な品の場所に行けなければ、INV-08 で不合格になる', () => {
    const scenario = () => scenarioWith({}, { goal: ['k1'] })
    const put: Edit = (dungeon, at) => {
      putKeyItem(dungeon, at('A'), 'k1')
    }
    expect(verdict([['<AG']], scenario(), put)).toBeNull()
    expect(verdict([['<G A']], scenario(), put)).toBe('INV-08')
  })

  describe('INV-24: 着けるどの場所からも、生きて街に戻れる', () => {
    test('上り階段が、降りた所と違う、閉じた部屋に出る', () => {
      expect(
        verdict([['A<>+>'], ['..<..']], oneCondition(), (dungeon, at) => {
          lock(dungeon, { depth: 1, x: 3, y: 0 }, 'c1')
          putKeyItem(dungeon, at('A'), 'k1')
          const up = floorAt(dungeon, { depth: 2, x: 0, y: 0 }).stairs[0]
          if (up) up.to = { depth: 1, x: 4, y: 0 }
        }),
      ).toBe('INV-24')
    })
    test('街へ出る階段に、別の部屋の品が要る条件が付いていても、先に取れるなら戻れる', () => {
      // 品を拾わずにいても、取りに行けば出られる
      expect(
        verdict([['<.A']], oneCondition(), (dungeon, at) => {
          lock(dungeon, dungeon.entrance, 'c1')
          putKeyItem(dungeon, at('A'), 'k1')
        }),
      ).toBeNull()
    })
  })

  describe('落とし穴のマスは、解除しないと通り抜けられない', () => {
    test('INV-08: 穴を通らないと行けない部屋がある', () => {
      const dig: Edit = (dungeon, at) => {
        digPit(dungeon, at('P'), { ...at('B'), x: 0 })
      }
      // 右の部屋 A へ行くには、穴のマスを通るしかない
      expect(verdict([['<PA'], ['B.W']], plain, dig)).toBe('INV-08')
      expect(
        verdict(
          [
            ['<PA', '...'],
            ['B.W', '   '],
          ],
          plain,
          dig,
        ),
      ).toBeNull()
    })
    test('INV-24: 穴の先に着けても、穴を通らないと戻れない', () => {
      const dig: Edit = (dungeon, at) => {
        digPit(dungeon, at('P'), at('B'))
      }
      expect(verdict([['<P>'], ['B.<']], plain, dig)).toBe('INV-24')
    })
  })

  test('INV-24: 品を拾った後にだけ行ける所で、閉じ込められる', () => {
    expect(
      verdict([['<K+P'], ['B.  ']], oneCondition(), (dungeon, at) => {
        lock(dungeon, { depth: 1, x: 2, y: 0 }, 'c1')
        putKeyItem(dungeon, at('K'), 'k1')
        digPit(dungeon, at('P'), at('B'))
      }),
    ).toBe('INV-24')
  })

  test('INV-09: 発生済みのイベントは、置かれていなくても条件を満たす', () => {
    const scenario = scenarioWith({ c1: ['e1'] })
    for (const event of scenario.events) event.occurred = true
    expect(
      verdict([GATE, ['<.....']], scenario, (dungeon) => {
        lock(dungeon, { depth: 1, x: 3, y: 0 }, 'c1')
      }),
    ).toBeNull()
  })

  test('条件は、ドアから出るときには要らない', () => {
    const { dungeon, at } = draw(['<A+'])
    lock(dungeon, { depth: 1, x: 2, y: 0 }, 'c1')
    putKeyItem(dungeon, at('A'), 'k1')
    expect(safePlaces(dungeon, oneCondition())({ depth: 1, x: 2, y: 0 })).toBe(true)
  })

  describe('REQ-123: 上り階段の条件は、その階の中で満たせる', () => {
    const maps = [['<A>'], ['<B.']]
    const put =
      (mark: string): Edit =>
      (dungeon, at) => {
        lock(dungeon, { depth: 2, x: 0, y: 0 }, 'c1')
        putKeyItem(dungeon, at(mark), 'k1')
      }
    test('同じ階に品がある', () => {
      expect(verdict(maps, oneCondition(), put('B'))).toBeNull()
    })
    test('ほかの道で戻れても、別の階の品を必要とする条件は付けられない', () => {
      expect(verdict([['<A>'], ['<BW']], oneCondition(), put('A'))).toBe('REQ-123')
    })
  })

  describe('REQ-124: 条件を、落とし穴やエレベーターで飛び越えられない', () => {
    // 下り階段に条件があり、その手前から2階へ行けてしまう
    const maps = [
      ['<A.>', '  P '],
      ['<.G.', '    '],
    ]
    const locked: Edit = (dungeon, at) => {
      lock(dungeon, { depth: 1, x: 3, y: 0 }, 'c1')
      putKeyItem(dungeon, at('A'), 'k1')
    }
    test('落とし穴', () => {
      expect(
        verdict(maps, oneCondition(), (dungeon, at, scenario) => {
          locked(dungeon, at, scenario)
          digPit(dungeon, at('P'), at('G'))
        }),
      ).toBe('REQ-124')
    })
    const ride =
      (conditionId: string | null): Edit =>
      (dungeon, at, scenario) => {
        locked(dungeon, at, scenario)
        dungeon.elevators.push({
          stops: [
            { position: at('P'), conditionId: null },
            { position: at('G'), conditionId },
          ],
        })
      }
    test('エレベーター', () => {
      expect(verdict(maps, oneCondition(), ride(null))).toBe('REQ-124')
    })
    test('エレベーターの行き先に同じ条件が付いていればよい', () => {
      expect(verdict(maps, oneCondition(), ride('c1'))).toBeNull()
    })
    test('品が揃っていれば、飛び越えたことにならない', () => {
      expect(
        verdict(maps, oneCondition(), (dungeon, at, scenario) => {
          lock(dungeon, { depth: 1, x: 3, y: 0 }, 'c1')
          digPit(dungeon, at('P'), at('G'))
          Object.assign(scenario.keyItems[0] ?? {}, { state: 'Held' })
        }),
      ).toBeNull()
    })
  })

  test('REQ-157: どの階にも、安全な帰還手段が要る', () => {
    const ride: Edit = (dungeon, at) => {
      dungeon.elevators.push({ stops: ['A', 'B'].map((mark) => ({ position: at(mark), conditionId: null })) })
    }
    expect(verdict([['<A'], ['.B']], plain, ride)).toBe('REQ-157')
    expect(verdict([['<A'], ['.BW']], plain, ride)).toBeNull()
  })
})

describe('REQ-163: 呪文と転移の罠の行き先は、その先でも閉じ込められない場所', () => {
  // 1階の A からはワープ地点 W で戻れるが、穴に落ちた先 B からは、条件つきの扉を通らないと出られない
  const { dungeon, at } = draw(['<.K+A.>W', '     P  '], ['<..+B...', '        '])
  const scenario = oneCondition()
  lock(dungeon, { depth: 1, x: 3, y: 0 }, 'c1')
  lock(dungeon, { depth: 2, x: 3, y: 0 }, 'c1')
  putKeyItem(dungeon, at('K'), 'k1')
  digPit(dungeon, at('P'), at('B'))
  const safe = (position: Position, state: 'NotFound' | 'Held' = 'NotFound') =>
    safePlaces(dungeon, {
      ...scenario,
      keyItems: scenario.keyItems.map((item) => ({ ...item, state })),
    })(position)

  test('形状そのものは規則を満たす', () => {
    expect(judgeDungeon(dungeon, scenario)).toBeNull()
  })
  test('入口は安全', () => {
    expect(safe(dungeon.entrance)).toBe(true)
  })
  test('戻れない場所も、そこへ進めてしまう場所も選べない', () => {
    expect(safe(at('B'))).toBe(false)
    expect(safe(at('A'))).toBe(false)
  })
  test('品を手に入れた後なら、どちらも安全になる', () => {
    expect(safe(at('A'), 'Held')).toBe(true)
    expect(safe(at('B'), 'Held')).toBe(true)
  })
  test('街へのワープ地点は常に安全', () => {
    const closed = draw(['<. .W.'])
    expect(safePlaces(closed.dungeon, plain)(closed.at('W'))).toBe(true)
  })
})

// --- ここから下は、区画のグラフを直接作る ---

const TOWN = 4
const door = (a: number, b: number, condition: number | null = null): Edge[] => [
  { from: a, to: b, condition, kind: 'Walk' },
  { from: b, to: a, condition, kind: 'Walk' },
]
const link = (kind: Edge['kind'], from: number, to: number, condition: number | null = null): Edge => ({
  ...{ from, to, condition, kind },
})
/** 2階建て。0,1 が1階、2,3 が2階、4 が街。条件 0 の付いた階段が 1 → 2、上りは 2 → 1。要素 0 は 1 にある */
function graph(change: Partial<Graph> = {}): Graph {
  return {
    nodes: 5,
    depthOf: [1, 1, 2, 2, 0],
    town: TOWN,
    entrance: 0,
    edges: [...door(0, 1), ...door(2, 3), link('Down', 1, 2, 0), link('Up', 2, 1), link('Up', 0, TOWN)],
    pits: new Set(),
    needs: [1],
    siteOf: [1],
    warps: [],
    ...change,
  }
}

describe('グラフの判定', () => {
  test.each<[string, Partial<Graph>, string | null]>([
    ['規則を満たす', {}, null],
    [
      '帰還手段のない階がある（エレベーターでだけ戻れる）',
      {
        edges: [
          ...door(0, 1),
          ...door(2, 3),
          link('Down', 1, 2, 0),
          link('Elevator', 2, 1),
          link('Up', 0, TOWN),
        ],
      },
      'REQ-157',
    ],
    [
      '必要な品が同じ、別の条件を飛び越える',
      {
        needs: [1, 1],
        siteOf: [0],
        edges: [
          ...door(0, 1, 1),
          ...door(2, 3),
          link('Down', 0, 2, 0),
          link('Up', 2, 0),
          link('Pitfall', 1, 2),
          link('Up', 0, TOWN),
        ],
      },
      'REQ-124',
    ],
  ])('%s', (_, change, expected) => {
    expect(judge(graph(change))).toBe(expected)
  })

  test('REQ-157: 呪文で飛んだ先で、LOKTOFEIT の行き先がなくなる（assertions.als の needs_req157AfterSpells）', () => {
    // 1階 a=0（品）, b=1, w=2。2階 d=3, u=4。街 5
    const [a, b, w, d, u, town] = [0, 1, 2, 3, 4, 5]
    const edges = [
      ...door(a, b, 0),
      ...door(a, w, 0),
      link('Pitfall', b, d),
      // モデルと違い、落とし穴は帰り道に数えない（ADR 0005）。b に飛べるように、街へのワープ地点を足す
      link('TownWarp', b, town),
      link('Down', w, u),
      link('Up', u, w),
      link('Elevator', a, d, 0),
      link('Elevator', d, a),
      link('Up', a, town),
    ]
    const shape = { nodes: 6, depthOf: [1, 1, 1, 2, 2, 0], town, entrance: a, edges, needs: [1], siteOf: [a] }
    expect(judge({ ...shape, pits: new Set(), warps: [] })).toBe('REQ-157')
  })

  test('INV-24: 唯一の出口が落とし穴なら、解除すると戻れないので不合格', () => {
    // 1階 0 → 2階 1（落とし穴） → 3階 2（落とし穴） → 2階 3 → 1階 0（上り階段）
    const change = {
      depthOf: [1, 2, 3, 2, 0],
      needs: [],
      siteOf: [],
      edges: [
        link('Pitfall', 0, 1),
        link('Pitfall', 1, 2),
        link('Up', 2, 3),
        link('Up', 3, 0),
        link('Up', 0, TOWN),
      ],
    }
    expect(judge(graph(change))).toBe('INV-24')
    expect(judge(graph({ ...change, edges: [...change.edges, link('Up', 1, 0)] }))).toBeNull()
  })

  test('REQ-124: domain.als の定義を書き写した計算と、乱数で作った形状で一致する', () => {
    let violations = 0
    for (let seed = 1; seed <= 20000; seed++) {
      const g = randomGraph(seed)
      const expected = naiveReq124(g)
      if (expected) violations++
      expect(violatesReq124(g), `seed ${seed}`).toBe(expected)
    }
    // 片方の結果ばかりでは、比べたことにならない
    expect(violations).toBeGreaterThan(1000)
    expect(violations).toBeLessThan(19000)
  })

  test('REQ-157: シナリオのワープ先へ飛んだときも、その階に安全な帰還手段が要る', () => {
    // 1階 0（品）と 3、2階 1 と 2。2階の上り階段 2 → 3 からは、品がないと入口に戻れない
    const change = {
      depthOf: [1, 2, 2, 1, 0],
      siteOf: [0],
      edges: [
        link('Elevator', 0, 1, 0),
        link('Elevator', 1, 0),
        ...door(0, 3, 0),
        link('Down', 3, 2),
        link('Up', 2, 3),
        link('Up', 0, TOWN),
      ],
    }
    expect(judge(graph(change))).toBeNull()
    expect(judge(graph({ ...change, warps: [1] }))).toBe('REQ-157')
  })

  test('REQ-157: 前に置いた目印へ飛んだときも、その階に安全な帰還手段が要る', () => {
    // 1階 a, y、2階 v, r、3階 k（品）, t。品を取ると、r からは出口のない t に行けてしまう
    const [a, v, y, k, r, t, town] = [0, 1, 2, 3, 4, 5, 6]
    const edges = [
      link('Up', a, town),
      link('Pitfall', a, v),
      link('Elevator', v, y),
      link('Up', y, town),
      link('Pitfall', v, k),
      link('TownWarp', k, town),
      link('Down', a, r),
      link('Up', r, a),
      link('Elevator', r, t, 0),
    ]
    const shape = graph({ nodes: 7, depthOf: [1, 2, 1, 3, 2, 3, 0], town, entrance: a, siteOf: [k], edges })
    // 品を取った後に、v に置いた目印へ飛ぶと、2階の帰還手段は r だけになる
    expect(judge(shape)).toBe('REQ-157')
  })

  test('REQ-157: 着けないと計算された階にも、帰還手段が要る', () => {
    // 1階 0、2階 1（品とワープ地点）と 2、3階 3。品を取ると街に戻るしかなく、3階へは行かない
    const edges = [
      link('Up', 0, TOWN),
      link('Pitfall', 0, 1),
      link('TownWarp', 1, TOWN),
      link('Down', 0, 2, 0),
      link('Up', 2, 0),
      link('Pitfall', 2, 3),
    ]
    const change = { depthOf: [1, 2, 2, 3, 0], siteOf: [1] }
    expect(judge(graph({ ...change, edges }))).toBe('REQ-157')
    expect(judge(graph({ ...change, edges: [...edges, link('TownWarp', 3, TOWN)] }))).toBeNull()
  })

  test('INV-24, REQ-157: 定義どおりに状態を数え上げた計算と、乱数で作った形状で一致する', () => {
    const counts = new Map<string | null, number>()
    for (let seed = 1; seed <= 40000; seed++) {
      const g = { ...randomGraph(seed, 2 + (seed % 2)), warps: [seed % 4] }
      const actual = judge(g)
      if (actual === 'INV-08' || actual === 'INV-09' || actual === 'REQ-123') continue
      const expected = naiveSafety(g)
      expect(actual === 'REQ-124' ? null : actual, `seed ${seed}`).toBe(expected)
      counts.set(expected, (counts.get(expected) ?? 0) + 1)
    }
    for (const rule of ['INV-24', 'REQ-157', null]) expect(counts.get(rule), String(rule)).toBeGreaterThan(50)
  })

  test('単純な形状は、シナリオの途中の状態からでも必ず合格する', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const options = {
        floors: 5,
        areasPerFloor: 9,
        elements: 6,
        conditions: 3,
        simple: true,
        owned: seed % 64,
      }
      expect(judge(sample({ ...options, layout: 'stairs', seed })), `stairs ${seed}`).toBeNull()
      expect(judge(sample({ ...options, layout: 'doors', seed })), `doors ${seed}`).toBeNull()
    }
  })
})

function randomGraph(seed: number, floors = 1): Graph {
  const rnd = random(seed)
  const pick = (k: number): number => Math.floor(rnd() * k)
  const areas = 4 + pick(5)
  const conditions = 1 + pick(3)
  const elements = 1 + pick(3)
  const kinds = ['Walk', 'Walk', 'Down', 'Up', 'Pitfall', 'Elevator'] as const
  const edges = Array.from({ length: areas + pick(areas) }, () => {
    const kind = kinds[pick(kinds.length)] ?? 'Walk'
    const condition = kind !== 'Pitfall' && rnd() < 0.4 ? pick(conditions) : null
    const [a, b] = [pick(areas), pick(areas)]
    return kind === 'Walk' ? door(a, b, condition) : [link(kind, a, b, condition)]
  }).flat()
  return graph({
    nodes: areas + 1,
    depthOf: [...Array.from({ length: areas }, (_, v) => (v % floors) + 1), 0],
    town: areas,
    edges: [...edges, link('Up', 0, areas)],
    // 0 は、もう揃っている条件
    needs: Array.from({ length: conditions }, () => pick(1 << elements)),
    siteOf: Array.from({ length: elements }, () => pick(areas)),
  })
}

/** domain.als の req124 と walkNeeds を、速さを考えずに書き写したもの */
function naiveReq124(g: Graph): boolean {
  const inside = g.edges.filter((e) => e.to !== g.town)
  const reach = (start: number, edges: Edge[]): Set<number> => {
    const seen = new Set([start])
    for (const v of seen) for (const e of edges) if (e.from === v) seen.add(e.to)
    return seen
  }
  const pending = [...g.needs.keys()].filter((c) => g.needs[c] !== 0)
  const walk = (banned: number[]): Edge[] =>
    inside.filter(
      (e) =>
        ['Walk', 'Down', 'Up'].includes(e.kind) &&
        (e.kind === 'Up' || e.condition === null || !banned.includes(e.condition)),
    )
  for (let bits = 1; bits < 1 << pending.length; bits++) {
    const banned = pending.filter((_, i) => bits & (1 << i))
    let own = 0
    let area = new Set<number>()
    for (let i = 0; i <= g.siteOf.length; i++) {
      const held = own
      area = reach(
        g.entrance,
        inside.filter(
          (e) =>
            e.condition === null ||
            (!banned.includes(e.condition) && ((g.needs[e.condition] ?? 0) & ~held) === 0),
        ),
      )
      g.siteOf.forEach((site, e) => {
        if (area.has(site)) own |= 1 << e
      })
    }
    const fromEntrance = reach(g.entrance, walk(banned))
    for (const a of area) {
      const full = reach(a, walk([]))
      const free = reach(a, walk(banned))
      for (const x of area) if (full.has(x) && !free.has(x) && !fromEntrance.has(x)) return true
    }
  }
  return false
}

/** INV-24 と REQ-157 を、速さを考えずに定義どおり調べる。状態は「集めた要素、いる点」 */
function naiveSafety(g: Graph): 'INV-24' | 'REQ-157' | null {
  type State = readonly [own: number, node: number]
  const key = ([own, node]: State) => own * 100 + node
  const open = (e: Edge, own: number) => e.condition === null || ((g.needs[e.condition] ?? 0) & ~own) === 0
  const picks = ([own, node]: State): State[] =>
    g.siteOf.flatMap((site, e) =>
      site === node && !(own & (1 << e)) ? [[own | (1 << e), node] as const] : [],
    )
  const steps = ([own, node]: State, edges: readonly Edge[]): State[] => [
    ...edges.filter((e) => e.from === node && open(e, own)).map((e) => [own, e.to] as const),
    ...picks([own, node]),
  ]
  const reachable = (from: State, edges: readonly Edge[]): State[] => {
    const seen = new Map([[key(from), from]])
    for (const state of seen.values()) for (const next of steps(state, edges)) seen.set(key(next), next)
    return [...seen.values()]
  }
  const home = g.edges.filter((e) => e.kind !== 'Pitfall')
  const memo = new Map<number, boolean>()
  const remember = (state: State, compute: () => boolean) => {
    const known = memo.get(key(state)) ?? compute()
    memo.set(key(state), known)
    return known
  }
  const isSafeState = (state: State) =>
    remember(state, () =>
      reachable(state, g.edges).every((s) => reachable(s, home).some(([, node]) => node === g.town)),
    )
  if (!isSafeState([0, g.entrance])) return 'INV-24'

  const points = g.edges.filter((e) => e.kind === 'Up' || e.kind === 'TownWarp').map((e) => e.from)
  const nodes = g.depthOf.map((_, node) => node)
  const sameFloor = (a: number, b: number) => g.depthOf[a] === g.depthOf[b]
  if (nodes.some((node) => node !== g.town && !points.some((p) => sameFloor(p, node)))) return 'REQ-157'

  const possible = new Map<number, State>([[key([0, g.entrance]), [0, g.entrance]]])
  const marked = new Map<number, State>()
  for (let size = -1; size < possible.size + marked.size;) {
    size = possible.size + marked.size
    for (const state of [...possible.values()]) {
      const [own, node] = state
      marked.set(key(state), state)
      const spells = nodes
        .filter(
          (to) =>
            (node !== g.town && sameFloor(to, node)) || g.warps.includes(to) || marked.has(key([own, to])),
        )
        .map((to) => [own, to] as const)
        .filter(isSafeState)
      for (const next of [...steps(state, g.edges), ...spells]) possible.set(key(next), next)
      // 品を拾っても、前に置いた目印は残る
      for (const [after] of picks(state)) {
        for (const [before, at] of [...marked.values()])
          if (before === own) marked.set(key([after, at]), [after, at])
      }
    }
  }
  const stuck = [...possible.values()].some(
    ([own, node]) => node !== g.town && !points.some((p) => sameFloor(p, node) && isSafeState([own, p])),
  )
  return stuck ? 'REQ-157' : null
}
