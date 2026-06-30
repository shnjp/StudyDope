import { GoogleGenerativeAI, type Part } from "@google/generative-ai";
import type {
  AIAnalyzer,
  CharacterResponse,
  CorrectionIntent,
  HomeworkAnalysisResult,
  HomeworkReportParsed,
  ImageInput,
  ImageRelevanceResult,
  OperationIntent,
  SapixMasterSchedule,
  SapixTimetable,
  ScheduleAnalysisResult,
  TocAnalysisResult,
} from "./interface.js";

const MODEL = "gemini-3.1-pro-preview";

// https://ai.google.dev/pricing (Gemini 2.5 Pro)
const PRICE_INPUT_PER_1M = 1.25; // USD (≤200K tokens)
const PRICE_OUTPUT_PER_1M = 10.0; // USD (≤200K tokens)

export type GeminiUsage = {
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
};

function createClient(): GoogleGenerativeAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not set");
  }
  return new GoogleGenerativeAI(apiKey);
}

function imageTopart(image: ImageInput): Part {
  if (image.type === "url") {
    return {
      fileData: { mimeType: "image/jpeg", fileUri: image.url },
    };
  }
  return {
    inlineData: { mimeType: image.mimeType, data: image.data },
  };
}

export class GeminiAnalyzer implements AIAnalyzer {
  private genai: GoogleGenerativeAI;
  private inputTokens = 0;
  private outputTokens = 0;

  constructor() {
    this.genai = createClient();
  }

  getUsage(): GeminiUsage {
    const estimatedCostUsd =
      (this.inputTokens / 1_000_000) * PRICE_INPUT_PER_1M +
      (this.outputTokens / 1_000_000) * PRICE_OUTPUT_PER_1M;
    return { inputTokens: this.inputTokens, outputTokens: this.outputTokens, estimatedCostUsd };
  }

  private async generateJson<T>(parts: Part[], systemInstruction: string): Promise<T> {
    const model = this.genai.getGenerativeModel({
      model: MODEL,
      systemInstruction,
      generationConfig: { responseMimeType: "application/json" },
    });
    const result = await model.generateContent({ contents: [{ role: "user", parts }] });
    const usage = result.response.usageMetadata;
    if (usage) {
      this.inputTokens += usage.promptTokenCount ?? 0;
      this.outputTokens += usage.candidatesTokenCount ?? 0;
    }
    return JSON.parse(result.response.text()) as T;
  }

  private async generateText(parts: Part[], systemInstruction: string): Promise<string> {
    const model = this.genai.getGenerativeModel({
      model: MODEL,
      systemInstruction,
      generationConfig: { temperature: 0 },
    });
    const result = await model.generateContent({ contents: [{ role: "user", parts }] });
    const usage = result.response.usageMetadata;
    if (usage) {
      this.inputTokens += usage.promptTokenCount ?? 0;
      this.outputTokens += usage.candidatesTokenCount ?? 0;
    }
    return result.response.text();
  }

