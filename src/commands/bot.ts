import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { Command } from "commander";
import { GeminiAnalyzer } from "../ai/gemini.js";
import type { ImageInput } from "../ai/interface.js";
import { startBot } from "../bot.js";
import {
  completeTask,
  findTasksBySubject,
  formatMorningMessage,
  formatProgressMessage,
  getTodayHomework,
} from "../functions/daily-homework.js";

function readImageAsBase64(filePath: string): ImageInput {
  const data = readFileSync(filePath).toString("base64");
  const ext = extname(filePath).toLowerCase();
  const mimeMap: Record<string, string> = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".heic": "image/heic",
    ".heif": "image/heif",
  };
  const mimeType = mimeMap[ext] ?? "image/jpeg";
  return { type: "base64", data, mimeType };
}

const startCommand = new Command("start").description("Discord Botを起動する").action(async () => {
  console.log("Discord Bot起動中...");
  await startBot();
});

const previewCommand = new Command("preview")
  .description("Botメッセージをローカルでプレビュー（Discord不要）")
  .addCommand(
    new Command("morning").description("朝の通知メッセージをプレビュー").action(async () => {
      const spreadsheetId = process.env.SPREADSHEET_ID;
      if (!spreadsheetId) {
        console.error("SPREADSHEET_ID が未設定です");
        process.exit(1);
      }
      const homework = await getTodayHomework(spreadsheetId);
      console.log(formatMorningMessage(homework));
    }),
  )
  .addCommand(
    new Command("reminder").description("夜の催促通知メッセージをプレビュー").action(async () => {
      const spreadsheetId = process.env.SPREADSHEET_ID;
      if (!spreadsheetId) {
        console.error("SPREADSHEET_ID が未設定です");
        process.exit(1);
      }
      const homework = await getTodayHomework(spreadsheetId);
      const remainingMust = homework.must.filter((t) => t.status !== "完了");
      if (remainingMust.length === 0) {
        console.log("マスト全完了！催促不要🎉");
        return;
      }
      const totalMin = remainingMust.reduce((s, t) => s + t.estimatedMinutes, 0);
      const lines = [
        "YO、まだミッション残ってるぞ🎤 時間あるうちにやっちまえ！",
        "",
        "⏳ 残りミッション",
      ];
      for (const t of remainingMust) {
        lines.push(`  🔴 ${t.subject} ${t.partName} (${t.estimatedMinutes}分)`);
      }
      lines.push("");
      lines.push(`残り約${totalMin}分、まだ間に合う。ラストスパートかけろ👊`);
      console.log(lines.join("\n"));
    }),
  )
  .addCommand(
    new Command("progress").description("進捗確認メッセージをプレビュー").action(async () => {
      const spreadsheetId = process.env.SPREADSHEET_ID;
      if (!spreadsheetId) {
        console.error("SPREADSHEET_ID が未設定です");
        process.exit(1);
      }
      const homework = await getTodayHomework(spreadsheetId);
      console.log(formatProgressMessage(homework));
    }),
  )
  .addCommand(
    new Command("report")
      .description("写真完了報告をシミュレート")
      .requiredOption("--subject <subject>", "科目名（例: 算数）")
      .option("--image <path>", "宿題写真のパス（AI解析を実行）")
      .option("--dry-run", "シートへの書き込みをスキップ")
      .action(async (options: { subject: string; image?: string; dryRun?: boolean }) => {
        const spreadsheetId = process.env.SPREADSHEET_ID;
        if (!spreadsheetId) {
          console.error("SPREADSHEET_ID が未設定です");
          process.exit(1);
        }
        const homework = await getTodayHomework(spreadsheetId);
        const subjectTasks = findTasksBySubject(homework, options.subject);

        if (subjectTasks.length === 0) {
          console.log(`写真受け取ったぜ📸 ${options.subject}はもう全部クリア済みだぜ👊`);
          return;
        }

        // AI解析モード
        if (options.image) {
          console.log("写真受け取ったぜ📸 チェック中...\n");
          const image = readImageAsBase64(options.image);
          const taskListForPrompt = subjectTasks.map((t) => `- ${t.partName}`).join("\n");

          const analyzer = new GeminiAnalyzer();
          const analysis = await analyzer.analyzeHomework(
            [image],
            `この写真は${options.subject}の宿題です。\n\n今日の${options.subject}の未完了タスク:\n${taskListForPrompt}\n\n写真に写っているタスクを判定してください。`,
          );

          console.log("[AI解析結果]");
          if (analysis.tasks.length === 0) {
            console.log("  タスクを特定できませんでした");
          }
          for (const t of analysis.tasks) {
            const marks = [
              t.completed ? "完了" : "未完了",
              t.hasErrorMark ? "❌あり" : null,
              t.suspectedCopying ? "⚠️丸写し疑惑" : null,
            ]
              .filter(Boolean)
              .join(", ");
            console.log(`  ${t.partName}: ${marks}`);
          }

          const usage = analyzer.getUsage();
          console.log(
            `\n[Gemini使用量] 入力: ${usage.inputTokens.toLocaleString()} tokens / 出力: ${usage.outputTokens.toLocaleString()} tokens / 概算コスト: $${usage.estimatedCostUsd.toFixed(4)}`,
          );

          // マッチしたタスクを完了に
          const toComplete = analysis.tasks
            .filter((t) => t.completed)
            .map((t) => subjectTasks.find((st) => st.partName === t.partName))
            .filter((t): t is NonNullable<typeof t> => t != null);

          if (toComplete.length > 0) {
            console.log(`\n${options.subject}の以下をクリアにしたぜ💪`);
            for (const t of toComplete) {
              console.log(`  ✅ ${t.partName}`);
              if (!options.dryRun) {
                await completeTask(spreadsheetId, t);
              }
            }
          }
        } else {
          // AI解析なし（従来の科目一括完了）
          console.log("写真受け取ったぜ📸");
          console.log(`\n${options.subject}の以下をクリアにしたぜ💪`);
          for (const t of subjectTasks) {
            console.log(`  ✅ ${t.partName}`);
            if (!options.dryRun) {
              await completeTask(spreadsheetId, t);
            }
          }
        }

        // 進捗計算
        const completedRowIds = new Set(subjectTasks.map((t) => t.rowIndex));
        const mustDone = homework.must.filter(
          (t) => t.status === "完了" || completedRowIds.has(t.rowIndex),
        ).length;
        const mustTotal = homework.must.length;
        const bar =
          "█".repeat(Math.round((mustDone / Math.max(mustTotal, 1)) * 10)) +
          "░".repeat(10 - Math.round((mustDone / Math.max(mustTotal, 1)) * 10));
        console.log(`\nマスト進捗: ${bar} ${mustDone}/${mustTotal} 完了`);

        if (mustDone === mustTotal && mustTotal > 0) {
          console.log("\nYO YO YO！！マスト全部落とした、パーフェクトだ！！🎉🔥🎤");
        }

        if (options.dryRun) {
          console.log("\n[dry-run] シートへの書き込みをスキップしました");
        }
      }),
  );

export const botCommand = new Command("bot")
  .description("Discord Bot管理")
  .addCommand(startCommand)
  .addCommand(previewCommand);
