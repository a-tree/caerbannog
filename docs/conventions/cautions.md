# 注意すべき点（既知の制約と落とし穴）

この雛形の仕組みが**できないこと**と、使うときに**はまりやすいこと**の一覧。
複数エージェントによるレビュー（2回目、2026-12-18）で実際に試して確かめたものだけを載せている。
直すべき不具合はここに書かず、タスクとして管理する（[memory-and-context.md](memory-and-context.md)）。

## 安全（削除禁止・権限）

ルール本体は [safety.md](safety.md)。

### 仕組みの限界

| 制約 | 意味すること | どう付き合うか |
| --- | --- | --- |
| hook と deny が見るのは **Bash のコマンド文字列だけ** | 削除処理をファイルに書いて実行する（`python3 tmp/x.py`、Taskfile に足して `task x`）、文字列を加工する（`r''m`、base64、`eval`）、他言語の書き方（`node -e`、`ruby -e`）、他コマンドの削除オプション（`rsync --delete`、`tar --remove-files`）はすり抜ける | hook は**誤操作を止めるもの**で、意図的な迂回は防げない。最後に頼れるのは CLAUDE.md の文章ルール |
| settings.json と hook の保護は **Read / Edit / Write などのファイルツールだけ** | Claude は Bash 経由（`sed -i` など）なら settings.json や hook のスクリプトを書き換えられる。ファイルツールでの hook の編集は確認を求めるだけ | settings と hook の変更は人間が確認する、というルールを守らせる。変更履歴は git で確認する |
| プロジェクト外へのアクセス禁止は **ファイルツールだけ** | `cat ../x` や `ls ~` のような Bash 経由の読み取りは止まらない | 文章ルールで禁止している |
| hook の対象は **Bash ツールだけ** | 他のツールや MCP ツールによる削除は止まらない | MCP を追加するときは削除系の操作を持つか確認する |
| 設定の変更は **次のセッションから** 有効 | settings.json を直しても、今のセッションには効かない | 反映後は新しいセッションで動作を確かめる |
| 作業内容が消える git 操作は**確認するだけ**で止めない | 人間が確認で許可すれば実行される。`: > file` のようなリダイレクトでの上書きは確認も求めない | 確認を求められたら、何が消えるかを確かめてから許可する（[safety.md](safety.md)） |

### hook の誤検知（重めに禁止しているため、わざと許容している）

コマンド文字列のどこかに `rm` / `rmdir` / `unlink` / `shred` / `os.remove` / `shutil.rmtree` / `.unlink(` などの語があると止まる。

| 止まる例 | 回避策 |
| --- | --- |
| `git commit -m "rm を禁止"` | メッセージをファイルに書き、`git commit -F tmp/msg.txt` |
| `grep -rn "os.remove" src`、`grep rm`、`git log -S"rmtree"` | Bash の grep ではなく **Grep ツール**を使う |
| heredoc の本文に語を含む（`cat > f <<EOF ... rm ... EOF`） | **Write ツール**でファイルを書く |
| `which rm`、`man rm`、`ls docs/rm`、`docker compose rm` | 必要なら人間に頼む |
| `git rm --cached`、`git clean -n` | 人間に頼む |

`docker run --rm` の `--rm` は止まらない。

### git push

- `git -c k=v push`、git の alias、`sh -c 'git push'` などは deny をすり抜ける
- GitHub を使わないプロジェクトでは、**remote を設定しない**のが最も確実な防止策

## 雛形の初期化（task init）

- `task init` は**破壊的**。前のプロジェクトの成果物（requirements / models / design / schema / src / tasks / ADR など）をゴミ箱に移し、README などを初期版で上書きする
  - 雛形の構造が無い場所・git リポジトリ・端末以外からの実行は拒否するが、**雛形をコピーした直後の git 管理前のディレクトリ**では動く。実行前に `task init GITHUB=... -- --dry-run` で計画を確かめる
  - 移したものは macOS のゴミ箱から戻せる
- 途中のプロジェクトで GitHub を使う／使わないを変えるときは、`task init` ではなく settings.json の git push ルールを人間が直す
- `trash`（macOS 15 以降の `/usr/bin/trash`）が無い環境では動かない