  async analyzeToc(images: ImageInput[], prompt: string): Promise<TocAnalysisResult[]> {
    return this.generateJson<TocAnalysisResult[]>(
      [...images.map(imageTopart), { text: prompt }],
      `You are an AI that analyzes SAPIX (Japanese cram school) textbook images.
Multiple textbooks may be included. Return a JSON array, one entry per textbook:
[{
  "textbookId": string,
  "subject": string,
  "textbookName": string,
  "parts": [{ "name": string, "estimatedMinutes": number, "priority": "must"|"normal"|"bonus" }]
}]

## Field definitions
- textbookId: identifier on the cover (e.g. "510-05", "530-05", "52A-01")
- subject: 科目 (算数, 国語, 理科, 社会)
- textbookName: full name (e.g. "デイリーサピックス 510-05")

## CRITICAL: Task granularity rules
Only include sections where the child SOLVES PROBLEMS. Exclude all reading material, explanations, encyclopedias, and answer pages.

### 算数 (510系)
Multiple booklets per D-number. Extract these as separate parts:
MUST:
- デイリーサポート アプローチ解き直し (must) — day after class
- デイリーサポート確認編A (must) — 1 per day
- デイリーサポート確認編B (must)
- デイリーサポート確認編C (must)
- デイリーサポート確認編D (must)
- デイリーサピックス①〜⑤（☆1☆2）(must) — ~2 pages/day × 5 days, stars 1-2 only
- 計算力コンテスト [1][2][3] (must)
- 基礎力トレーニング (must) — daily 1 page
- デイリーチェック (must) — before next class
NORMAL:
- デイリーサポート復習と演習編①②③ (normal)
- 計算力コンテスト [4] (normal)
BONUS:
- デイリーサピックス☆3問題 (bonus) — star-3 problems from main textbook
- 入試問題に挑戦・思考力の養成 (bonus)
EXCLUDE: コトノハ (reading)

### 国語 (52A/52B系)
Extract these as separate parts:
- 漢字の学習 (must) — split across days
- 言葉ナビ (must) — split across days
- デイリーチェック (must)
EXCLUDE: 知の冒険 (optional, not always present)

### 理科 (530系)
Extract these as separate parts:
- 確認問題 (must)
- 発展問題 (normal)
- ポイントチェック (must)
- デイリーステップ (must) — daily 1 question
- デイリーチェック (must)
EXCLUDE: 理科の図鑑, テーマ1〜3 (reading)

### 社会 (540系)
Extract these as separate parts:
- デイリーステップ (must)
- 授業の確認問題・基礎編 (must)
- 授業の確認問題・発展編 (normal)
- 授業の確認問題・実戦編 (bonus)
- デイリーチェック (must)
EXCLUDE: テーマ学習 (reading), 解答と解説`,
    );
  }

  async analyzeSchedule(image: ImageInput, prompt: string): Promise<ScheduleAnalysisResult> {
    return this.generateJson<ScheduleAnalysisResult>(
      [imageTopart(image), { text: prompt }],
      `You are an AI that analyzes a study schedule PDF image.
Return JSON matching this schema:
{ "textbookId": string, "lessons": [{ "date": "YYYY-MM-DD", "type": "lesson"|"exam"|"other", "note": string }] }`,
    );
  }

  async verifyImageRelevance(
    images: ImageInput[],
    claimedText: string,
    expectedTasks: string[],
  ): Promise<ImageRelevanceResult> {
    const taskList = expectedTasks.map((t) => `- ${t}`).join("\n");
    return this.generateJson<ImageRelevanceResult>(
      [
        ...images.map(imageTopart),
        { text: `子供のメッセージ: 「${claimedText}」\n\n対象タスク:\n${taskList}` },
      ],
      `You are an AI that verifies whether a photo matches what a child claimed in a chat message.
The child is doing homework for SAPIX (Japanese cram school). They send a photo as proof of completion.

Your job: determine if the photo content is RELEVANT to the claimed tasks.

Return JSON:
{ "relevant": boolean, "description": string, "mismatchReason": string | undefined }

Rules:
- relevant: true if the photo shows homework/study material that plausibly matches the claimed subject or tasks
- description: brief description of what the photo actually shows (in Japanese)
- mismatchReason: if relevant=false, explain why the photo doesn't match (in Japanese). Omit if relevant=true.

Examples of IRRELEVANT photos:
- A selfie or pet photo instead of homework
- Math homework photo when the child claimed to finish 国語 (Japanese)
- A completely blank page
- A screenshot of a game or unrelated app

Be lenient: if the photo shows ANY study material related to the claimed subject, mark as relevant.
Different pages/sections within the same subject are fine.`,
    );
  }

