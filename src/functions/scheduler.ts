import { appendSheet, readSheet } from "./spreadsheet.js";

const SCHEDULE_SHEET = "年間スケジュール";
const TEXTBOOK_SHEET = "もらったテキスト";
const HOMEWORK_SHEET = "子供の宿題";
const SETTINGS_SHEET = "設定";

/** もらったテキストの1行 */
export type TextbookRow = {
  textbookId: string;
  subject: string;
  textbookName: string;
  partNumber: string;
  partName: string;
  estimatedMinutes: number;
  priority: "must" | "normal" | "bonus";
};

/** 年間スケジュールの1行 */
export type CalendarDay = {
  date: string;
  dayOfWeek: string;
  dayType: string;
  note: string;
};

/** スケジュール結果の1割り当て */
export type Assignment = {
  date: string;
  subject: string;
  textbookId: string;
  partName: string;
  estimatedMinutes: number;
  priority: string;
};

/** スケジュール結果 */
export type ScheduleResult = {
  assignments: Assignment[];
  unassigned: { partName: string; subject: string; reason: string }[];
};

/** 毎日系タスクのキーワード */
const DAILY_TASK_KEYWORDS = [
  "デイリーステップ",
  "基礎力トレーニング",
  "漢字の学習",
  "言葉ナビ",
  "知の冒険",
];

function isDailyTask(partName: string): boolean {
  return DAILY_TASK_KEYWORDS.some((kw) => partName.includes(kw));
}

// ---- ローカル日付ユーティリティ（JSTセーフ） ----

export function formatLocalDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** 日付範囲を生成（startDate含む、endDate含まない） */
export function generateDateRange(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  const current = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  while (current < end) {
    dates.push(formatLocalDate(current));
    current.setDate(current.getDate() + 1);
  }
  return dates;
}

// ---- データ読み込み ----

/** 設定シートから日程タイプ定義を読む */
export async function readDayTypeLimits(spreadsheetId: string): Promise<Map<string, number>> {
  const rows = await readSheet(spreadsheetId, `${SETTINGS_SHEET}!A14:C18`);
  const map = new Map<string, number>();
  for (const row of rows) {
    if (row[0] && row[2]) {
      map.set(row[0], Number.parseInt(row[2], 10));
    }
  }
  return map;
}

/** 年間スケジュールを読む */
export async function readCalendar(spreadsheetId: string): Promise<CalendarDay[]> {
  const rows = await readSheet(spreadsheetId, `${SCHEDULE_SHEET}!A:D`);
  return rows
    .slice(1)
    .filter((r) => r[0])
    .map((r) => ({
      date: r[0],
      dayOfWeek: r[1] ?? "",
      dayType: r[2] ?? "",
      note: r[3] ?? "",
    }));
}

/** もらったテキストの全パートを読む */
export async function readTextbookParts(spreadsheetId: string): Promise<TextbookRow[]> {
  const rows = await readSheet(spreadsheetId, `${TEXTBOOK_SHEET}!A:H`);
  const parts: TextbookRow[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r[0]) continue;
    parts.push({
      textbookId: r[0],
      subject: r[1] ?? "",
      textbookName: r[2] ?? "",
      partNumber: r[3] ?? "",
      partName: r[4] ?? "",
      estimatedMinutes: Number.parseInt(r[5], 10) || 0,
      priority: (r[6] as "must" | "normal" | "bonus") ?? "normal",
    });
  }
  return parts;
}

// ---- スケジューリングロジック ----

type DaySlot = { date: string; remainingMinutes: number };

/**
 * パートを日ごとに配分する
 *
 * 方針:
 * - 毎日系タスク（デイリーステップ、基礎力トレーニング、漢字等）は全日に均等配分
 * - 通常タスクは科目ごとにまとめて、優先度順（must → normal → bonus）に前詰め
 */
