# 開発計画

## 方針

1. まずCLIツールとしてコアロジックをローカルで実装・動作確認する
2. 一通り整ったらAWSインフラを構築してLambda化する
3. Discord WebhookをつなげてBot機能を完成させる
4. Nintendo Switch連携を追加する

---

## Phase 1: CLI実装（コアロジック）

Discordも AWSも使わず、コマンドラインで全機能を動かせる状態を目指す。

### 1-1. プロジェクト基盤

- [x] pnpm + TypeScript + Node.js プロジェクトセットアップ
- [x] Vitest によるテスト環境構築
- [x] Google Sheets API 認証・読み書き基盤
- [x] AIプロバイダー抽象インターフェース定義（`AIAnalyzer`）
- [x] Gemini API 連携実装

### 1-2. Spreadsheet / Google Drive 読み書き

- [x] Google Drive API 認証・アップロード基盤
- [x] ファイル保存フォルダ構成の初期化（宿題写真・目次・スケジュールPDF）
- [x] スプレッドシート初期化コマンド（initSpreadsheet）
- [x] スプレッドシート診断コマンド（doctorSpreadsheet）

#### 【検証】スケジュールPDF → スプレッドシート書き込み

残ステップに入る前に、スケジュール作成が成立するかを最小構成で検証する。

- [x] CLIでローカルPDFを受け取る（`schedule import sapix-elementary-school --schedule-pdf ... --timetable-pdf ... --class 5B`）
- [ ] PDFをGoogle DriveのスケジュールPDFフォルダへアップロード
- [x] GeminiにPDFを渡してスケジュール情報を抽出（Dナンバー・授業日・試験日程・時間割）
- [x] 抽出結果をコンソール出力して確認
- [ ] 「スケジュール・もらったテキスト」シートへ書き込み・確認

---

- [ ] 画像・PDFをDiscordからダウンロード → Google Driveへアップロード
  - 宿題写真: `宿題写真/YYYY-MM/` 配下に保存
  - 目次写真: `目次写真/` 配下に保存
  - スケジュールPDF: `スケジュールPDF/` 配下に保存
- [ ] 設定シートの読み込み（システム設定・プロンプト・日程タイプ定義）
- [ ] 「子供の宿題」シートの読み書き
- [ ] 「スケジュール・もらったテキスト」シートの読み書き（テキスト管理・日程カレンダー）
- [ ] 「褒美ポイント」シートの読み書き
- [ ] 「復習リスト」シートへの書き込み

### 1-3. AI解析機能

- [ ] テキスト目次写真の解析（パート抽出・見込み時間推定・優先度付与）
- [ ] スケジュールPDFの解析（テキスト番号・授業日・試験日程抽出）
- [ ] 宿題写真の解析
  - [ ] タスク特定（当日分・やり残し・先取りを横断）
  - [ ] 完了判定
  - [ ] ❌ / △ マーク検出 → 復習リストへ記録
  - [ ] 丸写し疑惑検出
- [ ] 自然文の操作意図解析（「算数 登録しておいて」など）
- [ ] 自然文の訂正内容解析（「2番を25分に直して」など）

### 1-4. スケジューリングエンジン

- [ ] 日程タイプと学習時間上限の参照
- [ ] 目次登録時の日次計画自動生成
  - [ ] マスト優先・期限近い順のパート割り振り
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
# 使用例
npm run cli -- register-toc --subject 算数 --image ./toc.jpg
npm run cli -- register-schedule --pdf ./schedule.pdf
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
