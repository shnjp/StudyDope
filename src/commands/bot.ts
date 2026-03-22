import { Command } from "commander";
import { startBot } from "../bot.js";
import {
  completeTask,
  findTasksBySubject,
  formatMorningMessage,
  formatProgressMessage,
  getTodayHomework,
} from "../functions/daily-homework.js";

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
      .option("--dry-run", "シートへの書き込みをスキップ")
      .action(async (options: { subject: string; dryRun?: boolean }) => {
        const spreadsheetId = process.env.SPREADSHEET_ID;
        if (!spreadsheetId) {
          console.error("SPREADSHEET_ID が未設定です");
          process.exit(1);
        }
        const homework = await getTodayHomework(spreadsheetId);
        const tasks = findTasksBySubject(homework, options.subject);

        if (tasks.length === 0) {
          console.log(`写真受け取ったぜ📸 ${options.subject}はもう全部クリア済みだぜ👊`);
          return;
        }

        console.log("写真受け取ったぜ📸");
        console.log(`\n${options.subject}の以下をクリアにしたぜ💪`);
        for (const t of tasks) {
          console.log(`  ✅ ${t.partName}`);
        }

        if (!options.dryRun) {
          for (const t of tasks) {
            await completeTask(spreadsheetId, t.rowIndex);
          }
        }

        // 進捗計算（dry-runの場合は完了したと仮定して計算）
        const completedRowIds = new Set(tasks.map((t) => t.rowIndex));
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
