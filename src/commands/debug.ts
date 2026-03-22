import { Command } from "commander";
import { invalidateSettingsCache, readAllSettings } from "../functions/settings.js";

function requireSpreadsheetId(): string {
  const id = process.env.SPREADSHEET_ID;
  if (!id) {
    console.error("SPREADSHEET_ID が未設定です");
    process.exit(1);
  }
  return id;
}

export const debugCommand = new Command("debug")
  .description("デバッグ・診断ツール")
  .addCommand(
    new Command("settings").description("設定シートの内容を表示").action(async () => {
      const id = requireSpreadsheetId();
      const settings = await readAllSettings(id);
      console.log("=== 設定シート ===");
      for (const [key, value] of settings) {
        const display = value || "(未設定)";
        console.log(`  ${key}: ${display}`);
      }
    }),
  )
  .addCommand(
    new Command("cache-clear").description("設定キャッシュをクリア").action(() => {
      invalidateSettingsCache();
      console.log("✅ 設定キャッシュをクリアしました");
    }),
  )
  .addCommand(
    new Command("env").description("環境変数の設定状況を表示").action(() => {
      console.log("=== 環境変数 ===");
      const keys = [
        "SPREADSHEET_ID",
        "GEMINI_API_KEY",
        "GOOGLE_SERVICE_ACCOUNT_MAIL",
        "GOOGLE_SERVICE_ACCOUNT_KEY",
        "DISCORD_BOT_TOKEN",
        "DISCORD_APP_ID",
        "DISCORD_GUILD_ID",
        "NINTENDO_SESSION_TOKEN",
      ];
      for (const key of keys) {
        const value = process.env[key];
        if (!value) {
          console.log(`  ${key}: ❌ 未設定`);
        } else if (key.includes("KEY") || key.includes("TOKEN")) {
          console.log(`  ${key}: ✅ (${value.length}文字)`);
        } else {
          console.log(`  ${key}: ✅ ${value}`);
        }
      }
    }),
  );
