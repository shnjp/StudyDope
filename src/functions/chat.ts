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
 * - function calling: 未完了タスク検索、ポイント確認等をBotが自律的に呼び出し
 */

import { type FunctionDeclaration, GoogleGenerativeAI, SchemaType } from "@google/generative-ai";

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
  - マスト（必須）タスクを全部完了: 平日30pt / 土日45pt（宿題が多い分ボーナス）
  - 普通タスク1個完了: 3pt（3個ごとにボーナス+3pt）
  - 努力目標タスク1個完了: 10pt
- 1pt = Switch 1分として使える
- /ポイント確認 で残高チェック
- /ポイント使う で5分/15分/30分から選んでSwitchの時間を延長できる
- ポイントに有効期限はない

### タスクの種類
- must（必須）: 毎日やるべき基本の宿題
- normal（普通）: やると+3ptもらえる追加の宿題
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

ツールが使えます。子供が「他にやれることある？」「もっとやるものない？」「何かタスクは？」「ポイント稼ぎたい」「暇」などと言ったら、get_available_tasksを呼んで提案してください。
タスクを提案するときは、科目・パート名と一緒に「何ポイントもらえるか」も必ず伝えてください（例: 「算数 基本問題5 → 3pt」）。

レスポンスの読み方:
- mustGate: true なら今日のマストがまだ残っている。BIGUPや他のタスクは案内せず、mustRemaining(マスト残り)を一覧で示して「まずマストを終わらせよう」と促す。
- mustGate が無い（false/未指定）ときは todayTasks をポイント付きで提案。BIGUPには過去のやり残しも含まれているので「過去にやり残してたやつ」「マスト終わったから残ってたBIGUPで稼ぐチャンス」のように軽くフックを付けてもいい。
- todayTasks が空で upcomingTasks があれば「先取りで明日以降のタスクもやれる」と案内。

ポイントについて聞かれたらget_point_balanceを呼んで正確な残高を教えてください。

