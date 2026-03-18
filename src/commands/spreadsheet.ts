import { Command } from "commander";
import { doctorSpreadsheet, initSpreadsheet } from "../functions/spreadsheet-setup.js";

function requireSpreadsheetId(): string {
  const id = process.env.SPREADSHEET_ID;
  if (!id) {
    console.error("❌ SPREADSHEET_ID が設定されていません（.env を確認してください）");
    process.exit(1);
  }
  return id;
}

export const spreadsheetCommand = new Command("spreadsheet")
  .description("スプレッドシートの管理")
  .addCommand(
    new Command("init")
      .description("シート・ヘッダー・デフォルト値を初期化する")
      .action(async () => {
        const id = requireSpreadsheetId();
        console.log("=== スプレッドシート初期化 ===");
        await initSpreadsheet(id);
      }),
  )
  .addCommand(
    new Command("doctor")
      .description("シート構成・ヘッダー・必須設定キーを診断する")
      .action(async () => {
        const id = requireSpreadsheetId();
        console.log("=== スプレッドシート診断 ===");
        const result = await doctorSpreadsheet(id);
        if (!result.ok) process.exit(1);
      }),
  );
