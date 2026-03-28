import { createReadStream, readFileSync } from "node:fs";
import { basename } from "node:path";
import { Command } from "commander";
import { GeminiAnalyzer } from "../ai/gemini.js";
import type { SapixClassTimetable, SapixMasterSchedule, SapixTimetable } from "../ai/interface.js";
import { uploadFile } from "../functions/drive.js";
import {
  generateAllTextbookParts,
  writeSapixScheduleToSheet,
} from "../functions/schedule-sheet.js";
import { readSetting, writeSetting } from "../functions/settings.js";
import { parseSapixTimetablePdf } from "../sapix/parse-timetable-pdf.js";

const AI_MODELS = ["gemini-3.1-pro-preview", "gemini-3-flash-preview"] as const;

function formatTimetableClasses(classes: SapixClassTimetable[]): string {
  return classes
    .map((cls) => {
      const days = cls.schedule
        .map((s) => `  ${s.dayOfWeek}曜: ${s.subjects.join(", ")}`)
        .join("\n");
      return `[${cls.className}]\n${days}`;
    })
    .join("\n");
}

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
  .option("--class <class>", "クラス名（例: 5B）— 指定すると時間割を設定シートに保存")
  .action(
    async (options: {
      schedulePdf: string;
      timetablePdf: string;
      grade: string;
      class?: string;
    }) => {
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

      // Google Drive へアップロード
      const spreadsheetId = process.env.SPREADSHEET_ID;
      if (!spreadsheetId) {
        console.log("\n[Drive] SPREADSHEET_ID が未設定のためアップロードをスキップします");
      } else {
        const folderId = await readSetting("GDRIVE_SCHEDULE_FOLDER_ID", spreadsheetId);
        if (!folderId) {
          console.log(
            "\n[Drive] GDRIVE_SCHEDULE_FOLDER_ID が未設定のためアップロードをスキップします",
          );
        } else {
          const today = new Date().toISOString().slice(0, 10);
          console.log("\nDriveへアップロード中...");

          try {
            const [scheduleFileId, timetableFileId] = await Promise.all([
              uploadFile({
                name: `${options.grade}_年間スケジュール_${today}_${basename(options.schedulePdf)}`,
                mimeType: "application/pdf",
                stream: createReadStream(options.schedulePdf),
                parentId: folderId,
              }),
              uploadFile({
                name: `${options.grade}_時間割_${today}_${basename(options.timetablePdf)}`,
                mimeType: "application/pdf",
                stream: createReadStream(options.timetablePdf),
                parentId: folderId,
              }),
            ]);

            console.log(`  ✅ 年間スケジュールPDF → Drive ID: ${scheduleFileId}`);
            console.log(`  ✅ 時間割PDF → Drive ID: ${timetableFileId}`);
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            console.warn(`  ⚠️  Driveアップロード失敗（スキップ）: ${message}`);
          }
        }
      }

      // スプレッドシートへ書き込み
      if (!spreadsheetId) {
        console.log("\n[Sheet] SPREADSHEET_ID が未設定のためスキップします");
      } else {
        console.log("\nスプレッドシートへ書き込み中...");
        const result = await writeSapixScheduleToSheet(spreadsheetId, masterSchedule);
        console.log(`  ✅ 年間スケジュール → ${result.calendarRows} 行`);

        // 時間割を設定シートに保存
        if (options.class) {
          const classTimetable = timetable.classes.find((c) => c.className === options.class);
          if (classTimetable) {
            await writeSetting("SAPIX_CLASS", options.class, spreadsheetId);
            await writeSetting(
              "SAPIX_TIMETABLE_JSON",
              JSON.stringify(classTimetable),
              spreadsheetId,
            );
            console.log(`  ✅ 時間割（${options.class}）→ 設定シートに保存`);

            // テキストパーツを一括生成
            const textbookResult = await generateAllTextbookParts(
              spreadsheetId,
              masterSchedule,
              classTimetable,
            );
            console.log(
              `  ✅ テキストパーツ → ${textbookResult.addedRows} 件追加（${textbookResult.skippedRows} 件スキップ）`,
            );
          } else {
            const available = timetable.classes.map((c) => c.className).join(", ");
            console.warn(
              `  ⚠️ クラス「${options.class}」が時間割に見つかりません（利用可能: ${available}）`,
            );
          }
        }
      }
    },
  );

const debugTimetableCommand = new Command("debug-timetable")
  .description("時間割PDFの解析結果を確認する（プロンプト調整用）")
  .requiredOption("--timetable-pdf <path>", "時間割PDFのパス")
  .option(
    "--compare-ai",
    "AI（gemini-3.1-pro-preview / gemini-3-flash-preview）と座標パーサーを比較する",
  )
  .action(async (options: { timetablePdf: string; compareAi?: boolean }) => {
    if (!options.compareAi) {
      // 従来の動作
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
      return;
    }

    // AI比較モード
    const pdfInput = {
      type: "base64" as const,
      data: readFileSync(options.timetablePdf).toString("base64"),
      mimeType: "application/pdf",
    };
    const analyzer = new GeminiAnalyzer();

    console.log("解析中（座標パーサー + AI 2モデル並列）...\n");
    const [coordResult, ...aiResults] = await Promise.allSettled([
      parseSapixTimetablePdf(options.timetablePdf),
      ...AI_MODELS.map((model) => analyzer.analyzeSapixTimetableWithModel(pdfInput, model)),
    ]);

    const labels = ["座標パーサー", ...AI_MODELS];
    const results = [coordResult, ...aiResults];

    for (let i = 0; i < results.length; i++) {
      const r = results[i];
      console.log(`${"=".repeat(60)}`);
      console.log(`【${labels[i]}】`);
      console.log("=".repeat(60));
      if (r.status === "rejected") {
        console.log(`❌ エラー: ${r.reason}`);
      } else {
        const t = r.value;
        console.log(`${t.grade} ${t.school}\n`);
        console.log(formatTimetableClasses(t.classes));
      }
      console.log("");
    }

    const usage = analyzer.getUsage();
    console.log(
      `[Gemini使用量] 入力: ${usage.inputTokens.toLocaleString()} tokens / 出力: ${usage.outputTokens.toLocaleString()} tokens / 概算コスト: $${usage.estimatedCostUsd.toFixed(4)}`,
    );
  });

export const scheduleCommand = new Command("schedule")
  .description("スケジュール管理")
  .addCommand(
    new Command("import")
      .description("スケジュールをインポートする")
      .addCommand(sapixElementaryCommand),
  )
  .addCommand(debugTimetableCommand);
