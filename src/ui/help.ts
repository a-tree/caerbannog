// 移動画面のヘルプ（REQ-50, 51）。記号の正は docs/requirements/glossary.md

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
  { keys: 'c', text: 'キャンプに入る。セーブもここでできる' },
  { keys: 's', text: '周囲の罠と隠しドアを探す' },
  { keys: '^', text: '続けて方向を押すと、隣の見つけた罠を解除する。. なら足元の罠' },
  {
    keys: 't',
    text: '装備している弓か石弓で撃つ。撃つ者を選んでから方向を押す。Enter なら、撃たずに時間だけ進める',
  },
  {
    keys: 'z',
    text: '離れた敵に呪文を唱える。唱える者と呪文を選んでから方向を押す。Enter なら、唱えずに時間だけ進める',
  },
  {
    keys: 'a',
    text: '離れた敵に巻物や杖などの品を使う。使う者と品を選んでから方向を押す。Enter なら、使わずに時間だけ進める',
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
  { symbols: '"', text: 'キーアイテム' },
  { symbols: '?', text: '一度だけ起きるイベントか、目的の場所' },
  { symbols: '!', text: '何度も起きるイベント' },
  { symbols: '_', text: '設置した目印' },
  { symbols: ' ', text: '暗闇か、まだ見ていない所' },
]
const MONSTER = 'モンスターのパーティである'

export const HELP_NOTES: readonly string[] = [
  'モンスターのいる方へ動くと戦闘になる（友好的な相手なら、どうするかを選べる）。気づいていない相手なら、不意を突ける。最初のラウンドは相手が動かない',
  '敵に狙われるのは、前列（倒れていない先頭の3人。眠っている者も数える）。ただし、隠れている者は狙われず、見つかった者は後列でも狙われる。並び順はキャンプで変えられる',
  '武器には射程がある。剣は前列から2グループまで。パイクや戦鎚、フレイル、弓なら、後列からも届く。弓には矢、石弓には太矢が要るが、戦闘では減らない',
  'THIEF と NINJA は、戦闘で隠れられる（NINJA の方が上手い）。隠れている間は敵に狙われず、次のラウンドから、どこにでも届く強力なバックスタブができる。襲うか、敵に見つかると、次のラウンドは後列にいても狙われる',
  'FIGHTER は、前列にいれば仲間を1人かばい、そのラウンドの打撃を代わりに受けられる。PRIEST と、レベル4からの BISHOP、レベル9からの LORD は、解呪でアンデッドを消し去れる（経験値は入らない）',
  '毒や麻痺、石化を起こす敵、レベルを下げる敵、首をはねる敵がいる。レベルが下がると、経験値もそのレベルの値になる',
  '息を吐く敵もいる。隠れている者も含めて全員に当たり、吐いた敵が弱っているほど弱い。毒の息や石の息も、ダメージだけで、毒や石化は起こさない。炎なら炎を防ぐ品のように、合う品を持っていれば半分になる',
  '仲間を呼ぶ敵もいる。不利になると逃げ出す敵もいて、逃げた分の経験値は入らない。後ろのグループが、前に出てくることもある',
  '戦闘に勝つと、倒した組がそれぞれ宝箱を残す。途中で逃げると、倒した組の分も手に入らない。1体も倒さないうちに全員に逃げられた組も、何も残さない',
  '離れた敵を撃っても、戦闘にはならない。当たった弾はなくなり、外れた弾は床に落ちるので拾える。当たると、眠っていた者も友好的だった者も、全員が追ってくる。外れれば気づかれない',
  '離れた敵に呪文を唱えても、戦闘にはならない。届く距離は、唱える者のレベルで伸びる。届く所に誰もいなくても MP は減る。当たると、効かなくても、友好的だった者も含めて全員が追ってくる。MAKANITO、LAKANITO、TILTOWAIT は、当たった敵の隣にいる別の組も巻き込む',
  'KATINO で全員を眠らせると、追ってこなくなり、横を通ってやり過ごせる。離れた敵の守りを弱める呪文は、しばらくの間効き、その間に始めた戦闘では終わるまで続く。撃つか、唱えるか、離れた敵に品を使うと、MASOPIC の効果は消える',
  '続く呪文はキャンプで唱える（MILWA のように、戦闘でも唱えられるものもある）。効果はターンが進むと切れ、戦闘のラウンドも1ターンと数える。切れる少し前に、画面の「効果」が「もうすぐ切れます」に変わる。唱え直すと、長さが初めからになる。MILWA は暗闇を照らし、SOPIC は気づかれにくくし、BASOPIC は透明な敵を見せる。CALIFIC、LITOFEIT、MASOPIC、LOMILWA、LATUMAPIC、MAPORFIC は、街に戻るまで続く。ただし MASOPIC は、攻撃するか戦闘に入ると消える',
  '薬や巻物、杖などは、戦闘とキャンプで使える。離れた敵にかける呪文の品なら、移動中にも使える。届く距離は使う者のレベルで伸び、届く所に誰もいなくても壊れることがある。沈黙していても使え、MP は減らない。壊れるものもある。装備する品は、装備していなければ使えない',
  '矢印キーは h j k l、Shift + 矢印キーは H J K L と同じ。メニューのカーソルも h j k l で動く',
  'Esc: 選んでいる途中なら1つ前に戻る。最初ならシステムメニューを開く',
  `a〜z、A〜Z: ${MONSTER}。小文字は少数、大文字は多数で、階が変われば別の編成になる`,
  'モンスターは、見通せる所にいる君たちに気づくと追ってくる。暗闇にいても気づかれる',
  '壁やドアの向こうへ姿を隠し続ければ、モンスターはあきらめる。鍵のかかったドアは、モンスターには通れない',
  '隠しドアを探しても見つからないときは、別の階からしか行けない場所があることを思い出そう',
]

export const NOT_YET = 'まだ作っていません'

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
