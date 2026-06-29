# 開発計画

## 方針

~~フェーズ分けで段階的に構築~~ → CLI + Discord Bot + Switch連携を並行で開発中。
ローカル常駐（discord.js Gateway方式）で動かし、本番は Fargate/EC2 にデプロイ。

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

## 進行中: BigUp を動的ビュー化

### 背景・方針

現在 BigUp は毎朝 `carryOverUnfinishedTasks()` が「子供の宿題」シートに `priority=bigup` の行を大量に書き込んでいる（未完了マスト/normal/bonus/永続化/未スケジュール過去分/孤児救出の5系統）。これをやめ、**BigUp はシートに書かない動的ビュー**にする。

**BigUp の新定義**

- プール = `readTextbookParts()`（未完了パート全部）から以下を除外:
  - 今日すでに割り当て済みのパート（今日のマスト/normal/bonus）
  - サイクル型・毎日型（`isTextbookBoundDailyTask` = デイリーステップ・漢字の学習、および毎日タスク）
- 選定 = **3件**。やり残し優先（解禁済み `releaseDate < today` で未着手）→ 足りなければ未来分からランダム補充。
- 引き直し = **毎回ランダム**（コマンド/通知のたびに選び直す）。
- 「他にもやったことないテキストをやろうぜ！」という“お誘い”として提示する。

**完了の扱い**

- BigUp 項目を完了したとき、その課題が「子供の宿題」シートに未完了行として存在すれば（未来マストの先取り等）**その行を完了**する → 幽霊マスト防止。
- どの日付にも無ければ「もらったテキスト」を直接完了にし、ポイント付与する。
- ポイントはパート本来の優先度から算出（note ハック廃止）。**元マストは普通タスク完了扱い（案1）**。normal→普通、bonus→努力目標。

### 手順

- [x] **Step 1**: `computeBigupSuggestions(spreadsheetId, count=3)` を `daily-homework.ts` に新設（プール算出＋やり残し優先＋ランダム選定、`HomeworkTask[]` で返す）
- [x] **Step 2**: 表示を動的算出に切替（`getHomeworkForDate` はシートから bigup を読まない／`getTodayHomework` が `computeBigupSuggestions` を詰める。`formatMorningMessage`・`formatProgressMessage`・`/bigup一覧`・`chat.ts` が新ビューで動くことを確認）
- [x] **Step 3**: 完了経路の対応（`completeTask` が `rowIndex=0` の動的BigUp を処理。同パートの未完了行を全て完了＝幽霊マスト防止、無ければ「もらったテキスト」のみ完了。ポイントは既存の `note` 抽出ロジックがそのまま機能。`bot.ts` は無変更で対応）
- [x] **Step 4**: `carryOverUnfinishedTasks()` を `runDailyReset()` にリネーム＆簡素化（5系統の BIGUP 書き込みを削除。`scheduleNewlyReleasedTextbooks` と毎日タスク投入だけ残す）。`/bigup再構築` コマンドを削除。表示文言を新モデルに更新
- [x] **Step 5**: テスト更新（旧 carryOver テストを削除し `runDailyReset`・`computeBigupSuggestions`・動的BigUp完了経路のテストを追加）
- [x] **Step 6**: 動作確認（`vp check` 0エラー / `vp test` 131件パス。AI実API統合テスト1件のみ無関係に失敗）

---

## 完了済み

### 基盤

- [x] pnpm + TypeScript + Node.js プロジェクトセットアップ
- [x] Vitest によるテスト環境構築
- [x] Google Sheets API 認証・読み書き基盤
- [x] Google Drive API 認証・アップロード基盤
- [x] スプレッドシート初期化 / 診断コマンド
- [x] AIプロバイダー抽象インターフェース（Gemini 3.1 Pro）

### AI解析

- [x] テキスト目次写真の解析（複数画像・複数テキスト、SAPIX科目別ルール）
- [x] SAPIXスケジュールPDFの解析（Dナンバー・授業日・試験日程・時間割）
- [x] 宿題写真のAI解析（タスク特定・完了判定・❌マーク検出・丸写し疑惑検出）

### スケジューリング

- [x] 日程タイプと学習時間上限の参照
- [x] パートの日次配分自動生成（must優先、毎日系均等配分、科目ブロック単位）
- [x] テスト日・模試日は学習時間0分

### Discord Bot

