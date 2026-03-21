import type { SapixMasterSchedule } from "../ai/interface.js";
import { appendSheet } from "./spreadsheet.js";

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
