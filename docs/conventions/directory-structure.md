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
│   ├── adr/                    # 設計判断の記録
│   │   └── 0000-template.md
│   └── models/                 # 形式仕様モデル（実行可能）
│       ├── alloy/
│       │   ├── domain.als      # sig・構造上の fact・不変条件の pred
│       │   └── assertions.als  # run / check（すべて expect 付き）
│       └── quint/
│           ├── types.qnt       # 型
│           ├── spec.qnt        # state / action / invariant / observation
│           └── traces/         # task quint:traces が生成する ITF トレース
├── schema/                     # API・データのスキーマ（OpenAPI など）。task gen の入力
├── src/                        # 実装（言語により異なる）
├── tests/
│   ├── mbt/                    # Quint トレースを使うモデルベーステスト
│   ├── hooks/                  # .claude/hooks のテスト
│   └── scripts/                # scripts/ のテスト
├── scripts/                    # 雛形の初期化など、Taskfile から呼ぶスクリプト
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
