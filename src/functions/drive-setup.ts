import { google } from "googleapis";
import { createGoogleAuth } from "./auth.js";
import { findOrCreateFolder } from "./drive.js";
import { readSetting, writeSetting } from "./settings.js";

const FOLDER_KEYS = [
  { key: "GDRIVE_HOMEWORK_FOLDER_ID", name: "宿題写真" },
  { key: "GDRIVE_TOC_FOLDER_ID", name: "目次写真" },
  { key: "GDRIVE_SCHEDULE_FOLDER_ID", name: "スケジュールPDF" },
] as const;

// ---------------------------------------------------------------------------
// init
// ---------------------------------------------------------------------------

export async function initDriveFolders(spreadsheetId: string, rootFolderId: string): Promise<void> {
  for (const { key, name } of FOLDER_KEYS) {
    const existing = await readSetting(key, spreadsheetId);
    if (existing) {
      console.log(`  スキップ: 「${name}」（設定済み: ${existing}）`);
      continue;
    }

    const folderId = await findOrCreateFolder(name, rootFolderId);
    await writeSetting(key, folderId, spreadsheetId);
    console.log(`  ✅ 「${name}」フォルダ作成 → ID: ${folderId}`);
  }

  console.log("✅ Drive フォルダ初期化完了");
}

// ---------------------------------------------------------------------------
// doctor
// ---------------------------------------------------------------------------

export interface DriveDoctorResult {
  ok: boolean;
  issues: string[];
}

async function folderExists(folderId: string): Promise<boolean> {
  const auth = createGoogleAuth(["https://www.googleapis.com/auth/drive.readonly"]);
  const drive = google.drive({ version: "v3", auth });
  try {
    const res = await drive.files.get({ fileId: folderId, fields: "id,trashed" });
    return !res.data.trashed;
  } catch {
    return false;
  }
}

export async function doctorDriveFolders(spreadsheetId: string): Promise<DriveDoctorResult> {
  const issues: string[] = [];

  for (const { key, name } of FOLDER_KEYS) {
    const folderId = await readSetting(key, spreadsheetId);

    if (!folderId) {
      console.log(`  ❌ 「${name}」: ${key} が未設定です`);
      issues.push(`${key} が未設定`);
      continue;
    }

    const exists = await folderExists(folderId);
    if (!exists) {
      console.log(`  ❌ 「${name}」: フォルダが存在しません（ID: ${folderId}）`);
      issues.push(`「${name}」フォルダが存在しません`);
    } else {
      console.log(`  ✅ 「${name}」（ID: ${folderId}）`);
    }
  }

  const ok = issues.length === 0;
  if (ok) {
    console.log("✅ すべてのチェックが通過しました");
  } else {
    console.log(`❌ ${issues.length} 件の問題が見つかりました`);
  }

  return { ok, issues };
}
