import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { Command } from "commander";
import { GeminiAnalyzer } from "../ai/gemini.js";
import type { ImageInput } from "../ai/interface.js";
import { startBot } from "../bot.js";
import {
  type HomeworkTask,
  completeTask,
  formatMorningMessage,
  formatProgressMessage,
  getTodayHomework,
} from "../functions/daily-homework.js";
import { getBalance, getRewardHistory } from "../functions/reward.js";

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
    new Command("points").description("ポイント残高と履歴をプレビュー").action(async () => {
      const spreadsheetId = process.env.SPREADSHEET_ID;
      if (!spreadsheetId) {
        console.error("SPREADSHEET_ID が未設定です");
        process.exit(1);
      }
      const balance = await getBalance(spreadsheetId);
      console.log(`残高チェック、ドロップするぜ🎤`);
      console.log(`今のストック: ${balance}pt（= Switch ${balance}分分）\n`);

      const history = await getRewardHistory(spreadsheetId, 5);
      if (history.length > 0) {
        console.log("最近の履歴:");
        for (const h of history) {
          const sign = h.points >= 0 ? "+" : "";
          console.log(`  ${h.datetime} ${h.type} ${sign}${h.points}pt → ${h.balance}pt ${h.note}`);
        }
      }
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
      .description("写真完了報告をシミュレート（自然文理解テスト）")
      .requiredOption("--message <text>", "子供のメッセージ（例: 「さんすうおわった」）")
      .option("--subject <subject>", "科目名フォールバック（AI解析失敗時）")
      .option("--image <path>", "宿題写真のパス（AI画像解析を実行）")
      .option("--dry-run", "シートへの書き込みをスキップ")
      .action(
        async (options: {
          message: string;
          subject?: string;
          image?: string;
          dryRun?: boolean;
        }) => {
          const spreadsheetId = process.env.SPREADSHEET_ID;
          if (!spreadsheetId) {
            console.error("SPREADSHEET_ID が未設定です");
            process.exit(1);
          }
          const homework = await getTodayHomework(spreadsheetId);
          const allTasks = [...homework.must, ...homework.normal, ...homework.bonus];
          const remaining = allTasks.filter((t) => t.status !== "完了");

          if (remaining.length === 0) {
            console.log("今日のミッションはもう全部クリア済みだ👊");
            return;
          }

          const analyzer = new GeminiAnalyzer();

          // ---- Step 1: 自然文理解 ----
          const remainingNames = remaining.map((t) => `${t.subject}: ${t.partName}`);
          console.log(`メッセージ: 「${options.message}」\n`);

          const parsed = await analyzer.parseHomeworkReport(options.message, remainingNames);
          console.log("[Step 1: 自然文解析]");
          console.log(`  科目: ${parsed.subject ?? "(不明)"}`);
          console.log(`  unclear: ${parsed.unclear}`);
          console.log(`  matchedTasks: ${parsed.matchedTasks.join(", ") || "(なし)"}`);

          if (parsed.unclear) {
            const remainingList = remaining
              .map((t) => `  ⬜ ${t.subject} ${t.partName}`)
              .join("\n");
            console.log(`\nどの科目の写真か教えてくれ👇\n${remainingList}`);
            return;
          }

          // マッチしたタスクを収集
          const matchedIds = new Set<number>();
          let candidates = parsed.matchedTasks
            .map((name) =>
              remaining.find(
                (t) =>
                  !matchedIds.has(t.rowIndex) &&
                  (t.partName === name ||
                    `${t.subject}: ${t.partName}` === name ||
                    name.endsWith(t.partName)),
              ),
            )
            .filter((t): t is NonNullable<typeof t> => {
              if (!t) return false;
              matchedIds.add(t.rowIndex);
              return true;
            });

          // fallback: 科目で一括
          if (candidates.length === 0 && (parsed.subject ?? options.subject)) {
            const subj = parsed.subject ?? options.subject ?? "";
            candidates = remaining.filter((t) => t.subject === subj);
          }

          if (candidates.length === 0) {
            console.log("\nタスクを特定できませんでした");
            return;
          }

          console.log(
            `\n  テキストから特定: ${candidates.map((t) => `${t.subject} ${t.partName}`).join(", ")}`,
          );

          // ---- Step 2: 画像AI解析（写真があれば） ----
          let toComplete: HomeworkTask[];
          if (options.image) {
            console.log("\n[Step 2: 画像AI解析]");
            const image = readImageAsBase64(options.image);
            const taskListForPrompt = candidates.map((t) => `- ${t.partName}`).join("\n");

            const analysis = await analyzer.analyzeHomework(
              [image],
              `この写真は子供の宿題です。\n\n以下のタスクが完了しているか、写真を見て判定してください:\n${taskListForPrompt}\n\ncompletedはタスクが実際に取り組まれている証拠が写真に写っている場合のみtrueにしてください。`,
            );

            for (const t of analysis.tasks) {
              const marks = [
                t.completed ? "✅ 完了" : "❌ 未確認",
                t.hasErrorMark ? "❌マークあり" : null,
                t.suspectedCopying ? "⚠️丸写し疑惑" : null,
              ]
                .filter(Boolean)
                .join(", ");
              console.log(`  ${t.partName}: ${marks}`);
            }

            // AIが completed: true と判定したタスクだけ残す
            const verified = analysis.tasks
              .filter((t) => t.completed)
              .map((t) => candidates.find((c) => c.partName === t.partName))
              .filter((t): t is NonNullable<typeof t> => t != null);

            toComplete = verified.length > 0 ? verified : candidates;
            if (verified.length === 0) {
              console.log("  → AI検証でタスク確認できず、テキスト特定分をフォールバック使用");
            }
          } else {
            console.log("\n[Step 2: 画像なし — テキスト特定のみで判定]");
            toComplete = candidates;
          }

          // ---- Step 3: 完了処理 ----
          console.log("\n[Step 3: 完了処理]");
          for (const t of toComplete) {
            console.log(`  ✅ ${t.subject} ${t.partName}`);
            if (!options.dryRun) {
              await completeTask(spreadsheetId, t);
            }
          }

          const usage = analyzer.getUsage();
          console.log(
            `\n[Gemini使用量] 入力: ${usage.inputTokens.toLocaleString()} tokens / 出力: ${usage.outputTokens.toLocaleString()} tokens / 概算コスト: $${usage.estimatedCostUsd.toFixed(4)}`,
          );

          // 進捗計算
          const completedRowIds = new Set(toComplete.map((t) => t.rowIndex));
          const mustDone = homework.must.filter(
            (t) => t.status === "完了" || completedRowIds.has(t.rowIndex),
          ).length;
          const mustTotal = homework.must.length;
          const bar =
            "█".repeat(Math.round((mustDone / Math.max(mustTotal, 1)) * 10)) +
            "░".repeat(10 - Math.round((mustDone / Math.max(mustTotal, 1)) * 10));
          console.log(`\nマスト進捗: ${bar} ${mustDone}/${mustTotal} 完了`);

          if (options.dryRun) {
            console.log("\n[dry-run] シートへの書き込みをスキップしました");
          }
        },
      ),
  );

const switchCommand = new Command("switch")
  .description("Nintendo Switch みまもり連携テスト")
  .addCommand(
    new Command("devices").description("登録デバイス一覧").action(async () => {
      const { createSwitchClient } = await import("../functions/nintendo-switch.js");
      const client = createSwitchClient();
      const devices = await client.getDevices();
      if (devices.length === 0) {
        console.log("デバイスが見つかりません");
        return;
      }
      for (const d of devices) {
        console.log(`  ${d.deviceId}: ${d.label}`);
      }
    }),
  )
  .addCommand(
    new Command("status")
      .description("デバイスの状態を取得")
      .option("--device-id <id>", "デバイスID（省略時は最初のデバイス）")
      .action(async (options: { deviceId?: string }) => {
        const { createSwitchClient } = await import("../functions/nintendo-switch.js");
        const client = createSwitchClient();
        let deviceId = options.deviceId;
        if (!deviceId) {
          const devices = await client.getDevices();
          if (devices.length === 0) {
            console.error("デバイスが見つかりません");
            process.exit(1);
          }
          deviceId = devices[0].deviceId;
          console.log(`デバイス: ${devices[0].label} (${deviceId})\n`);
        }

        console.log("=== デバイス詳細 ===");
        const detail = await client.getDeviceDetail(deviceId);
        console.log(JSON.stringify(detail, null, 2));

        console.log("\n=== ペアレンタルコントロール設定 (v2) ===");
        try {
          const setting = await client.getParentalControlSetting(deviceId);
          console.log(JSON.stringify(setting, null, 2));
        } catch (err) {
          console.log(`  取得失敗: ${err instanceof Error ? err.message : err}`);
        }

        console.log("\n=== プレイ時間サマリー（直近7日） ===");
        const summaries = await client.getDailySummaries(deviceId);
        for (const s of summaries.slice(-7)) {
          const playMin = Math.round(s.playingTime / 60);
          console.log(`  ${s.date}: ${playMin}分プレイ`);
        }
      }),
  )
  .addCommand(
    new Command("add-time")
      .description("追加プレイ時間を付与")
      .requiredOption("--minutes <minutes>", "追加する分数")
      .option("--device-id <id>", "デバイスID（省略時は最初のデバイス）")
      .action(async (options: { minutes: string; deviceId?: string }) => {
        const { createSwitchClient } = await import("../functions/nintendo-switch.js");
        const client = createSwitchClient();
        let deviceId = options.deviceId;
        if (!deviceId) {
          const devices = await client.getDevices();
          if (devices.length === 0) {
            console.error("デバイスが見つかりません");
            process.exit(1);
          }
          deviceId = devices[0].deviceId;
          console.log(`デバイス: ${devices[0].label} (${deviceId})`);
        }
        const minutes = Number.parseInt(options.minutes, 10);
        await client.addExtraPlayingTime(deviceId, minutes);
        console.log(`✅ ${minutes}分の追加プレイ時間を付与しました`);
      }),
  );

export const botCommand = new Command("bot")
  .description("Discord Bot管理")
  .addCommand(startCommand)
  .addCommand(previewCommand)
  .addCommand(switchCommand);
