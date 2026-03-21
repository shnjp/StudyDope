import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { Command } from "commander";
import { GeminiAnalyzer } from "../ai/gemini.js";
import type { ImageInput } from "../ai/interface.js";
import { writeTextbookParts } from "../functions/textbook-sheet.js";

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
    ".pdf": "application/pdf",
  };
  const mimeType = mimeMap[ext] ?? "image/jpeg";
  return { type: "base64", data, mimeType };
}

const registerCommand = new Command("register")
  .description("テキストの表紙・目次写真を解析してTODOを生成する")
  .requiredOption("--images <paths...>", "表紙・目次写真のパス（複数可）")
  .option("--dry-run", "解析結果の表示のみ（スプレッドシートへの書き込みをスキップ）")
  .action(async (options: { images: string[]; dryRun?: boolean }) => {
    const images = options.images.map(readImageAsBase64);

    const analyzer = new GeminiAnalyzer();

    console.log(`目次解析中... (${images.length}枚)`);
    const results = await analyzer.analyzeToc(
      images,
      "この画像のSAPIXテキストを解析してください。表紙からテキストID・科目・テキスト名を読み取り、目次・学習内容ページから宿題パートを抽出してください。問題を解くセクションのみをパートとして出力し、読み物・図鑑・解説ページは除外してください。",
    );

    console.log(`\n${results.length}冊のテキストを検出\n`);
    for (const result of results) {
      console.log(`=== ${result.textbookName} [${result.textbookId}] ${result.subject} ===`);
      for (const [i, part] of result.parts.entries()) {
        console.log(
          `  ${String(i + 1).padStart(2)}. [${part.priority.padEnd(6)}] ${part.name} (${part.estimatedMinutes}分)`,
        );
      }
      console.log("");
    }

    const usage = analyzer.getUsage();
    console.log(
      `[Gemini使用量] 入力: ${usage.inputTokens.toLocaleString()} tokens / 出力: ${usage.outputTokens.toLocaleString()} tokens / 概算コスト: $${usage.estimatedCostUsd.toFixed(4)}`,
    );

    if (options.dryRun) {
      console.log("\n[dry-run] スプレッドシートへの書き込みをスキップしました");
      return;
    }

    const spreadsheetId = process.env.SPREADSHEET_ID;
    if (!spreadsheetId) {
      console.log("\n[Sheet] SPREADSHEET_ID が未設定のためスキップします");
      return;
    }

    console.log("\nスプレッドシートへ書き込み中...");

    let totalParts = 0;
    for (const result of results) {
      const count = await writeTextbookParts(
        spreadsheetId,
        result.textbookId,
        result.subject,
        result.textbookName,
        result.parts,
      );
      totalParts += count;
      console.log(`  ✅ ${result.textbookName}: ${count}パート追記`);
    }

    console.log(`\n合計: もらったテキスト ${totalParts}パート`);
  });

export const tocCommand = new Command("toc")
  .description("テキスト目次管理")
  .addCommand(registerCommand);
