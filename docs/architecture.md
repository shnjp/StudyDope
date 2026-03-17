# アーキテクチャ

## 全体構成図

```
┌─────────────────────────────────────────────────────────────┐
│  Discord                                                    │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐      │
│  │ #子供A勉強   │  │ #子供B勉強   │  │ ...          │      │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘      │
│         │                 │                 │               │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ 親へのDM通知（子供ごとに個別）                        │   │
│  └──────────────────────────────────────────────────────┘   │
└─────────┼───────────────────────────────────────────────────┘
          │ Interactions Webhook (HTTPS POST)
          │ ※チャンネルIDで子供を識別
          ▼
┌─────────────────────────────────────────────────────────────┐
│  AWS                                                        │
│                                                             │
│  API Gateway ──► Lambda (Discord Handler)                   │
│                        │                                    │
│                        ▼                                    │
│              Step Functions (Orchestrator)                  │
│              ┌──────────────┬──────────────┐                │
│              ▼              ▼              ▼                │
│         Lambda          Lambda         Lambda               │
│       (AI Analyzer)  (Spreadsheet)  (Switch Control)       │
│              │              │              │                │
│              ▼              ▼              ▼                │
│         Gemini API   Google Sheets    Nintendo              │
│                        API           みまもりSwitch         │
│                                      (scraping)            │
│                                                             │
│  EventBridge ──► Lambda (Scheduler)                         │
│    ├── 毎日 04:00 → タスクリセット                           │
│    └── 毎日 07:00 → 今日のタスク通知                         │
│                                                             │
│  SSM Parameter Store (シークレット管理)                     │
│  DynamoDB (会話状態管理)                                     │
└─────────────────────────────────────────────────────────────┘
          │
          ▼
┌─────────────────────────────────────────────────────────────┐
│  Google Spreadsheet（子供ごとに1つ）                        │
│  ├── スケジュール・もらったテキスト（日次計画を含む）        │
│  ├── 子供の宿題                                              │
│  ├── 復習リスト                                              │
│  ├── 褒美ポイント                                            │
│  ├── ご褒美設定                                              │
│  └── 設定（システム設定・優先度プロンプト・親アカウントID）  │
│                                                             │
│  Google Drive（子供ごとに1フォルダ）                        │
│  ├── 宿題写真/YYYY-MM/                                      │
│  ├── 目次写真/                                               │
│  └── スケジュールPDF/                                        │
└─────────────────────────────────────────────────────────────┘
```

---

## コンポーネント詳細

### Discord Handler (Lambda)

Discord Interactions Webhookを受け取るエントリーポイント。

- API GatewayのHTTPSエンドポイントでDiscordのリクエストを受信
- 署名検証（Ed25519）を行う
- **チャンネルIDで子供を識別し、対応するSpreadsheetのIDを取得する**
- 送信者のDiscordユーザーIDとSpreadsheet設定シートの親アカウントIDを照合して、親/子供を判定する
- コマンドや写真投稿を解析し、Step Functionsを起動する
- Discord の3秒制限に対応するため、重い処理はすべて非同期（deferred response）にする

### Step Functions (Orchestrator)

非同期処理のオーケストレーション。

**写真報告フロー：**

```
1. 写真をGoogle Driveの所定フォルダに保存
2. AI Analyzer Lambdaを呼び出し（完了判定・マーク検出）
3. Spreadsheet Lambdaで進捗を更新（Google Drive URLを記録）
4. ノルマ達成チェック
5. 達成していれば Reward Lambda を呼び出し
6. Discordに結果を返信
```

**ご褒美付与フロー：**

```
1. Switch Control Lambdaを呼び出し
2. 成功 → Discord に報告
3. 失敗 → Discord で謝罪メッセージ送信
```

### AI Analyzer (Lambda)

AIプロバイダーを差し替えられるよう、インターフェースを抽象化する。
担当する処理は以下の5種類。

#### 1. 宿題写真の解析（子供の完了報告）

```typescript
interface AIAnalyzer {
  analyzeHomeworkPhoto(imageUrl: string, context: HomeworkContext): Promise<HomeworkAnalysisResult>;
}

interface HomeworkContext {
  todayTasks: Task[]; // 当日分のタスク
  carryoverTasks: Task[]; // やり残し（前日以前の未完了）
  futureTasks: Task[]; // 先取り候補（期限がまだ先のタスク）
}

interface HomeworkAnalysisResult {
  matchedTaskId: string | null; // 対応するタスクID（やり残し・先取りも含めて特定）
  isAmbiguous: boolean; // タスクの特定ができなかった場合 true
  isCarryover: boolean; // やり残しタスクの消化か
  isAdvance: boolean; // 先取りか
  isCompleted: boolean; // 宿題をやったか
  suspiciousCopying: boolean; // 丸写し疑惑
  mistakes: MistakeRecord[]; // ❌マークの箇所
  unclear: UnclearRecord[]; // △マークの箇所
}
```

- `isAmbiguous: true` の場合、BotはDiscordで子供に「どの宿題の写真？」と問い合わせる
- `isAdvance: true` の場合、ドープ師匠が先取りを称えるメッセージを返す

