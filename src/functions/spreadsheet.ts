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
