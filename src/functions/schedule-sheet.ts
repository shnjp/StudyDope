import type { SapixClassTimetable, SapixMasterSchedule } from "../ai/interface.js";
import { appendSheet, readSheet } from "./spreadsheet.js";
import {
  type GeneratedTextbookPart,
  SUBJECT_TO_PREFIXES,
  generateTextbookParts,
} from "./textbook-template.js";

const SHEET_NAME = "年間スケジュール";

const DAY_OF_WEEK = ["日", "月", "火", "水", "木", "金", "土"] as const;

function dateToDayOfWeek(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00`);
  return DAY_OF_WEEK[d.getDay()];
}

export async function writeSapixScheduleToSheet(
  spreadsheetId: string,
  schedule: SapixMasterSchedule,
): Promise<{ calendarRows: number }> {
  type CalendarRow = { date: string; dayOfWeek: string; type: string; note: string };
  const calendarEntries: CalendarRow[] = [];

  for (const lesson of schedule.lessonDates) {
    calendarEntries.push({
      date: lesson.date,
      dayOfWeek: lesson.dayOfWeek,
      type: "塾あり",
      note: lesson.dNumber,
    });
  }

  for (const test of schedule.tests) {
    const note = [test.timeRange, test.scope].filter(Boolean).join(" ");
    calendarEntries.push({
      date: test.date,
      dayOfWeek: dateToDayOfWeek(test.date),
      type: test.name,
      note,
    });
  }

  for (const period of schedule.specialPeriods) {
    calendarEntries.push({
      date: period.startDate,
      dayOfWeek: dateToDayOfWeek(period.startDate),
      type: period.name,
      note: period.notes ?? "",
    });
  }

  const validEntries = calendarEntries.filter((e) => e.date);
  validEntries.sort((a, b) => a.date.localeCompare(b.date));

  const calendarRows: string[][] = validEntries.map((e) => [e.date, e.dayOfWeek, e.type, e.note]);

  if (calendarRows.length > 0) {
    await appendSheet(spreadsheetId, `${SHEET_NAME}!A:D`, calendarRows);
  }

  return { calendarRows: validEntries.length };
}

const TEXTBOOK_SHEET = "もらったテキスト";

/** 時間割の科目名を正規化（"算数A" → "算数"） */
function normalizeSubject(subject: string): string {
  return subject.replace(/[A-Z]$/, "");
}

/**
 * 年間スケジュール + 時間割 → テキストパーツを一括生成して「もらったテキスト」シートに書き込み
 *
 * 既に同じテキストID+パート名が登録済みの場合はスキップ（再実行安全）。
 *
 * @returns 新規追加された行数
 */
export async function generateAllTextbookParts(
  spreadsheetId: string,
  masterSchedule: SapixMasterSchedule,
  timetable: SapixClassTimetable,
): Promise<{ addedRows: number; skippedRows: number }> {
  // 曜日 → 科目一覧
  const dayToSubjects = new Map<string, string[]>();
  for (const entry of timetable.schedule) {
    dayToSubjects.set(entry.dayOfWeek, [...new Set(entry.subjects.map(normalizeSubject))]);
  }

  // 既存のテキストパーツを読み取り（重複チェック用）
  const existingRows = await readSheet(spreadsheetId, `${TEXTBOOK_SHEET}!A:I`);
  const existingKeys = new Set<string>();
  for (let i = 1; i < existingRows.length; i++) {
    const r = existingRows[i];
    if (r[0] && r[4]) existingKeys.add(`${r[0]}::${r[4]}`);
  }

  // 全授業日からテキストパーツを生成（同じDナンバー×科目は最初の1回のみ）
  const allParts: GeneratedTextbookPart[] = [];
  const generatedDNumberSubjects = new Set<string>();
  for (const lesson of masterSchedule.lessonDates) {
    const dow = dateToDayOfWeek(lesson.date);
    const subjects = dayToSubjects.get(dow);
    if (!subjects) continue;

    for (const subject of subjects) {
      if (!SUBJECT_TO_PREFIXES[subject]) continue;
      const key = `${lesson.dNumber}::${subject}`;
      if (generatedDNumberSubjects.has(key)) continue;
      generatedDNumberSubjects.add(key);
      const parts = generateTextbookParts(subject, lesson.dNumber, lesson.date);
      allParts.push(...parts);
    }
  }

  // 重複を除外
  const newParts = allParts.filter((p) => !existingKeys.has(`${p.textbookId}::${p.partName}`));

  if (newParts.length === 0) {
    return { addedRows: 0, skippedRows: allParts.length };
  }

  // シートに書き込み: A=テキストID, B=科目, C=テキスト名, D=パート番号, E=パート名, F=見込み時間, G=優先度, H=ステータス, I=解禁日
  const rows = newParts.map((p) => [
    p.textbookId,
    p.subject,
    p.textbookName,
    p.partNumber,
    p.partName,
    String(p.estimatedMinutes),
    p.priority,
    "未着手",
    p.releaseDate,
  ]);

  await appendSheet(spreadsheetId, `${TEXTBOOK_SHEET}!A:I`, rows);
  return { addedRows: newParts.length, skippedRows: allParts.length - newParts.length };
}
