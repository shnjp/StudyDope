import { google } from "googleapis";
import { createGoogleAuth } from "./auth.js";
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

/**
 * 「設定」シートをセクション見出し（# ...）基準で検証する。
 * 固定行位置に依存しないため、システム設定キーや日程タイプの追加で行がずれても壊れない。
 */
async function checkSettingsSheet(
  sheets: ReturnType<typeof createSheetsClient>,
  spreadsheetId: string,
  schema: (typeof SHEET_SCHEMAS)[number],
  issues: string[],
): Promise<void> {
  const label = `シート「${schema.name}」`;
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${schema.name}!A1:Z100`,
  });
  const grid = (res.data.values ?? []) as string[][];
  const colA = grid.map((r) => r[0] ?? "");
  let ok = true;

  // headerRanges を「# セクション見出し」と「直後の列見出し」のペアとして扱い、
  // 見出しをシート内で検索してから、その直下行の列見出しを検証する。
  for (let i = 0; i < schema.headerRanges.length; i++) {
    const marker = schema.headerRanges[i].headers[0] ?? "";
    if (!marker.startsWith("# ")) continue;

    const rowIdx = colA.indexOf(marker);
    if (rowIdx < 0) {
      console.log(`  ❌ ${label}: セクション「${marker}」が見つかりません`);
      issues.push(`${label} にセクション「${marker}」がありません`);
      ok = false;
      continue;
    }

    // 直後の headerRanges 要素が列見出し（# でない）なら、見出し行の次行を検証
    const next = schema.headerRanges[i + 1];
    if (next && !(next.headers[0] ?? "").startsWith("# ")) {
      const actual = grid[rowIdx + 1] ?? [];
      next.headers.forEach((expected, c) => {
        if (expected && actual[c] !== expected) {
          const msg = `${label}「${marker}」列見出し不一致 [${c}]: 期待="${expected}" 実際="${actual[c] ?? ""}"`;
          console.log(`  ❌ ${msg}`);
          issues.push(msg);
          ok = false;
        }
      });
    }
  }

  // 必須設定キー（列A全体から検索）
  const keys = new Set(colA);
  for (const key of REQUIRED_SETTING_KEYS) {
    if (!keys.has(key)) {
      console.log(`  ❌ ${label}: 必須キー「${key}」が見つかりません`);
      issues.push(`設定シートに必須キー「${key}」がありません`);
      ok = false;
    }
  }

  if (ok) console.log(`  ✅ ${label}`);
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

    // 「設定」シートはセクション分割・可変行のため見出し検索で検証する
    if (schema.name === "設定") {
      await checkSettingsSheet(sheets, spreadsheetId, schema, issues);
      continue;
    }

    // その他のシートは先頭固定のヘッダー行をチェック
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
