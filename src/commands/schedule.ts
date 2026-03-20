import { readFileSync } from "node:fs";
import { Command } from "commander";
import { GeminiAnalyzer } from "../ai/gemini.js";
import type { SapixMasterSchedule, SapixTimetable } from "../ai/interface.js";
import { parseSapixTimetablePdf } from "../sapix/parse-timetable-pdf.js";

function readPdfAsBase64(filePath: string): string {
  return readFileSync(filePath).toString("base64");
}

function formatMasterSchedule(schedule: SapixMasterSchedule, timetable: SapixTimetable): void {
  console.log(
    `\n=== SAPIX マスタースケジュール ${schedule.schoolYear}年度 ${schedule.grade} ${schedule.school} ===\n`,
  );

  console.log("[授業日程（Dナンバー×日付）]");
  for (const lesson of schedule.lessonDates) {
    console.log(`${lesson.date} (${lesson.dayOfWeek}) ${lesson.dNumber}`);
  }

  if (schedule.tests.length > 0) {
    console.log("\n[テスト・特別行事]");
    for (const test of schedule.tests) {
      const ranges = test.textbookRanges?.join(", ") ?? "";
      const newCourse = test.newCourseStartDate ? `  新コース開始: ${test.newCourseStartDate}` : "";
      const scope = test.scope ? `  範囲: ${test.scope}` : "";
      console.log(
        `${test.name.padEnd(25)} ${test.date} (${test.dayOfWeek}) ${test.timeRange}${scope}${ranges ? `  テキスト: ${ranges}` : ""}${newCourse}`,
      );
    }
  }

  if (schedule.specialPeriods.length > 0) {
    console.log("\n[特別講習]");
    for (const period of schedule.specialPeriods) {
      const notes = period.notes ? ` ${period.notes}` : "";
      console.log(`${period.name}  ${period.startDate} 〜 ${period.endDate}${notes}`);
    }
  }

  console.log("\n---\n");

  console.log(`=== SAPIX 時間割 ${timetable.grade} ${timetable.school} ===\n`);
  for (const cls of timetable.classes) {
    console.log(`[${cls.className}]`);
    for (const day of cls.schedule) {
      console.log(`  ${day.dayOfWeek}曜: ${day.subjects.join(", ")}`);
    }
  }
  console.log("");
}

const sapixElementaryCommand = new Command("sapix-elementary-school")
  .description("SAPIX小学部の年間スケジュールPDFと時間割PDFからマスタースケジュールを抽出する")
  .requiredOption("--schedule-pdf <path>", "年間スケジュールPDFのパス")
  .requiredOption("--timetable-pdf <path>", "時間割PDFのパス")
  .requiredOption("--grade <grade>", "学年（例: 5年生）")
  .action(async (options: { schedulePdf: string; timetablePdf: string; grade: string }) => {
    const schedulePdfInput = {
      type: "base64" as const,
      data: readPdfAsBase64(options.schedulePdf),
      mimeType: "application/pdf",
    };

    const analyzer = new GeminiAnalyzer();

    console.log("PDFを解析中...");
    const [masterSchedule, timetable] = await Promise.all([
      analyzer.analyzeSapixMasterSchedule(
        schedulePdfInput,
        `このSAPIX年間スケジュールPDFから、${options.grade}の全授業日（日付・曜日・Dナンバー）、テスト日程（名称・日付・時間・試験範囲・新コース開始日・テキスト範囲）、特別講習期間（名称・開始日・終了日・備考）を全て抽出してください。`,
      ),
      parseSapixTimetablePdf(options.timetablePdf),
    ]);

    formatMasterSchedule(masterSchedule, timetable);

    const usage = analyzer.getUsage();
    console.log(
      `[Gemini使用量] 入力: ${usage.inputTokens.toLocaleString()} tokens / 出力: ${usage.outputTokens.toLocaleString()} tokens / 概算コスト: $${usage.estimatedCostUsd.toFixed(4)}`,
    );
  });

const debugTimetableCommand = new Command("debug-timetable")
  .description("時間割PDFの解析結果を確認する（プロンプト調整用）")
  .requiredOption("--timetable-pdf <path>", "時間割PDFのパス")
  .action(async (options: { timetablePdf: string }) => {
    const timetable = await parseSapixTimetablePdf(options.timetablePdf);

    console.log(`${timetable.grade} ${timetable.school}\n`);
    for (const cls of timetable.classes) {
      console.log(`[${cls.className}]`);
      for (const day of cls.schedule) {
        console.log(`  ${day.dayOfWeek}曜: ${day.subjects.join(", ")}`);
      }
    }

    console.log("\n=== JSON ===\n");
    console.log(JSON.stringify(timetable, null, 2));
  });

export const scheduleCommand = new Command("schedule")
  .description("スケジュール管理")
  .addCommand(
    new Command("import")
      .description("スケジュールをインポートする")
      .addCommand(sapixElementaryCommand),
  )
  .addCommand(debugTimetableCommand);