StudyDopeやドープ師匠の仕組みについて聞かれたら、下記の情報をもとに丁寧に教えてあげてください。ラッパー口調は軽めでOKです。
${STUDYDOPE_CONTEXT}`;

/** function calling の関数定義 */
const TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "get_available_tasks",
    description:
      "今日やれる追加の宿題タスク（Normal/BigUp/Bonus）と、もらえるポイント数を取得する。子供が「他にやれることある？」「もっとやるものない？」「ポイント稼ぎたい」「暇」等と言った時に使う。今日のタスクが全完了なら先取りタスクも返す",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        limit: {
          type: SchemaType.NUMBER,
          description: "取得する最大件数（デフォルト5）",
        },
      },
    },
  },
  {
    name: "get_point_balance",
    description: "現在のポイント残高を取得する。子供がポイントについて聞いた時に使う",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {},
    },
  },
  {
    name: "get_today_progress",
    description: "今日の宿題の進捗を取得する。子供が進捗を聞いた時に使う",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {},
    },
  },
];

export class ChatResponder {
  private genai: GoogleGenerativeAI;
  private contexts = new Map<string, ChatMessage[]>();
  private lastInteraction = new Map<string, number>();
  private spreadsheetId: string;

  constructor(spreadsheetId?: string) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error("GEMINI_API_KEY is not set");
    this.genai = new GoogleGenerativeAI(apiKey);
    this.spreadsheetId = spreadsheetId ?? process.env.SPREADSHEET_ID ?? "";
  }

  /** チャンネル+ユーザーの複合キー */
  private key(channelId: string, userId: string): string {
    return `${channelId}:${userId}`;
  }

  /** ユーザーの会話コンテキストを取得（期限切れを除去） */
  private getContext(channelId: string, userId: string): ChatMessage[] {
    const k = this.key(channelId, userId);
    const ctx = this.contexts.get(k) ?? [];
    const now = Date.now();
    const valid = ctx.filter((m) => now - m.timestamp < CONTEXT_TTL_MS);
    this.contexts.set(k, valid);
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
- true: 直前の会話の流れを受けた発言、ドープ師匠に話しかけている、質問への返答、StudyDopeやドープ師匠の仕組みについての質問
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
    const usage = result.response.usageMetadata;
    const classifyIn = usage?.promptTokenCount ?? 0;
    const classifyOut = usage?.candidatesTokenCount ?? 0;
    const classifyCost = (classifyIn / 1_000_000) * 0.075 + (classifyOut / 1_000_000) * 0.3;

    const parsed = JSON.parse(result.response.text()) as {
      isRelevant?: boolean;
      isStudy?: boolean;
    };
    console.log(
      `[chat:classify] in:${classifyIn} out:${classifyOut} $${classifyCost.toFixed(4)} → relevant:${parsed.isRelevant} study:${parsed.isStudy}`,
    );
    return {
      isRelevant: parsed.isRelevant ?? false,
      isStudy: parsed.isStudy ?? false,
    };
  }

  /** 優先度に応じたポイント数を返す */
  private pointsForPriority(priority: string): number {
    if (priority === "normal") return 3;
    if (priority === "bonus") return 10;
    if (priority === "bigup") return 10;
    return 0;
  }

  /** function call を実行して結果を返す */
  private async executeFunctionCall(name: string, args: Record<string, unknown>): Promise<string> {
    if (name === "get_available_tasks") {
      const limit = (args.limit as number) || 5;
      const { getTodayHomework, getUpcomingTasks } = await import("./daily-homework.js");
      const hw = await getTodayHomework(this.spreadsheetId);

      const mustTotal = hw.must.length;
      const mustRemainingTasks = hw.must.filter((t) => t.status !== "完了");
      const allMustCompleted = mustTotal > 0 && mustRemainingTasks.length === 0;
      const mustGate = mustTotal > 0 && !allMustCompleted;

      // Mustがまだ残っているならMust優先で案内し、BIGUP等は出さない
      if (mustGate) {
        const remaining = mustRemainingTasks.slice(0, limit).map((t) => ({
          subject: t.subject,
          partName: t.partName,
          minutes: t.estimatedMinutes,
          priority: t.priority,
        }));
        return JSON.stringify({
          mustRemaining: remaining,
          mustGate: true,
          message: "まずは今日のマストを片付けな。終わったらBIGUPでポイント稼げるぜ",
        });
      }

      // 今日のNormalの未完了タスク
      const normalTasks = hw.normal
        .filter((t) => t.status !== "完了")
        .map((t) => ({
          subject: t.subject,
          partName: t.partName,
          minutes: t.estimatedMinutes,
          priority: t.priority,
          points: this.pointsForPriority(t.priority),
        }));

      // BIGUPはMust全完了 or Must無しのときだけ案内（過去のやり残し含む）
      const bigupTasks = hw.bigup
        .filter((t) => t.status !== "完了")
        .map((t) => ({
          subject: t.subject,
          partName: t.partName,
          minutes: t.estimatedMinutes,
          priority: t.priority,
          points: this.pointsForPriority(t.priority),
          note: t.note ?? "",
        }));

      // 今日のBonusの未完了タスク
      const bonusTasks = hw.bonus
        .filter((t) => t.status !== "完了")
        .map((t) => ({
          subject: t.subject,
          partName: t.partName,
          minutes: t.estimatedMinutes,
          priority: t.priority,
          points: this.pointsForPriority(t.priority),
        }));

      const allTodayTasks = [...normalTasks, ...bigupTasks, ...bonusTasks].slice(0, limit);

      // 今日のタスクが全完了なら先取りタスクも提案
      const allDone = [...hw.must, ...hw.normal, ...hw.bonus, ...hw.bigup].every(
        (t) => t.status === "完了",
      );
      let upcomingList: typeof normalTasks = [];
      if (allDone || allTodayTasks.length === 0) {
        const upcoming = await getUpcomingTasks(this.spreadsheetId);
        upcomingList = upcoming.slice(0, limit).map((t) => ({
          subject: t.subject,
          partName: t.partName,
          minutes: t.estimatedMinutes,
          priority: t.priority,
          points: this.pointsForPriority(t.priority),
        }));
      }

      if (allTodayTasks.length === 0 && upcomingList.length === 0)
        return JSON.stringify({ tasks: [], message: "やれるタスクはもうないぜ！全部クリア済みだ" });

      return JSON.stringify({
        todayTasks: allTodayTasks,
        upcomingTasks: upcomingList,
        allTodayDone: allDone,
        allMustCompleted,
      });
    }

    if (name === "get_point_balance") {
      const { getBalance } = await import("./reward.js");
      const balance = await getBalance(this.spreadsheetId);
      return JSON.stringify({ balance, switchMinutes: balance });
    }

    if (name === "get_today_progress") {
      const { getTodayHomework } = await import("./daily-homework.js");
      const hw = await getTodayHomework(this.spreadsheetId);
      const mustDone = hw.must.filter((t) => t.status === "完了").length;
      const mustTotal = hw.must.length;
      const normalDone = hw.normal.filter((t) => t.status === "完了").length;
      const bonusDone = hw.bonus.filter((t) => t.status === "完了").length;
      return JSON.stringify({
        must: { done: mustDone, total: mustTotal },
        normal: { done: normalDone, total: hw.normal.length },
        bonus: { done: bonusDone, total: hw.bonus.length },
        bigup: { done: hw.bigup.filter((t) => t.status === "完了").length, total: hw.bigup.length },
        allMustCompleted: mustDone === mustTotal && mustTotal > 0,
      });
    }

    return JSON.stringify({ error: "unknown function" });
  }

  /**
   * メンションなしで自動応答すべきかどうか
   * - 最後のやりとりから5分以内
   */
  shouldAutoReply(channelId: string, userId: string): boolean {
    const lastTime = this.lastInteraction.get(this.key(channelId, userId));
    if (!lastTime) return false;
    return Date.now() - lastTime < AUTO_REPLY_TTL_MS;
  }

  /**
   * 自動応答の候補メッセージを判定して応答（無関係なら null を返す）
   */
  async tryReply(channelId: string, userId: string, text: string): Promise<string | null> {
    const context = this.getContext(channelId, userId);
    const { isRelevant, isStudy } = await this.classifyMessage(text, context);
    if (!isRelevant) return null;
    return this.generateReply(channelId, userId, text, context, isStudy);
  }

  /**
   * メンション・返信による確定応答（常に応答する）
   */
  async reply(channelId: string, userId: string, text: string): Promise<string> {
    const context = this.getContext(channelId, userId);
    const { isStudy } = await this.classifyMessage(text, context);
    return this.generateReply(channelId, userId, text, context, isStudy);
  }

  private async generateReply(
    channelId: string,
    userId: string,
    text: string,
    context: ChatMessage[],
    isStudy: boolean,
  ): Promise<string> {
    context.push({ role: "user", text, timestamp: Date.now() });

    const modelName = isStudy ? STUDY_MODEL : CHAT_MODEL;
    const systemInstruction = isStudy ? STUDY_SYSTEM_INSTRUCTION : CHAT_SYSTEM_INSTRUCTION;

    const model = this.genai.getGenerativeModel({
      model: modelName,
      systemInstruction,
      tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
    });
    const history = context.slice(0, -1).map((m) => ({
      role: m.role as "user" | "model",
      parts: [{ text: m.text }],
    }));
    const chat = model.startChat({ history });

    // トークン量トラッキング
    let totalInput = 0;
    let totalOutput = 0;
    const functionCalls: string[] = [];

    // 最大3回のfunction callループ
    let response = await chat.sendMessage(text);
    const trackUsage = (r: typeof response) => {
      const usage = r.response.usageMetadata;
      if (usage) {
        totalInput += usage.promptTokenCount ?? 0;
        totalOutput += usage.candidatesTokenCount ?? 0;
      }
    };
    trackUsage(response);

    for (let i = 0; i < 3; i++) {
      const candidate = response.response.candidates?.[0];
      const functionCall = candidate?.content?.parts?.find((p) => p.functionCall)?.functionCall;
      if (!functionCall) break;

      const fnArgs = (functionCall.args as Record<string, unknown>) ?? {};
      functionCalls.push(functionCall.name);
      console.log(`[chat:fn] ${functionCall.name} in: ${JSON.stringify(fnArgs)}`);
      const fnResult = await this.executeFunctionCall(functionCall.name, fnArgs);
      console.log(`[chat:fn] ${functionCall.name} out: ${fnResult}`);
      response = await chat.sendMessage([
        {
          functionResponse: {
            name: functionCall.name,
            response: JSON.parse(fnResult),
          },
        },
      ]);
      trackUsage(response);
    }

    const reply = response.response.text();

    const k = this.key(channelId, userId);
    context.push({ role: "model", text: reply, timestamp: Date.now() });
    this.contexts.set(k, context);
    this.lastInteraction.set(k, Date.now());

    // ログ出力
    const costUsd = (totalInput / 1_000_000) * 0.075 + (totalOutput / 1_000_000) * 0.3; // Flash Lite pricing
    const fnInfo = functionCalls.length > 0 ? ` fn:[${functionCalls.join(",")}]` : "";
    const userShort = text.length > 40 ? `${text.substring(0, 40)}...` : text;
    const replyShort = reply.length > 40 ? `${reply.substring(0, 40)}...` : reply;
    console.log(
      `[chat] ${modelName} in:${totalInput} out:${totalOutput} $${costUsd.toFixed(4)}${fnInfo} | "${userShort}" → "${replyShort}"`,
    );

    return reply;
  }
}