- [x] discord.js Gateway 方式の Bot 基盤（`bot start`）
- [x] 朝の自動通知（設定シートの MORNING_NOTIFY_HOUR で時刻指定）
- [x] `/今日のタスク` スラッシュコマンド（進捗表示）
- [x] 写真+テキストによる宿題完了報告（AI解析 → タスク特定 → シート更新）
- [x] 夜の催促通知（REMINDER_TIMES で時刻指定、must未完了時のみ）
- [x] 親/子供アカウント区別（DISCORD_PARENT_USER_ID）
- [x] チャンネル制限（DISCORD_CHILD_CHANNEL_ID）
- [x] 完了時に「もらったテキスト」と「子供の宿題」の両方をステータス連動

### 報酬 & Switch連携

- [x] ポイント管理（付与・残高・使用・履歴記録）
- [x] 完了時の自動ポイント付与（マスト全完了=30pt, normal=5pt, bonus=10pt）
- [x] `/ポイント確認` `/ポイント使う` スラッシュコマンド
- [x] Nintendo みまもりSwitch API 接続（Moon API、認証済み）
- [x] デバイス一覧・プレイ時間サマリー取得
- [x] 追加プレイ時間の付与（ポイント使用 → Switch延長）

### CLIコマンド

```
npm run cli -- spreadsheet init / doctor
npm run cli -- schedule import sapix-elementary-school --schedule-pdf ... --timetable-pdf ... --grade 5年生
npm run cli -- toc register --images ... [--dry-run]
npm run cli -- homework generate --start ... --end ... [--dry-run]
npm run cli -- bot start
npm run cli -- bot preview morning / reminder / progress / points / report --subject ...
npm run cli -- bot switch devices / status / add-time --minutes ...
```

---

## 残タスク

### 次: Bot の会話を高度化する（Discord不要でテスト可）

- [x] Geminiで自然文理解（「さんすうおわった」「理科と社会やった」「デイリーステップだけ」→ 科目・タスク特定）
  - 既存の `parseOperationIntent` インターフェースを活用
  - `bot preview report --message "さんすうぜんぶおわった"` でCLIテスト
- [x] 会話の文脈保持（写真送信 → 「どの科目？」→ 次のメッセージで回答 → 前の写真と紐づけ）
- [x] ドープ師匠のキャラクター性強化（返答メッセージをGeminiで生成、バリエーション）
- [x] スラッシュコマンドの権限制御
  - `/ポイント使う` は子供のみ
  - `/ポイント付与` `/再スケジュール` は親のみ

### Discord Bot を実際に動かす

- [ ] Discord Developer Portal でアプリ・Bot作成
- [ ] Bot Token / App ID / Guild ID を `.env` に設定
- [ ] `DISCORD_CHILD_CHANNEL_ID` / `DISCORD_PARENT_USER_ID` を設定シートに記入
- [ ] `bot start` で実動テスト

### 運用しながら改善

- [ ] テキスト分解精度の改善（実際の宿題写真でフィードバック → `docs/sapix.md` 更新）
- [ ] AI宿題写真解析の精度検証（実際の宿題写真が必要）
- [ ] スケジュール配分バランスの改善（後半の日が軽くなりすぎる問題）
- [ ] 複数テキスト間の優先順位（設定プロンプト参照）

### タスク管理ロジック

- [x] 日次リセット処理（前日マスト未完了 → 当日ノルマに積む）
- [x] 先取りタスクの完了記録・予定日スキップ
- [ ] 重複報告の上書き処理（二重ポイント付与なし）
- [ ] 親の再スケジュール指示によるやり残し再配置

### 親向けDiscord操作

- [ ] テキスト登録（写真送信 → `toc register` 相当）
- [ ] スケジュール更新（PDF送信 → `schedule import` 相当）
- [ ] `/宿題一覧` `/再スケジュール` コマンド
- [ ] `/ポイント付与` `/ポイント調整` コマンド

### その他

- [ ] 画像・PDFをDiscordからダウンロード → Google Driveへアップロード
- [ ] 「復習リスト」シートへの書き込み（❌マーク検出時）
- [ ] Switch制御失敗時のフォールバック（ポイント返還 or 親通知）
- [ ] 本番デプロイ（Fargate or EC2）

---

## メモ

- みまもりSwitch の add-time はデバイスがオンラインになったタイミングで反映される
- Gemini APIのレート制限・コストに注意（現状 $0.01-0.02/回）
- Google Sheets APIのクォータに注意（特に写真報告が重なる時間帯）
- テキスト分解の精度は `docs/sapix.md` に知見を蓄積
- Nintendo Session Token の有効期限は長い（数ヶ月）が失効したら `npx nxapi pctl auth` で再取得
