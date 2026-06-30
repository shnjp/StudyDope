/** 画像データ（URL または base64） */
export type ImageInput =
  | { type: "url"; url: string }
  | { type: "base64"; data: string; mimeType: string };

// ---- 目次解析 ----

export interface TocPart {
  name: string;
  estimatedMinutes: number;
  priority: "must" | "normal" | "bonus";
}

export interface TocAnalysisResult {
  textbookId: string;
  subject: string;
  textbookName: string;
  parts: TocPart[];
}

// ---- スケジュールPDF解析 ----

export interface ScheduleLesson {
  date: string; // YYYY-MM-DD
  type: "lesson" | "exam" | "other";
  note?: string;
}

export interface ScheduleAnalysisResult {
  textbookId: string;
  lessons: ScheduleLesson[];
}

// ---- 画像内容の関連性チェック ----

export interface ImageRelevanceResult {
  /** 画像がチャット内容と関連しているか */
  relevant: boolean;
  /** 画像に写っている内容の要約 */
  description: string;
  /** 不一致の場合の理由 */
  mismatchReason?: string;
}

// ---- 宿題写真解析 ----

export interface HomeworkTask {
  partName: string;
  completed: boolean;
  hasErrorMark: boolean; // ❌ または △ マーク
  suspectedCopying: boolean;
}

export interface HomeworkAnalysisResult {
  tasks: HomeworkTask[];
}

// ---- 自然文の操作意図解析 ----

export type OperationIntent =
  | { action: "register_toc"; subject: string }
  | { action: "register_schedule"; subject: string }
  | { action: "reschedule" }
  | { action: "use_points"; minutes: number }
  | { action: "unknown"; raw: string };

// ---- 自然文の訂正内容解析 ----

export interface CorrectionIntent {
  taskNumber: number;
  newMinutes: number;
}

// ---- SAPIXスケジュール解析 ----

/** 年間スケジュールPDFから抽出: 日付×Dナンバー */
export type SapixLessonDate = {
  date: string; // "2026-02-09"
  dayOfWeek: string; // "月"
  dNumber: string; // "D01"
};

export type SapixTest = {
  name: string; // "3月度組分けテスト"
  date: string; // "2026-03-08"
  dayOfWeek: string; // "日"
  timeRange: string; // "13:30〜16:30"
  scope: string; // "実力テストですので..."
  newCourseStartDate?: string; // "2026-03-28" (新コース開始日)
  textbookRanges?: string[]; // ["デイリーサピックス №01〜05"]
};

export type SapixSpecialPeriod = {
  name: string; // "春期講習"
  startDate: string; // "2026-03-28"
  endDate: string; // "2026-04-02"
  notes?: string; // "※3/31(火)は休講"
};

export type SapixMasterSchedule = {
  schoolYear: number;
  grade: string; // "5年生"
  school: string; // "東麻布校"
  lessonDates: SapixLessonDate[];
  tests: SapixTest[];
  specialPeriods: SapixSpecialPeriod[];
};

/** 時間割PDFから抽出: 全クラスの曜日×科目（クラスは随時変わるため全クラス分を保持） */
export type SapixClassDay = {
  dayOfWeek: string; // "月"
  subjects: string[]; // ["国語A", "国語B"]
};

export type SapixClassTimetable = {
  className: string; // "5B"
  schedule: SapixClassDay[];
};

export type SapixTimetable = {
  school: string; // "東麻布校"
  grade: string; // "4〜6年生"
  classes: SapixClassTimetable[];
};

// ---- 宿題完了報告の自然文解析 ----

export interface HomeworkReportParsed {
  /** マッチしたタスクのパート名（タスクリストの中から選ばれる） */
  matchedTasks: string[];
  /** 特定できた科目名（null = 不明） */
  subject: string | null;
  /** 判定が曖昧で聞き返しが必要 */
  unclear: boolean;
  /** 報告されたがタスクリストに見つからなかった項目（認識できなかったもの・報告者の表現のまま） */
  unmatchedItems?: string[];
}

// ---- キャラクター応答生成 ----

export interface CharacterResponse {
  message: string;
}

// ---- AIAnalyzer インターフェース ----

export interface AIAnalyzer {
  /** テキスト目次写真を解析してテキストごとのパート一覧を返す（複数テキスト対応） */
  analyzeToc(images: ImageInput[], prompt: string): Promise<TocAnalysisResult[]>;

  /** スケジュールPDFを解析して授業・試験日程を返す */
  analyzeSchedule(image: ImageInput, prompt: string): Promise<ScheduleAnalysisResult>;

  /** 画像がチャット内容（科目・タスク）と関連しているか検証する */
  verifyImageRelevance(
    images: ImageInput[],
    claimedText: string,
    expectedTasks: string[],
  ): Promise<ImageRelevanceResult>;

  /** 宿題写真を解析してタスク完了状況・マーク・丸写し疑惑を返す */
  analyzeHomework(images: ImageInput[], prompt: string): Promise<HomeworkAnalysisResult>;

  /** 自然文から操作意図を解析する */
  parseOperationIntent(text: string): Promise<OperationIntent>;

  /** 自然文から訂正内容を解析する */
  parseCorrectionIntent(text: string): Promise<CorrectionIntent>;

  /** 子供の自然文メッセージから完了報告を解析する */
  parseHomeworkReport(text: string, remainingTasks: string[]): Promise<HomeworkReportParsed>;

  /** ドープ師匠のキャラクターで応答メッセージを生成する */
  generateCharacterResponse(context: string): Promise<CharacterResponse>;

  /** SAPIXの年間スケジュールPDFを解析して日付×Dナンバー・テスト・特別講習を返す */
  analyzeSapixMasterSchedule(schedulePdf: ImageInput, prompt: string): Promise<SapixMasterSchedule>;

  /** SAPIXの時間割画像（PDF→PNG変換済み）を解析して全クラスの曜日×科目を返す */
  analyzeSapixTimetable(images: ImageInput[]): Promise<SapixTimetable>;
}
