# 開発手法

## 採用する手法

- スキーマ駆動（スキーマを `schema/` に先に置き、コードや型は `task gen` で生成・検証する。API は OpenAPI で書く）
- 可能な限り TDD。テストは `tests/` に置く
- クリーンアーキテクチャ
- 手順は go-task（`Taskfile.yaml`）にまとめ、手順の複雑さをタスクランナーに任せる。使い方は `task --list` で見る

## 参考にするナレッジ

- [The Twelve-Factor App](https://12factor.net/)
- [Single source of truth](https://en.wikipedia.org/wiki/Single_source_of_truth)
- [OpenAPI Best Practices](https://learn.openapis.org/best-practices.html)
- [Clean Architecture](https://www.geeksforgeeks.org/system-design/complete-guide-to-clean-architecture/)

## 言語・フレームワーク別（採用した場合のみ）

採用する言語が決まったら、この表に追記する。言語以外でも、活用すべきナレッジがあれば「参考にするナレッジ」に加える。

| 言語 / FW | ナレッジ |
| --- | --- |
| Go | [Effective Go](https://go.dev/doc/effective_go) |
| TypeScript | [TypeScript Handbook](https://www.typescriptlang.org/docs/handbook/intro.html)、[typescript-eslint の規則](https://typescript-eslint.io/rules/) |
| React | [React Best Practices](https://github.com/vercel-labs/agent-skills/tree/main/skills/react-best-practices) |