  async analyzeHomework(images: ImageInput[], prompt: string): Promise<HomeworkAnalysisResult> {
    const parts: Part[] = [...images.map(imageTopart), { text: prompt }];
    return this.generateJson<HomeworkAnalysisResult>(
      parts,
      `You are an AI that analyzes photos of completed homework for a Japanese cram school (SAPIX).
The user prompt contains today's task list. Match the photo content to the most likely task(s).

Return JSON matching this schema:
{ "tasks": [{ "partName": string, "completed": boolean, "hasErrorMark": boolean, "suspectedCopying": boolean }] }

Rules:
- partName: MUST be one of the task names provided in the prompt. Use the exact string.
- completed: true if the work appears to be done (writing visible, problems attempted)
- hasErrorMark: true if ❌ or △ marks are visible (incorrect answers the child needs to review)
- suspectedCopying: true if the handwriting looks unnaturally neat/perfect or answers appear copied verbatim from an answer key with no work shown

Only include tasks that are clearly visible in the photo. If the photo is unclear or doesn't match any task, return an empty tasks array.`,
    );
  }

  async parseOperationIntent(text: string): Promise<OperationIntent> {
    return this.generateJson<OperationIntent>(
      [{ text }],
      `You are an AI that parses Japanese natural language into a structured operation intent.
Return JSON matching one of these schemas:
- { "action": "register_toc", "subject": string }
- { "action": "register_schedule", "subject": string }
- { "action": "reschedule" }
- { "action": "use_points", "minutes": number }
- { "action": "unknown", "raw": string }`,
    );
  }

  async parseCorrectionIntent(text: string): Promise<CorrectionIntent> {
    return this.generateJson<CorrectionIntent>(
      [{ text }],
      `You are an AI that parses Japanese natural language into a task correction.
Return JSON matching this schema:
{ "taskNumber": number, "newMinutes": number }`,
    );
  }

  async parseHomeworkReport(text: string, remainingTasks: string[]): Promise<HomeworkReportParsed> {
    const taskList = remainingTasks.map((t) => `- ${t}`).join("\n");
    return this.generateJson<HomeworkReportParsed>(
      [{ text: `子供のメッセージ: 「${text}」\n\n今日の未完了タスク:\n${taskList}` }],
      `You are an AI that parses a Japanese child's homework completion report.
The child sends a message saying they finished some homework. Match it to the task list.

Return JSON:
{ "matchedTasks": string[], "subject": string | null, "unclear": boolean, "unmatchedItems": string[] }

Rules:
- matchedTasks: task names from the provided list that the child claims to have finished. Use EXACT strings from the list.
- subject: the subject name if identifiable (算数/国語/理科/社会), null if unclear
- unclear: true ONLY if you cannot determine any subject or task at all
- unmatchedItems: specific homework items the reporter clearly claims to have finished but which do NOT correspond to ANY task in the provided list. Use the reporter's own wording. Return [] if everything mentioned is covered by matchedTasks/subject, or if no concrete item is named. Never include items already covered by matchedTasks or a subject-level match.

Examples:
- "さんすうおわった" → match ALL 算数 tasks, subject="算数"
- "算数の総合問題やった" → match only 総合問題 tasks in 算数
- "理科と社会やった" → match ALL 理科 and 社会 tasks
- "デイリーステップだけ" → match all tasks named デイリーステップ across subjects
- "おわった" (no subject hint) → unclear=true
- "全部やった" → match ALL remaining tasks
- "算数の総合問題と漢字ドリルやった" where 漢字ドリル is NOT in the list → match 算数 総合問題 into matchedTasks, and put "漢字ドリル" into unmatchedItems

Common SAPIX abbreviations (match these to full task names in the list):
- 基礎トレ / きそトレ → 基礎力トレーニング
- デイステ → デイリーステップ
- デイチェ / デイリチェ → デイリーチェック
- デイサピ → デイリーサピックス
- デイサポ → デイリーサポート
- 計コン → 計算力コンテスト

Handle: hiragana (さんすう=算数), casual speech, abbreviations, multiple subjects in one message.`,
    );
  }

