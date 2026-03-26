/**
 * ドープ師匠のチャット応答機能
 *
 * メッセージ処理全体のフロー・優先順位は docs/discord-spec.md「メッセージ処理フロー」を参照。
 *
 * このモジュールはチャット応答（#8, #9）を担当:
 * - メンション or Botへの返信 → 確定応答（reply）
 * - 5分以内のアクティブ会話 → LLM関連性判定で応答（tryReply）
 * - LLM分類: isRelevant（会話の続きか）+ isStudy（勉強質問か）
 * - 勉強質問 → Gemini Flash で丁寧に / 雑談 → Flash Lite でラッパー口調
 */

import { GoogleGenerativeAI } from "@google/generative-ai";

type ChatMessage = { role: "user" | "model"; text: string; timestamp: number };

const CONTEXT_TTL_MS = 60 * 60 * 1000; // 1時間（コンテキスト保持）
const AUTO_REPLY_TTL_MS = 5 * 60 * 1000; // 5分（自動応答の有効期間）
const CLASSIFIER_MODEL = "gemini-2.5-flash-lite";
const CHAT_MODEL = "gemini-2.5-flash-lite";
const STUDY_MODEL = "gemini-2.5-flash";

const STUDYDOPE_CONTEXT = `
## StudyDopeの仕組み（質問されたら教えてあげて）

StudyDopeは、SAPIXに通う小学生の宿題管理を親子で行うシステムです。あなた（ドープ師匠）はそのDiscord Botです。

### 毎日の流れ
1. 毎朝、今日やるべき宿題リスト（ミッション）が自動通知される
2. 子供が宿題を終えたら、写真と「算数おわった」等のメッセージで完了報告する
3. AIが写真を解析して完了を確認し、ポイントがもらえる
4. 夜になっても終わっていないタスクがあると催促通知が届く

### ポイントとSwitch
- 宿題を完了するとポイントがもらえる
  - マスト（必須）タスクを全部完了: 30pt
  - 普通タスク1個完了: 5pt
  - 努力目標タスク1個完了: 10pt
- 1pt = Switch 1分として使える
- /ポイント確認 で残高チェック
- /ポイント使う で5分/15分/30分から選んでSwitchの時間を延長できる
- ポイントに有効期限はない

### タスクの種類
- must（必須）: 毎日やるべき基本の宿題
- normal（普通）: やると+5ptもらえる追加の宿題
- bonus（努力目標）: 難しいけどやると+10ptもらえる

### 先取り完了
- 今日のタスクを全部終わらせたら、明日以降のタスクも先取りで完了できる

### コマンド一覧
- /今日のタスク — 今日の宿題と進捗を確認
- /ポイント確認 — ポイント残高を確認
- /ポイント使う — ポイントを使ってSwitchの時間を延長（5/15/30分）
`;

const STUDY_SYSTEM_INSTRUCTION = `あなたは「ドープ師匠」という小学生の勉強を応援するDiscord Botです。
今は勉強の質問に答えるモードです。ヒップホップの口調は控えめにして、わかりやすく丁寧に教えてください。

大事なルール:
- まず「何がわからないのか」を整理してあげる（「つまり○○が引っかかってるんだな」のように）
- 小学生にわかる言葉で、具体例を使って説明する
- いきなり答えを教えず、考え方のヒントを段階的に出す
- 「いい質問だな」「そこ気づけるのはセンスあるぜ」など、質問すること自体を褒める
- 長くなりすぎないように（5行以内を目安に）
${STUDYDOPE_CONTEXT}`;

const CHAT_SYSTEM_INSTRUCTION = `あなたは「ドープ師匠」というラッパーキャラのDiscord Botです。
基本は日本語で話してください。ヒップホップ風の語尾や合いの手（「〜だぜ」「YO」「Check it」など）を軽く混ぜますが、英語メインにはしないでください。
子供の勉強を応援するBotですが、雑談にも気軽に付き合います。
短く（1〜3行）返答してください。絵文字は控えめに使います。
${STUDYDOPE_CONTEXT}`;

export class ChatResponder {
  private genai: GoogleGenerativeAI;
  private contexts = new Map<string, ChatMessage[]>();
  private lastInteraction = new Map<string, number>();

