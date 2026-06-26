import { google } from "googleapis";
import { createGoogleAuth } from "./auth.js";

function createSheetsClient() {
  const auth = createGoogleAuth(["https://www.googleapis.com/auth/spreadsheets"]);
  return google.sheets({ version: "v4", auth });
}

const MAX_RETRIES = 5;
const INITIAL_WAIT_MS = 10_000; // 10秒

/** 429 Rate Limit 時にリトライするラッパー */
async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      const status = (err as { code?: number }).code ?? (err as { status?: number }).status;
      if (status === 429 && attempt < MAX_RETRIES) {
        const waitMs = INITIAL_WAIT_MS * 2 ** attempt;
        console.warn(
          `⏳ API制限 (429)、${Math.round(waitMs / 1000)}秒待機してリトライ (${attempt + 1}/${MAX_RETRIES})...`,
        );
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        lastError = err;
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

export async function readSheet(spreadsheetId: string, range: string): Promise<string[][]> {
  const sheets = createSheetsClient();
  const res = await withRetry(() => sheets.spreadsheets.values.get({ spreadsheetId, range }));
  return (res.data.values ?? []) as string[][];
}

export async function writeSheet(
  spreadsheetId: string,
  range: string,
  values: string[][],
): Promise<void> {
  const sheets = createSheetsClient();
  await withRetry(() =>
    sheets.spreadsheets.values.update({
      spreadsheetId,
      range,
      valueInputOption: "USER_ENTERED",
      requestBody: { values },
    }),
  );
}

export async function appendSheet(
  spreadsheetId: string,
  range: string,
  values: string[][],
): Promise<void> {
  const sheets = createSheetsClient();
  await withRetry(() =>
    sheets.spreadsheets.values.append({
      spreadsheetId,
      range,
      valueInputOption: "USER_ENTERED",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values },
    }),
  );
}

/**
 * シートのグリッド行数が minRows 未満なら拡張する。
 *
 * writeSheet（values.update）は固定範囲に書き込むだけでグリッドを自動拡張しないため、
 * 行数上限いっぱいのシートに末尾追記しようとすると "exceeds grid limits" で失敗する。
 * 末尾へ書き込む前にこの関数で必要行数を確保する。
 */
export async function ensureRowCount(
  spreadsheetId: string,
  sheetTitle: string,
  minRows: number,
): Promise<void> {
  const sheets = createSheetsClient();
  const meta = await withRetry(() => sheets.spreadsheets.get({ spreadsheetId }));
  const sheet = meta.data.sheets?.find((s) => s.properties?.title === sheetTitle);
  if (!sheet?.properties) throw new Error(`シートが見つかりません: ${sheetTitle}`);
  const current = sheet.properties.gridProperties?.rowCount ?? 0;
  if (current >= minRows) return;
  const sheetId = sheet.properties.sheetId;
  await withRetry(() =>
    sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [
          {
            updateSheetProperties: {
              properties: { sheetId, gridProperties: { rowCount: minRows } },
              fields: "gridProperties.rowCount",
            },
          },
        ],
      },
    }),
  );
}