#### 2. テキスト目次写真の解析（親の登録）

- パート名・ページ番号の一覧を抽出
- 見込み学習時間を推定
- Spreadsheet設定シートの優先度プロンプトを参照して各パートに優先度を付与

#### 3. スケジュールPDFの解析（親の登録）

- テキスト番号・授業日・提出期限・試験日程を抽出

#### 4. 親の訂正メッセージの解析（対話フロー中）

- 「2番、時間25分に直して」などの自然文から修正内容を構造化する

#### 5. 親の操作意図の解析（自然文コマンド）

- 「算数 登録しておいて」「スケジュール更新して」などのメッセージから意図・科目名・操作種別を判定する

---

- 初期実装：Gemini（`gemini-2.0-flash` など）
- 差し替え候補：Claude, GPT-4o

### Spreadsheet (Lambda)

Google Sheets APIを通じてデータの読み書きを行う。

- 宿題の進捗更新
- 復習リストへの追記（間違い・△）
- ゲーム時間残高の更新
- ご褒美設定の読み込み

### Switch Control (Lambda)

Nintendo みまもりSwitch にスクレイピングでアクセスしてゲーム時間を追加する。

- 操作は「ゲーム時間の追加」のみ。現在の設定値の読み取りや絶対値での上書きは行わない
- Playwright または Puppeteer を使用
- Lambda Layer にブラウザをパッケージング
- 失敗時は例外をスローし、Step Functionsのエラーハンドラーで謝罪DMを送る

### Scheduler (Lambda)

EventBridgeからトリガーされる定期処理。

| スケジュール   | 処理内容                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------ |
| 毎日 04:00 JST | 前日の未完了タスクをやり残しとしてマーク、当日の日次計画を有効化                           |
| 毎日 07:00 JST | 今日のタスク一覧（やり残し含む）をDiscordに投稿                                            |
| 毎30分         | Spreadsheetの催促設定と現在時刻・ノルマ達成状況を照合し、未達成なら子供にDiscordで催促通知 |

催促タイミング（例：20:00, 21:30）はSpreadsheetの設定シートで複数指定できる。EventBridgeは30分ごとに起動し、設定時刻に一致した場合のみ通知を送る。

---

## 設定・シークレット管理

| 種別                                   | 管理場所                               | 例                                                  |
| -------------------------------------- | -------------------------------------- | --------------------------------------------------- |
| APIキー・トークン                      | AWS SSM Parameter Store (SecureString) | Discord Bot Token, Google API Key, Nintendo認証情報 |
| 子供ごとの設定値                       | Google Spreadsheet 設定シート          | 通知時刻、優先度プロンプト、親アカウントID          |
| チャンネルID → SpreadsheetIDマッピング | AWS SSM Parameter Store                | `{ "チャンネルID": "SpreadsheetID" }` の対応表      |

子供を追加するときは、SSMのマッピングにエントリを追加するだけでよい設計にする。

## 操作権限管理

DiscordのRoleは使わず、Botがユーザーを判定する。

- Spreadsheetの設定シートに**親のDiscordユーザーID**を記載する
- Discord Handlerが送信者のユーザーIDと照合し、親/子供を判別する
- 親専用コマンド（宿題登録・ポイント付与など）を子供が実行しようとした場合はエラーを返す
- Spreadsheet自体は子供に共有しないことでデータ破壊を防ぐ

## 会話状態管理（DynamoDB）

対話フローの「待ち状態」を管理する。

| 状態キー                        | 内容                                                     | TTL  |
| ------------------------------- | -------------------------------------------------------- | ---- |
| `confirm:{channelId}:{userId}`  | 目次・スケジュール登録の確認待ち（登録候補データを保持） | 30分 |
| `question:{channelId}:{userId}` | タスク特定の問い合わせ待ち（候補タスク一覧を保持）       | 10分 |

**割り込み時の挙動：**

- 待ち状態中に同じユーザーから別の操作が来た場合、現在の待ち状態をキャンセルして新しい操作を開始する
- キャンセルしたことをメッセージに含める（例：「さっきの登録はキャンセルしたよ。改めて…」）
- TTL切れの場合も同様にキャンセル扱いとし、「さっきの操作はタイムアウトしたよ。もう一度送ってくれ」と返す

---

## ディレクトリ構成（予定）

```
src/
  handlers/
    discord.ts        # Discord Interactions Handler (Lambda)
    scheduler.ts      # EventBridge Scheduler (Lambda)
  functions/
    ai-analyzer.ts    # 写真解析
    spreadsheet.ts    # Spreadsheet操作
    switch-control.ts # Switch制御
    reward.ts         # ご褒美ロジック
  ai/
    interface.ts      # AIAnalyzer インターフェース
    gemini.ts         # Gemini実装
  stepfunctions/
    photo-report.asl.json   # 写真報告フロー定義
    reward-grant.asl.json   # ご褒美付与フロー定義
  types/
    index.ts
infra/                # AWS CDK or SAM テンプレート
```
