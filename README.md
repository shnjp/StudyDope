# StudyDope

小学生の塾の宿題管理サービス。Discord上で「ドープ師匠」というBotが宿題の進捗管理とご褒美付与を行う。

## 概要

- **子供** はスマホのDiscordで宿題完了を写真で報告する
- **ドープ師匠**（Discord Bot）が毎朝その日のタスクを提示し、写真をAIで検証する
- ノルマを達成するとゲーム時間がもらえる
- **親** はGoogle SpreadsheetとDiscordを通じて宿題の設定・管理を行う

## 主な機能

- 毎朝4時にタスクリセット、朝に今日のやることを通知
- 宿題の細分化（テキストのパートごとに分割・見込み時間設定）
- 写真報告 → Gemini AIによる完了検証・間違いマーク（❌/△）の検出
- ノルマ達成でNintendo Switchのゲーム時間を付与
- 怪しい行動（丸写しなど）を検知したら親にDM通知

## 技術スタック

| 分類       | 技術                                                        |
| ---------- | ----------------------------------------------------------- |
| Runtime    | TypeScript                                                  |
| Cloud      | AWS (Lambda, Step Functions, EventBridge, API Gateway, SSM) |
| Bot        | Discord Interactions Webhook                                |
| データ管理 | Google Spreadsheet                                          |
| AI         | Gemini（AI基盤は可換な設計）                                |
| ゲーム連携 | Nintendo みまもりSwitch（スクレイピング）                   |

## ドキュメント

- [要件定義](docs/requirements.md)
- [アーキテクチャ](docs/architecture.md)
- [Spreadsheet仕様](docs/spreadsheet-spec.md)
- [Discord Bot仕様](docs/discord-spec.md)
- [ご褒美システム仕様](docs/reward-system.md)
