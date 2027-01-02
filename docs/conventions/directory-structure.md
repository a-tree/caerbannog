# ディレクトリ構成

ディレクトリは必要になった時点で作成する（空のディレクトリを先回りして作らない）。
雛形として残すもの・初期化するものの区別は [template.md](../template.md)。

```text
project-root/
├── .claude/
│   ├── settings.json           # 禁止事項の設定・hook の登録。人間だけが変更する
│   ├── settings.local.json     # 個人用設定。.gitignore 対象
│   ├── hooks/                  # hook（削除系コマンドの禁止など）
│   ├── rules/                  # 特定パスでだけ効かせるルール
│   ├── skills/
│   └── agents/                 # サブエージェント（仕様化・モデル化・レビュー）
├── docs/
│   ├── project.md              # プロジェクト設定（毎回読み込む）
│   ├── request.md              # 実現したいこと（毎回読み込む）
│   ├── handoff.md              # 引き継ぎ（毎回読み込む）
│   ├── MEMORY.md               # 記憶の索引（毎回読み込む）
│   ├── template.md             # 雛形の使い方
│   ├── notes/                  # 他に置き場の無い、覚えておくべき事実（1事実1ファイル）
│   ├── conventions/            # 作業ルール
│   ├── process/                # 進め方
│   ├── tasks/                  # タスク（GitHub を使わない場合）
│   ├── requirements/           # 人間＋AIで作る中間仕様
│   │   ├── glossary.md         # ユビキタス言語（用語集）
│   │   ├── invariants.md       # 不変条件 (INV-01〜)
│   │   └── requirements.md     # EARS 記法 ＋ DbC（事前・事後条件）
│   ├── design/                 # アーキテクチャ設計
│   ├── books/                  # ゲームとは独立して読む本。player-guide/ は攻略本。表は task books で作る
│   ├── adr/                    # 設計判断の記録
│   │   └── 0000-template.md
│   └── models/                 # 形式仕様モデル（実行可能）
│       ├── alloy/
│       │   ├── domain.als      # sig・構造上の fact・不変条件の pred
│       │   └── assertions.als  # run / check（すべて expect 付き）
│       └── quint/
│           ├── types.qnt       # 型
│           ├── spec.qnt        # state / action / invariant / observation
│           ├── traces/         # task quint:traces が生成する ITF トレース
│           ├── traces-files/   # 同 quint:traces:files。セーブと拒否に絞ったもの
│           ├── traces-goal/    # 同 quint:traces:goal。目的を果たす場面に絞ったもの
│           ├── traces-combat/  # 同 quint:traces:combat。戦闘に絞ったもの
│           └── traces-escape/  # 同 quint:traces:escape。呪文で抜けることと、現れにくい操作に絞ったもの
├── schema/                     # データのスキーマ（JSON Schema）。task gen の入力。tables/ はデータ表用
├── src/                        # 実装。層の分け方は docs/design/architecture.md
│   ├── domain/                 # ゲームの規則
│   ├── application/            # 入力とゲームの進行
│   ├── infrastructure/         # ファイルの読み書きなど
│   ├── ui/                     # 画面（React）
│   ├── data/                   # データ表 T-01〜T-16 と、調整する数値（rules.json）
│   └── generated/              # .gitignore 対象。task gen の出力
├── tests/
│   ├── domain/ application/ infrastructure/ ui/  # src/ の同じ名前の層のテスト
│   ├── mbt/                    # Quint トレースを使うモデルベーステスト
│   ├── bench/                  # 計算量の測定（task bench:*）
│   ├── schema/                 # スキーマのテスト
│   ├── hooks/                  # .claude/hooks のテスト
│   └── scripts/                # scripts/ のテスト
├── scripts/                    # 雛形の初期化や、本の表を作るなど、Taskfile から呼ぶスクリプト
├── template/init/              # 雛形の初期版（task init が配置する）
├── tmp/                        # .gitignore 対象。メモ・中間成果物・検証結果
├── log/                        # .gitignore 対象。ログ
├── README.md                   # 人間向けの概要
├── CLAUDE.md                   # AI への基本ルールと索引
└── Taskfile.yaml
```

## tmp/ と log/ の掃除

- どちらも定期的に掃除する。タスクを done にするときに、そのタスクで作った不要なものを片付ける
- 掃除は `trash` で行う（`rm` は使わない）
- テストや検証の作業領域（`tmp/test-runs/`、`tmp/traces.*` など）も同じく掃除の対象
