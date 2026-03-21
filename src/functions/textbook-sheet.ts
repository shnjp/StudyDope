import type { TocPart } from "../ai/interface.js";
import { appendSheet } from "./spreadsheet.js";

const SHEET_NAME = "もらったテキスト";

/**
 * 「もらったテキスト」シートにパート行を追記する
 * @returns 追記した行数（= parts.length）
 */
export async function writeTextbookParts(
  spreadsheetId: string,
  textbookId: string,
  subject: string,
  textbookName: string,
  parts: TocPart[],
): Promise<number> {
  const rows = parts.map((part, i) => [
    textbookId, // A: テキスト番号
    subject, // B: 科目
    textbookName, // C: テキスト名
    String(i + 1), // D: パート番号
    part.name, // E: パート名
    String(part.estimatedMinutes), // F: 見込み時間（分）
    part.priority, // G: 優先度
    "", // H: 予定日
    "未開始", // I: ステータス
    "", // J: 完了日時
    "", // K: 写真URL
    "", // L: 備考
  ]);

  await appendSheet(spreadsheetId, `${SHEET_NAME}!A:L`, rows);
  return rows.length;
}
