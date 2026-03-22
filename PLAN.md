# 開発計画

## 方針

1. まずCLIツールとしてコアロジックをローカルで実装・動作確認する
2. 一通り整ったらAWSインフラを構築してLambda化する
3. Discord WebhookをつなげてBot機能を完成させる
4. Nintendo Switch連携を追加する

---

## シート構成

| シート名         | 用途                                     | 列                                                                                                   |
| ---------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 年間スケジュール | カレンダー（親が触る）                   | 日付, 曜日, 日程タイプ, 備考                                                                         |
| もらったテキスト | テキストのパートマスター（親が触る）     | テキスト番号, 科目, テキスト名, パート番号, パート名, 見込み時間, 優先度, ステータス, 完了日時, 備考 |
| 子供の宿題       | 日ごとの宿題スケジュール                 | 予定日, 科目, テキスト番号, パート名, 見込み時間, 優先度, ステータス, 完了日時, 備考                 |
| 復習リスト       | ❌/△マーク検出時の復習管理               | 検出日時, 科目, テキストID, パート名, マーク種別, AIコメント, 写真URL, 復習済み                      |
| 褒美ポイント     | ポイント履歴                             | 日時, 種別, ポイント, 残高, 備考                                                                     |
| ご褒美設定       | 達成条件とポイント設定                   | 達成条件, 付与ポイント, 有効フラグ                                                                   |
| 設定             | システム設定・日程タイプ定義・プロンプト | キー/値, タイプ名/説明/時間上限, 種別/内容                                                           |

---

## Phase 1: CLI実装（コアロジック）

Discordも AWSも使わず、コマンドラインで全機能を動かせる状態を目指す。

### 1-1. プロジェクト基盤

- [x] pnpm + TypeScript + Node.js プロジェクトセットアップ
- [x] Vitest によるテスト環境構築
- [x] Google Sheets API 認証・読み書き基盤
- [x] AIプロバイダー抽象インターフェース定義（`AIAnalyzer`）
- [x] Gemini API 連携実装（gemini-3.1-pro-preview）

### 1-2. Spreadsheet / Google Drive 読み書き

- [x] Google Drive API 認証・アップロード基盤
- [x] ファイル保存フォルダ構成の初期化（宿題写真・目次・スケジュールPDF）
- [x] スプレッドシート初期化コマンド（`spreadsheet init`）
- [x] スプレッドシート診断コマンド（`spreadsheet doctor`）
- [x] 「年間スケジュール」シートの書き込み（`schedule import`）
- [x] 「もらったテキスト」シートの書き込み（`toc register`）
- [x] 「子供の宿題」シートの書き込み（`homework generate`）
- [x] 設定シートの読み込み（日程タイプ定義の参照）

---

- [ ] 画像・PDFをDiscordからダウンロード → Google Driveへアップロード
  - 宿題写真: `宿題写真/YYYY-MM/` 配下に保存
  - 目次写真: `目次写真/` 配下に保存
  - スケジュールPDF: `スケジュールPDF/` 配下に保存
- [ ] 「褒美ポイント」シートの読み書き
- [ ] 「復習リスト」シートへの書き込み

### 1-3. AI解析機能

- [x] テキスト目次写真の解析（パート抽出・見込み時間推定・優先度付与）
  - [x] 複数画像・複数テキスト対応
  - [x] SAPIX科目別の分解ルールをプロンプトに組み込み（`docs/sapix.md`）
  - [ ] テキスト分解精度の改善（実運用フィードバック後に調整）
- [x] SAPIXスケジュールPDFの解析（Dナンバー・授業日・試験日程・時間割抽出）
- [ ] 宿題写真の解析
  - [ ] タスク特定（当日分・やり残し・先取りを横断）
  - [ ] 完了判定
  - [ ] ❌ / △ マーク検出 → 復習リストへ記録
  - [ ] 丸写し疑惑検出
- [ ] 自然文の操作意図解析（「算数 登録しておいて」など）
- [ ] 自然文の訂正内容解析（「2番を25分に直して」など）

### 1-4. スケジューリングエンジン

