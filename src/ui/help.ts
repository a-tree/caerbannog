// 移動画面のコマンドと記号の説明（REQ-50, 51）。目次のあるヘルプは helpPages.ts。記号の正は docs/requirements/glossary.md

interface CommandHelp {
  /** この説明に当たるキー */
  readonly keys: string
  readonly text: string
}
export const COMMANDS: readonly CommandHelp[] = [
  { keys: 'hH', text: '左へ動く（大文字は、何かにぶつかるまで。以下同じ）' },
  { keys: 'jJ', text: '下へ動く' },
  { keys: 'kK', text: '上へ動く' },
  { keys: 'lL', text: '右へ動く' },
  { keys: 'yY', text: '左上へ動く' },
  { keys: 'uU', text: '右上へ動く' },
  { keys: 'bB', text: '左下へ動く' },
  { keys: 'nN', text: '右下へ動く' },
  { keys: 'm', text: '続けて方向を押すと、物を拾わずに動く。Enter なら、動かずに時間だけ進める' },
  { keys: ',', text: '足元の物を拾う' },
  { keys: '>', text: '階段を下りる' },
  { keys: '<', text: '階段を上る。地下1階からは街に戻る' },
  { keys: '.', text: '休憩する。HP が少しずつ回復する' },
  {
    keys: 'c',
    text: 'キャンプに入る。セーブもここでできる。呪文を唱えるか、アイテムを使うと1ターン進み、その間に敵が近づく。隣まで来た敵には襲われ、隊列が乱れたまま、最初のラウンドは何もできない。並びは、戦闘が終わると元に戻る',
  },
  { keys: 's', text: '周囲の罠と隠しドアを探す' },
  { keys: '^', text: '続けて方向を押すと、隣の見つけた罠を解除する。. なら足元の罠' },
  {
    keys: 't',
    text: '装備している弓か石弓で撃つか、装備している短刀・ダーツ・手裏剣などを投げる。使う者を選んでから方向を押す。Enter なら、何もせずに時間だけ進める',
  },
  {
    keys: 'z',
    text: '離れた敵に攻撃などの呪文を唱えるか、DESTO で離れたドアの鍵を開けるか、CALFO で離れた宝箱の罠を見破る。唱える者と呪文を選んでから方向を押す。Enter なら、唱えずに時間だけ進める',
  },
  {
    keys: 'a',
    text: '離れた敵に巻物や杖などの品を使う。使う者と品を選んでから方向を押す。Enter なら、使わずに時間だけ進める',
  },
  {
    keys: 'w',
    text: '武器を持ち替える。替える者と武器を選ぶ。素手にもなれる。1人につき1ターンかかり、敵に見られていてもできる',
  },
  { keys: '?', text: '続けて押した文字の、コマンドを説明する。* なら全てを示す' },
  { keys: '/', text: '続けて押した文字の、画面での意味を答える' },
]

export const SYMBOLS: readonly { readonly symbols: string; readonly text: string }[] = [
  { symbols: '@', text: '君たちのパーティ' },
  { symbols: '.', text: '床' },
  { symbols: '-|', text: '壁' },
  { symbols: '+', text: 'ドア' },
  { symbols: '#', text: '道' },
  { symbols: '>', text: '下り階段' },
  { symbols: '<', text: '上り階段' },
  { symbols: '~', text: 'エレベーター' },
  { symbols: '^', text: '罠' },
  { symbols: '$', text: '宝箱' },
  { symbols: ')', text: '武器か弾' },
  { symbols: ']', text: '鎧' },
  { symbols: '%', text: 'その他のアイテム' },
  { symbols: '"', text: 'キーアイテムか、依頼で集める品' },
  { symbols: '?', text: '一度だけ起きるイベントか、目的の場所' },
  { symbols: '!', text: '何度も起きるイベント' },
  { symbols: '_', text: '設置した目印' },
  { symbols: ' ', text: '暗闇か、まだ見ていない所' },
]
const MONSTER = 'モンスターのパーティである'

export function describeCommand(key: string): string {
  const found = COMMANDS.find(({ keys }) => keys.includes(key))
  return `${key}: ${found ? found.text : '知らないコマンドである'}`
}

/** モンスターの編成は明かさない（REQ-51） */
export function describeSymbol(key: string): string {
  if (/^[a-z]$/i.test(key)) return `${key}: ${MONSTER}`
  const found = symbolText(key)
  return found === undefined ? `${key}: 知らない記号である` : `${key === ' ' ? '空白' : key}: ${found}`
}
export const symbolText = (symbol: string): string | undefined =>
  SYMBOLS.find(({ symbols }) => symbols.includes(symbol))?.text
