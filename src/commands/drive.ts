import { Command } from "commander";
import { doctorDriveFolders, initDriveFolders } from "../functions/drive-setup.js";

function requireSpreadsheetId(): string {
  const id = process.env.SPREADSHEET_ID;
  if (!id) {
    console.error("❌ SPREADSHEET_ID が設定されていません（.env を確認してください）");
    process.exit(1);
  }
  return id;
}

export const driveCommand = new Command("drive")
  .description("Google Drive フォルダの管理")
  .addCommand(
    new Command("init")
      .description("必要なフォルダを作成して設定シートにIDを書き込む")
      .requiredOption(
        "--root-folder-id <id>",
        "サブフォルダを作成する親フォルダのID（共有ドライブのフォルダ）",
      )
      .action(async (options: { rootFolderId: string }) => {
        const id = requireSpreadsheetId();
        console.log("=== Drive フォルダ初期化 ===");
        await initDriveFolders(id, options.rootFolderId);
      }),
  )
  .addCommand(
    new Command("doctor")
      .description("フォルダIDの設定状況と実在確認を診断する")
      .action(async () => {
        const id = requireSpreadsheetId();
        console.log("=== Drive フォルダ診断 ===");
        const result = await doctorDriveFolders(id);
        if (!result.ok) process.exit(1);
      }),
  );