export function assignPartsToDays(parts: TextbookRow[], availableDays: DaySlot[]): ScheduleResult {
  const assignments: Assignment[] = [];
  const unassigned: ScheduleResult["unassigned"] = [];
  const days = availableDays.map((d) => ({ ...d }));

  // 毎日系と通常タスクを分離
  const dailyParts = parts.filter((p) => isDailyTask(p.partName));
  const regularParts = parts.filter((p) => !isDailyTask(p.partName));

  // ---- 毎日系タスク: 日数で割って各日に配分 ----
  const activeDays = days.filter((d) => d.remainingMinutes > 0);
  for (const part of dailyParts) {
    if (activeDays.length === 0) {
      unassigned.push({
        partName: part.partName,
        subject: part.subject,
        reason: "利用可能な日がない",
      });
      continue;
    }
    const minutesPerDay = Math.ceil(part.estimatedMinutes / activeDays.length);
    for (const day of activeDays) {
      const allocated = Math.min(minutesPerDay, day.remainingMinutes);
      if (allocated > 0) {
        day.remainingMinutes -= allocated;
        assignments.push({
          date: day.date,
          subject: part.subject,
          textbookId: part.textbookId,
          partName: part.partName,
          estimatedMinutes: allocated,
          priority: part.priority,
        });
      }
    }
  }

  // ---- 通常タスク: 科目ブロック単位で配分 ----
  const priorityOrder = { must: 0, normal: 1, bonus: 2 };

  const bySubject = new Map<string, TextbookRow[]>();
  for (const part of regularParts) {
    if (!bySubject.has(part.subject)) bySubject.set(part.subject, []);
    bySubject.get(part.subject)!.push(part);
  }
  for (const group of bySubject.values()) {
    group.sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority]);
  }

  for (const [, group] of bySubject) {
    for (const part of group) {
      const day = days.find((d) => d.remainingMinutes >= part.estimatedMinutes);
      if (day) {
        day.remainingMinutes -= part.estimatedMinutes;
        assignments.push({
          date: day.date,
          subject: part.subject,
          textbookId: part.textbookId,
          partName: part.partName,
          estimatedMinutes: part.estimatedMinutes,
          priority: part.priority,
        });
      } else {
        unassigned.push({
          partName: part.partName,
          subject: part.subject,
          reason: "時間枠に収まらなかった",
        });
      }
    }
  }

  return { assignments, unassigned };
}

/**
 * カレンダーの日程タイプから利用可能時間を算出
 * 設定に定義されたタイプのみ学習可能。それ以外（テスト名等）は0分。
 */
export function buildAvailableDays(
  dateRange: string[],
  calendarMap: Map<string, string>,
  dayTypeLimits: Map<string, number>,
): DaySlot[] {
  return dateRange.map((date) => {
    const dayType = calendarMap.get(date);
    let remainingMinutes: number;
    if (!dayType) {
      remainingMinutes = dayTypeLimits.get("平日") ?? 120;
    } else if (dayTypeLimits.has(dayType)) {
      remainingMinutes = dayTypeLimits.get(dayType)!;
    } else {
      remainingMinutes = 0;
    }
    return { date, remainingMinutes };
  });
}

/**
 * スケジュールを生成して「子供の宿題」シートに書き込む
 */
export async function generateSchedule(
  spreadsheetId: string,
  startDate: string,
  endDate: string,
): Promise<ScheduleResult> {
  const [dayTypeLimits, calendar, parts] = await Promise.all([
    readDayTypeLimits(spreadsheetId),
    readCalendar(spreadsheetId),
    readTextbookParts(spreadsheetId),
  ]);

  const calendarMap = new Map<string, string>();
  for (const day of calendar) {
    calendarMap.set(day.date, day.dayType);
  }

  const dateRange = generateDateRange(startDate, endDate);
  const availableDays = buildAvailableDays(dateRange, calendarMap, dayTypeLimits);
  const result = assignPartsToDays(parts, availableDays);

  // 「子供の宿題」シートに日付順で追記
  const sorted = [...result.assignments].sort((a, b) => a.date.localeCompare(b.date));
  const rows = sorted.map((a) => [
    a.date, // A: 予定日
    a.subject, // B: 科目
    a.textbookId, // C: テキスト番号
    a.partName, // D: パート名
    String(a.estimatedMinutes), // E: 見込み時間（分）
    a.priority, // F: 優先度
    "未着手", // G: ステータス
    "", // H: 完了日時
    "", // I: 備考
  ]);

  if (rows.length > 0) {
    await appendSheet(spreadsheetId, `${HOMEWORK_SHEET}!A:I`, rows);
  }

  return result;
}