- [x] 日程タイプと学習時間上限の参照
- [x] パートの日次配分自動生成（`homework generate`）
  - [x] must優先・前詰めのパート割り振り
  - [x] 毎日系タスクの均等配分（デイリーステップ、基礎力トレーニング、漢字等）
  - [x] 科目ブロック単位での配分（同じ科目をまとめる）
  - [x] テスト日・模試日は学習時間0分
  - [ ] 配分バランスの改善（後半の日が軽くなりすぎる問題）
  - [ ] 複数テキスト間の優先順位（設定プロンプト参照）
- [ ] 親の再スケジュール指示によるやり残し再配置

### 1-5. タスク管理ロジック

- [ ] 日次リセット処理（前日マスト未完了 → 当日ノルマに積む）
- [ ] 先取りタスクの完了記録・予定日スキップ
- [ ] 重複報告の上書き処理（二重ポイント付与なし）

### 1-6. 褒美ポイントロジック

- [ ] マスト全完了判定 → ポイント付与
- [ ] 普通・努力目標タスク完了ごとのボーナスポイント付与（先取り含む）
- [ ] 残高管理・履歴記録

### 1-7. CLIコマンド

上記ロジックをコマンドラインから操作できるようにする。

```
# 実装済み
npm run cli -- spreadsheet init          # シート初期化
npm run cli -- spreadsheet doctor        # シート診断
npm run cli -- schedule import sapix-elementary-school --schedule-pdf ... --timetable-pdf ... --grade 5年生
npm run cli -- toc register --images ./cover.jpg ./toc.jpg [--dry-run]
npm run cli -- homework generate --start 2026-03-22 --end 2026-03-28 [--dry-run]

# 未実装
npm run cli -- report --image ./homework.jpg
npm run cli -- reset-daily
npm run cli -- use-points --minutes 30
npm run cli -- reschedule
```

---

## Phase 2: AWS基盤構築

CLIで動作確認済みのロジックをLambda化する。

### 2-1. インフラ定義（AWS CDK）

- [ ] Lambda関数定義（Discord Handler / Scheduler / AI Analyzer / Spreadsheet / Switch Control）
- [ ] Step Functions ステートマシン定義（写真報告フロー・ご褒美付与フロー）
- [ ] EventBridge ルール（04:00 / 07:00 / 30分ごと）
- [ ] API Gateway（Discord Webhook エンドポイント）
- [ ] DynamoDB テーブル（会話状態管理）
- [ ] SSM Parameter Store（APIキー・チャンネルIDマッピング）
- [ ] Google Drive フォルダ構成（子供ごと・宿題写真/目次/スケジュールPDF）

### 2-2. Lambda化

- [ ] CLIロジックをLambdaハンドラーに移植
- [ ] Scheduler Lambda（4時リセット・7時通知・30分ごと催促チェック）
- [ ] Switch Control Lambda（Playwright on Lambda Layer）

---

## Phase 3: Discord連携

### 3-1. Discord Bot設定

- [ ] Discord Developer Portalでアプリ・Bot作成
- [ ] Interactions Endpoint URLの設定
- [ ] スラッシュコマンドの登録

### 3-2. Discord Handler Lambda実装

- [ ] Ed25519署名検証
- [ ] チャンネルIDで子供を識別・SpreadsheetIDを取得
- [ ] 送信者IDで親/子供を判定
- [ ] コマンド・写真投稿を解析してStep Functionsを起動
- [ ] Deferred responseによる非同期返答

### 3-3. 会話フロー実装

- [ ] 目次登録の確認フロー（DynamoDBで状態管理）
- [ ] タスク特定の問い合わせフロー
- [ ] 割り込み時のキャンセル処理

---

## Phase 4: Nintendo Switch連携

- [ ] みまもりSwitch のUIをPlaywrightで調査・スクレイピング実装
- [ ] Lambda Layerへのブラウザパッケージング
- [ ] 失敗時フォールバック（Discord謝罪DM・残高保持）

---

## メモ・TODO

- Nintendo みまもりSwitch のスクレイピング対象URLや操作手順は事前に手動で確認しておく
- Gemini APIのレート制限・コストをフェーズ1で把握しておく
- Google Sheets APIのクォータに注意（特に写真報告が重なる時間帯）
- テキスト分解の精度は実運用でフィードバックを得てから改善（`docs/sapix.md` に知見を蓄積）