## 形式検証

手順は [formal-verification.md](../process/formal-verification.md)。

### Alloy

- **整数の幅**: `for 4` だと Int は 4bit（-8〜7）で、黙って桁あふれする（`7 + 1 < 0` が成り立つ）。金額や数量を扱うときは `for 4 but 6 Int` のように幅を明示するか、数値を使わず関係で表す
- **結果 JSON の読み方**: `tmp/alloy_out/<名前>.json` では、解（実例・反例）が無いと `solution` キー自体が無い。期待どおりかの判定は task の終了コードで行う。run / check には名前を付ける（無いと `run$1` のような名前になる）
- 結果 JSON は、同じ種類の要素を1つずつしか出さない。反例の全体を読むには、関係を1つの sig に写した一時モデルを `tmp/` に作るか、Alloy の画面を使う
- 結果ファイル名は入力の basename で決まるので、別ディレクトリの同名ファイルは上書きし合う。失敗時（構文エラーなど）は結果ファイルが空になる

### Quint

- **observation（到達性）は明示しないと検査されない**: `task quint:run` は到達しなくても成功する。1つずつ `task quint:run -- --observation=reachXxx` で検査する
  - 複数の `--observation` を並べると「どれか1つに到達すれば成功」になる
  - `--observation` を付けると最初に到達した時点で止まるので、invariant の検査の代わりにはならない
  - `quint verify --search-observations` は到達しなくても警告だけで成功する
- **デッドロック**: 何の action も起きない状態に来ると、`quint run` は素通りし、`quint verify` は `reached a deadlock` で失敗する。業務上の終端状態（完了・取消など）を持つモデルでは、次のどちらかを選ぶ
  - Apalache の設定 `{ "checker": { "no-deadlock": true } }` を `-- --apalache-config=/workspace/<path>.json` で渡す
  - 終端で状態を変えない action を step に加える（MBT のトレースにも現れるので、アダプタ側で扱いを決める）
- **verify の成功の意味**: 「`--max-steps`（既定 10）までに違反なし」でしかない。`quint:run` もサンプル数とステップ数の範囲でしか調べない。報告や ADR には、検査したステップ数とサンプル数を書く
- **`INV` は名前または式を1つ**（例: `INV=inv01`、`INV="x <= 3"`）。複数の名前を並べるときは `task quint:run -- --invariants inv01 inv02`（`INV=a,b` は verify でしか通らない）
- `tmp/quint_out/run.itf.json` は違反が無くても毎回上書きされる。違反かどうかは `#meta.status`（`violation` / `ok`）で見る
- Apalache は、関数の引数に渡した式を、使う回数だけ写す。大きな式は `val` で名前を付けてから渡す。コンテナのメモリーが足りないと `Connection dropped` で落ちる
- 初回の実行では評価器と Apalache のダウンロードが必要（以降は名前付きボリュームにキャッシュされる）

### モデルベーステスト（MBT）

読み方の基本は [model-based-testing.md](../process/model-based-testing.md)。

- `mbt::actionTaken` には**名前の付いた action だけ**が記録される。step の分岐に無名の `all { ... }` を書くと空文字になる。分岐は必ず名前付き action にする
- `mbt::nondetPicks` のキーは **nondet の変数名**で、action の引数名ではない。実行された action が使わなかった値も `Some` で入ることがある。アダプタの対応表に「action ごとに使う nondet 名」を持たせる
- トップレベルの `vars` には `mbt::*` が重複して入ることがある。状態の比較にはモデル変数名を明示して使う
- 同じ SEED でも、トレースファイルは毎回 `#meta`（作成日時）が変わるため git の差分になる。モデルを変えていないのに差分が出たら、`#meta` だけか確認する
- 再現性は quint のバージョンとバックエンドに依存する

## 運用

- 毎セッション読み込まれる4ファイル（project / request / handoff / MEMORY）が大きくなると、コンテキストを圧迫する。handoff には今の状態だけを書き、終わったことはタスクに書く
- CLAUDE.md の禁止事項は要約で、詳細は safety.md にある。要約だけを読んで判断しない
