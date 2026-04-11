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

## 画像チェックパイプライン

写真による完了報告時、画像の妥当性を検証するパイプライン。  
複数のチェックを順次実行し、全て合格した場合のみ宿題解析に進む。

### アーキテクチャ

```
src/ai/
  image-check.ts          # パイプライン基盤（ImageCheck, ImageCheckPipeline）
  checks/
    content-match.ts      # チャット内容との一致チェック
    (将来) marking.ts     # マルバツ付けチェック
  interface.ts            # AIAnalyzer に verifyImageRelevance() 定義
  gemini.ts               # Gemini 実装
```

### チェック一覧

| チェック名         | ファイル                  | 概要                                                       |
| ------------------ | ------------------------- | ---------------------------------------------------------- |
| `content-match`    | `checks/content-match.ts` | 画像が子供のチャット内容（科目・タスク名）と一致するか検証 |
| _(予定)_ `marking` | -                         | マルバツ付け（自己採点）が行われているか検証               |

### 処理フロー

```
子供が写真+テキスト送信
  │
  ▼
テキスト解析（parseHomeworkReport）→ タスク特定
  │
  ▼
画像チェックパイプライン
  │  ├─ content-match: 写真の中身が申告と一致するか？
  │  └─ (将来) marking: マルバツ付けされているか？
  │
  ├─ NG → 「写真の中身が違うみたいだぜ」→ 再送促す
  │
  ▼ OK
宿題解析（analyzeHomework）→ 完了判定・エラーマーク・丸写し検出
  │
  ▼
完了処理 → ポイント付与
```

### チェッカーの追加方法

`ImageCheck` interface を実装して `ImageCheckPipeline` に `.add()` するだけ。

```typescript
// src/ai/checks/marking.ts
import type { ImageCheck, ImageCheckContext, ImageCheckResult } from "../image-check.js";
import type { AIAnalyzer, ImageInput } from "../interface.js";

export class MarkingCheck implements ImageCheck {
  readonly name = "marking";
  constructor(private analyzer: AIAnalyzer) {}

  async check(images: ImageInput[], context: ImageCheckContext): Promise<ImageCheckResult> {
    // AI でマルバツが付いているか判定
    return { checkName: this.name, passed: true };
  }
}
```

```typescript
// bot.ts での登録
const pipeline = new ImageCheckPipeline()
  .add(new ContentMatchCheck(analyzer))
  .add(new MarkingCheck(analyzer)); // 追加するだけ
```

### テスト

ローカルに保存した過去のDiscord画像でテスト実行できる。

```bash
# 過去画像のダウンロード
npx tsx scripts/fetch-discord-images.ts

# 全テストケース実行
npx tsx scripts/test-image-check.ts

# 特定ケースのみ
npx tsx scripts/test-image-check.ts --case 0

# 任意の画像でテスト
npx tsx scripts/test-image-check.ts \
  --image ./data/images/.../xxx.jpg \
  --text "算数終わった" \
  --tasks "算数: 基礎力トレーニング"
```

## ドキュメント

- [要件定義](docs/requirements.md)
- [アーキテクチャ](docs/architecture.md)
- [Spreadsheet仕様](docs/spreadsheet-spec.md)
- [Discord Bot仕様](docs/discord-spec.md)
- [ご褒美システム仕様](docs/reward-system.md)
