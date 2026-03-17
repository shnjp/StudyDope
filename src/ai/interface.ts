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

// ---- AIAnalyzer インターフェース ----

export interface AIAnalyzer {
  /** テキスト目次写真を解析してパート一覧を返す */
  analyzeToc(image: ImageInput, prompt: string): Promise<TocAnalysisResult>;

  /** スケジュールPDFを解析して授業・試験日程を返す */
  analyzeSchedule(image: ImageInput, prompt: string): Promise<ScheduleAnalysisResult>;

  /** 宿題写真を解析してタスク完了状況・マーク・丸写し疑惑を返す */
  analyzeHomework(images: ImageInput[], prompt: string): Promise<HomeworkAnalysisResult>;

  /** 自然文から操作意図を解析する */
  parseOperationIntent(text: string): Promise<OperationIntent>;

  /** 自然文から訂正内容を解析する */
  parseCorrectionIntent(text: string): Promise<CorrectionIntent>;
}
