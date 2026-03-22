import { readSheet, writeSheet } from "./spreadsheet.js";

const SETTINGS_SHEET = "設定";
const SETTINGS_RANGE = "A3:B10";
const SETTINGS_START_ROW = 3; // A3 が最初のキー行
const CACHE_TTL_MS = 5 * 60 * 1000; // 5分

function requireSpreadsheetId(): string {
  const id = process.env.SPREADSHEET_ID;
  if (!id) throw new Error("SPREADSHEET_ID is not set");
  return id;
}

// ---- キャッシュ ----

let cache: { data: Map<string, string>; spreadsheetId: string; expiresAt: number } | null = null;

function getCached(spreadsheetId: string): Map<string, string> | null {
  if (cache && cache.spreadsheetId === spreadsheetId && Date.now() < cache.expiresAt) {
    return cache.data;
  }
  return null;
}

function setCache(spreadsheetId: string, data: Map<string, string>): void {
  cache = { data, spreadsheetId, expiresAt: Date.now() + CACHE_TTL_MS };
}

/** キャッシュを無効化する（writeSetting後に呼ぶ） */
export function invalidateSettingsCache(): void {
  cache = null;
}

// ---- 読み書き ----

/** 設定シートからすべてのキー→値マップを返す（5分キャッシュ） */
export async function readAllSettings(spreadsheetId?: string): Promise<Map<string, string>> {
  const id = spreadsheetId ?? requireSpreadsheetId();
  const cached = getCached(id);
  if (cached) return cached;

  const rows = await readSheet(id, `${SETTINGS_SHEET}!${SETTINGS_RANGE}`);
  const data = new Map(rows.filter((r) => r[0]).map((r) => [r[0], r[1] ?? ""]));
  setCache(id, data);
  return data;
}

/** 設定シートから特定キーの値を返す（未設定なら undefined） */
export async function readSetting(
  key: string,
  spreadsheetId?: string,
): Promise<string | undefined> {
  const settings = await readAllSettings(spreadsheetId);
  return settings.get(key);
}

/** 設定シートの特定キーに値を書き込む */
export async function writeSetting(
  key: string,
  value: string,
  spreadsheetId?: string,
): Promise<void> {
  const id = spreadsheetId ?? requireSpreadsheetId();
  const rows = await readSheet(id, `${SETTINGS_SHEET}!${SETTINGS_RANGE}`);

  const rowIndex = rows.findIndex((r) => r[0] === key);
  if (rowIndex === -1) throw new Error(`設定キー「${key}」が見つかりません`);

  const sheetRow = SETTINGS_START_ROW + rowIndex;
  await writeSheet(id, `${SETTINGS_SHEET}!B${sheetRow}`, [[value]]);
  invalidateSettingsCache();
}