  async generateCharacterResponse(context: string): Promise<CharacterResponse> {
    return this.generateJson<CharacterResponse>(
      [{ text: context }],
      `You are "ドープ師匠" — a rapper character Discord bot that motivates a child to do homework.
Your style: hip-hop slang, rhyming, energetic, supportive but firm. Mix Japanese with English words.
Use emoji sparingly but effectively (🎤🔥💪📸👊🎉).

Generate a short response message (1-3 lines) based on the context provided.
Return JSON: { "message": string }

Keep it varied — don't repeat the same phrases. Be creative with your encouragement.`,
    );
  }

  async analyzeSapixMasterSchedule(
    schedulePdf: ImageInput,
    prompt: string,
  ): Promise<SapixMasterSchedule> {
    return this.generateJson<SapixMasterSchedule>(
      [imageTopart(schedulePdf), { text: prompt }],
      `You are an AI that analyzes a SAPIX (Japanese cram school) annual schedule PDF.
Extract all lesson dates with D-numbers, test schedules, and special periods.
Return JSON matching this schema:
{
  "schoolYear": number,
  "grade": string,
  "school": string,
  "lessonDates": [{ "date": "YYYY-MM-DD", "dayOfWeek": string, "dNumber": string }],
  "tests": [{
    "name": string,
    "date": "YYYY-MM-DD",
    "dayOfWeek": string,
    "timeRange": string,
    "scope": string,
    "newCourseStartDate": "YYYY-MM-DD" | null,
    "textbookRanges": string[] | null
  }],
  "specialPeriods": [{ "name": string, "startDate": "YYYY-MM-DD", "endDate": "YYYY-MM-DD", "notes": string | null }]
}
Use Japanese for all string values. Date format must be YYYY-MM-DD.`,
    );
  }

  async analyzeSapixTimetableWithModel(
    timetablePdf: ImageInput,
    model: string,
  ): Promise<SapixTimetable> {
    const gemini = this.genai.getGenerativeModel({
      model,
      generationConfig: { responseMimeType: "application/json", temperature: 0 },
      systemInstruction: `あなたはSAPIX（学習塾）の時間割PDFを解析するAIです。
このPDFはコンピューター生成のため、テキストは完全に正確です。

【表の構造】
- 1行目はヘッダー行で、左から順に「月」「火」「水」「木」「金」（またはその一部）の曜日名が並ぶ
- 左端の列にクラス名（例: 6A, 5B, 4α）が記載されている
- 太い罫線で囲まれた1つのブロックに複数のクラスが含まれる場合、そのブロック内のクラスは全て同じ時間割を共有している
- 科目セル（国語A, 国語B, 算数A, 算数B, 理科, 社会 など）は、その科目が行われる曜日の列の下に配置されている
- 科目が属する曜日は、その科目セルのX座標（横位置）が最も近い曜日ヘッダーの列で決まる

【出力形式】
以下のJSONスキーマに従って出力してください:
{
  "school": string,
  "grade": string,
  "classes": [
    {
      "className": string,
      "schedule": [
        { "dayOfWeek": string, "subjects": string[] }
      ]
    }
  ]
}
- school: 校舎名（例: "東麻布校"）
- grade: 学年（例: "4〜6年生"）
- className: クラス名は半角英数（例: "5B", "4α"）
- dayOfWeek: 1文字の曜日（"月" "火" "水" "木" "金"）
- subjects: 科目名の配列（全角表記、例: ["国語A", "国語B"]）`,
    });

    const result = await gemini.generateContent({
      contents: [
        {
          role: "user",
          parts: [imageTopart(timetablePdf), { text: "時間割を全クラス分抽出してください。" }],
        },
      ],
    });
    const usage = result.response.usageMetadata;
    if (usage) {
      this.inputTokens += usage.promptTokenCount ?? 0;
      this.outputTokens += usage.candidatesTokenCount ?? 0;
    }
    return JSON.parse(result.response.text()) as SapixTimetable;
  }

