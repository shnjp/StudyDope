import { google } from "googleapis";
import { createGoogleAuth } from "./auth.js";
import { readSheet } from "./spreadsheet.js";
import { REQUIRED_SETTING_KEYS, SHEET_SCHEMAS } from "./spreadsheet-schema.js";

function createSheetsClient() {
  const auth = createGoogleAuth(["https://www.googleapis.com/auth/spreadsheets"]);
  return google.sheets({ version: "v4", auth });
}

// ---------------------------------------------------------------------------
// init
// ---------------------------------------------------------------------------

export async function initSpreadsheet(spreadsheetId: string): Promise<void> {
  const sheets = createSheetsClient();

  // 現在のシート一覧を取得
  const meta = await sheets.spreadsheets.get({ spreadsheetId });
  const existingNames = new Set(meta.data.sheets?.map((s) => s.properties?.title ?? ""));

  // 不足シートを作成
  const addRequests = SHEET_SCHEMAS.filter((s) => !existingNames.has(s.name)).map((s) => ({
    addSheet: { properties: { title: s.name } },
  }));

  if (addRequests.length > 0) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: { requests: addRequests },
    });
    console.log(`  シート作成: ${addRequests.map((r) => r.addSheet.properties.title).join(", ")}`);
  }

  // ヘッダーとデフォルトデータを書き込む
  const data = SHEET_SCHEMAS.flatMap((schema) => {
    const headerEntries = schema.headerRanges.map((h) => ({
      range: `${schema.name}!${h.range}`,
      values: [h.headers],
    }));
    const defaultEntries = (schema.defaultData ?? []).map((d) => ({
      range: `${schema.name}!${d.range}`,
      values: d.values,
    }));
    return [...headerEntries, ...defaultEntries];
  });

  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId,
    requestBody: { valueInputOption: "USER_ENTERED", data },
  });

  console.log("  ヘッダー・デフォルト値を書き込みました");
  console.log("✅ 初期化完了");
}

// ---------------------------------------------------------------------------
// doctor
// ---------------------------------------------------------------------------

export interface DoctorResult {
  ok: boolean;
  issues: string[];
}

export async function doctorSpreadsheet(spreadsheetId: string): Promise<DoctorResult> {
  const sheets = createSheetsClient();
  const issues: string[] = [];

  // シート一覧を取得
  const meta = await sheets.spreadsheets.get({ spreadsheetId });
  const existingNames = new Map(
    meta.data.sheets?.map((s) => [s.properties?.title ?? "", s.properties?.sheetId]) ?? [],
  );

  for (const schema of SHEET_SCHEMAS) {
    const exists = existingNames.has(schema.name);
    const label = `シート「${schema.name}」`;

    if (!exists) {
      console.log(`  ❌ ${label}: 存在しません`);
      issues.push(`${label} が存在しません`);
      continue;
    }

    // ヘッダー行をチェック
    let headerOk = true;
    for (const headerRange of schema.headerRanges) {
      const rows = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: `${schema.name}!${headerRange.range}`,
      });
      const actual = (rows.data.values?.[0] ?? []) as string[];
      const expected = headerRange.headers;
      const mismatches = expected
        .map((e, i) =>
          e && actual[i] !== e
            ? `${headerRange.range}[${i}]: 期待="${e}" 実際="${actual[i] ?? ""}"`
            : null,
        )
        .filter(Boolean) as string[];

      if (mismatches.length > 0) {
        mismatches.forEach((m) => {
          console.log(`  ❌ ${label} ヘッダー不一致: ${m}`);
          issues.push(`${label} ヘッダー不一致: ${m}`);
        });
        headerOk = false;
      }
    }

    // 設定シートの必須キーチェック
    if (schema.name === "設定") {
      const rows = await readSheet(spreadsheetId, "設定!A3:A10");
      const existingKeys = new Set(rows.map((r) => r[0]));
      for (const key of REQUIRED_SETTING_KEYS) {
        if (!existingKeys.has(key)) {
          console.log(`  ❌ 設定シート: 必須キー「${key}」が見つかりません`);
          issues.push(`設定シートに必須キー「${key}」がありません`);
          headerOk = false;
        }
      }
    }

    if (headerOk) {
      console.log(`  ✅ ${label}`);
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