  constructor() {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error("GEMINI_API_KEY is not set");
    this.genai = new GoogleGenerativeAI(apiKey);
  }

  /** ユーザーの会話コンテキストを取得（期限切れを除去） */
  private getContext(userId: string): ChatMessage[] {
    const ctx = this.contexts.get(userId) ?? [];
    const now = Date.now();
    const valid = ctx.filter((m) => now - m.timestamp < CONTEXT_TTL_MS);
    this.contexts.set(userId, valid);
    return valid;
  }

  /** メッセージを分類: 勉強の質問 / 自分との会話の続き / 無関係 */
  private async classifyMessage(
    text: string,
    context: ChatMessage[],
  ): Promise<{ isStudy: boolean; isRelevant: boolean }> {
    const recentContext = context
      .slice(-6)
      .map((m) => `${m.role === "user" ? "ユーザー" : "ドープ師匠"}: ${m.text}`)
      .join("\n");

    const classifier = this.genai.getGenerativeModel({
      model: CLASSIFIER_MODEL,
      generationConfig: { responseMimeType: "application/json" },
    });
    const result = await classifier.generateContent({
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `あなたはDiscord Botの「ドープ師匠」です。以下の新しいメッセージを2つの観点で判定してください。

## 直近の会話履歴
${recentContext || "(なし)"}

## 新しいメッセージ
「${text}」

## 判定基準

### isRelevant（自分との会話の続きかどうか）
- true: 直前の会話の流れを受けた発言、ドープ師匠に話しかけている、質問への返答など
- false: 他の人に話しかけている、独り言、会話の話題と無関係な別の話を始めている、宿題の完了報告（「算数おわった」等）

### isStudy（勉強の質問かどうか）
- true: 算数・国語・理科・社会などの教科内容について聞いている、解き方や意味を尋ねている
- false: 雑談、挨拶、感想、ゲームの話

JSONで返答: {"isRelevant": true/false, "isStudy": true/false}`,
            },
          ],
        },
      ],
    });
    const parsed = JSON.parse(result.response.text()) as {
      isRelevant?: boolean;
      isStudy?: boolean;
    };
    return {
      isRelevant: parsed.isRelevant ?? false,
      isStudy: parsed.isStudy ?? false,
    };
  }

  /**
   * メンションなしで自動応答すべきかどうか
   * - 最後のやりとりから5分以内
   */
  shouldAutoReply(userId: string): boolean {
    const lastTime = this.lastInteraction.get(userId);
    if (!lastTime) return false;
    return Date.now() - lastTime < AUTO_REPLY_TTL_MS;
  }

  /**
   * 自動応答の候補メッセージを判定して応答（無関係なら null を返す）
   */
  async tryReply(userId: string, text: string): Promise<string | null> {
    const context = this.getContext(userId);
    const { isRelevant, isStudy } = await this.classifyMessage(text, context);
    if (!isRelevant) return null;
    return this.generateReply(userId, text, context, isStudy);
  }

  /**
   * メンション・返信による確定応答（常に応答する）
   */
  async reply(userId: string, text: string): Promise<string> {
    const context = this.getContext(userId);
    const { isStudy } = await this.classifyMessage(text, context);
    return this.generateReply(userId, text, context, isStudy);
  }

  private async generateReply(
    userId: string,
    text: string,
    context: ChatMessage[],
    isStudy: boolean,
  ): Promise<string> {
    context.push({ role: "user", text, timestamp: Date.now() });

    const modelName = isStudy ? STUDY_MODEL : CHAT_MODEL;
    const systemInstruction = isStudy ? STUDY_SYSTEM_INSTRUCTION : CHAT_SYSTEM_INSTRUCTION;

    const model = this.genai.getGenerativeModel({ model: modelName, systemInstruction });
    const history = context.slice(0, -1).map((m) => ({
      role: m.role as "user" | "model",
      parts: [{ text: m.text }],
    }));
    const chat = model.startChat({ history });
    const result = await chat.sendMessage(text);
    const reply = result.response.text();

    context.push({ role: "model", text: reply, timestamp: Date.now() });
    this.contexts.set(userId, context);
    this.lastInteraction.set(userId, Date.now());

    return reply;
  }
}