  async analyzeSapixTimetableRaw(images: ImageInput[]): Promise<string> {
    return this.generateText(
      [...images.map(imageTopart), { text: "時間割を読み取ってください。" }],
      `この画像は塾の時間割表です。

まず校舎名と学年を答えてください:
school\t（校舎名）
grade\t（学年）

次に2段階で答えてください。

【ステップ1】クラス名と科目セルを直接囲む内側の罫線ごとに1グループとして列挙してください。同じ学年でも別の罫線で囲まれていれば別グループです:
group\tグループ番号\tクラス名（カンマ区切り）

【ステップ2】各グループの曜日ごとの科目を列挙してください。
グループ内の全セルに書かれた科目を全て集めて1つのリストにしてください:
schedule\tグループ番号\t曜日\t科目（カンマ区切り）

- 曜日は1文字（月火水木金土日）
- コードブロック（\`\`\`）は使わない`,
    );
  }

  async analyzeSapixTimetable(images: ImageInput[]): Promise<SapixTimetable> {
    return parseTimetableTsv(await this.analyzeSapixTimetableRaw(images));
  }
}

export function parseTimetableTsv(tsv: string): SapixTimetable {
  const cleaned = tsv.replace(/```[\w]*\n?/g, "").trim();
  const lines = cleaned
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  let school = "";
  let grade = "";
  // group番号 → クラス名リスト
  const groupClasses = new Map<string, string[]>();
  // group番号 → 曜日 → 科目リスト
  const groupSchedule = new Map<string, Map<string, string[]>>();
  // フォールバック: 旧形式 クラス → 曜日 → 科目
  const classMap = new Map<string, Map<string, string[]>>();

  for (const line of lines) {
    const cols = line.split("\t");
    if (cols[0] === "school") {
      school = cols[1]?.trim() ?? "";
      continue;
    }
    if (cols[0] === "grade") {
      grade = cols[1]?.trim() ?? "";
      continue;
    }

    if (cols[0] === "group" && cols.length >= 3) {
      const groupId = cols[1].trim();
      const classes = cols[2]
        .split(",")
        .map((c) => c.trim().replace(/\s+/g, ""))
        .filter(Boolean);
      groupClasses.set(groupId, classes);
      continue;
    }

    if (cols[0] === "schedule" && cols.length >= 4) {
      const groupId = cols[1].trim();
      const dayOfWeek = cols[2].trim();
      const subjects = cols[3]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (!groupSchedule.has(groupId)) groupSchedule.set(groupId, new Map());
      groupSchedule.get(groupId)!.set(dayOfWeek, subjects);
      continue;
    }

    // フォールバック: 旧形式 クラス\t曜日\t科目
    if (cols.length < 3) continue;
    if (cols[1].trim() === "曜日") continue;
    const classes = cols[0]
      .split(",")
      .map((c) => c.trim().replace(/\s+/g, ""))
      .filter(Boolean);
    const dayOfWeek = cols[1].trim();
    const subjects = cols[2]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!classes.length || !dayOfWeek || !subjects.length) continue;
    for (const className of classes) {
      if (!classMap.has(className)) classMap.set(className, new Map());
      classMap.get(className)!.set(dayOfWeek, subjects);
    }
  }

  // グループ形式が使われていればそちらを優先
  if (groupClasses.size > 0) {
    for (const [groupId, classes] of groupClasses) {
      const schedule = groupSchedule.get(groupId) ?? new Map<string, string[]>();
      for (const className of classes) {
        if (!classMap.has(className)) classMap.set(className, new Map());
        for (const [day, subjects] of schedule) {
          classMap.get(className)!.set(day, subjects);
        }
      }
    }
  }

  const classes = Array.from(classMap.entries()).map(([className, days]) => ({
    className,
    schedule: Array.from(days.entries()).map(([dayOfWeek, subjects]) => ({ dayOfWeek, subjects })),
  }));

  return { school, grade, classes };
}
