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
  _textbookName: string,
  parts: TocPart[],
): Promise<number> {
  // A:テキスト番号, B:科目, C:パート名, D:見込み時間, E:優先度, F:ステータス, G:解禁日
  const rows = parts.map((part) => [
    textbookId,
    subject,
    part.name,
    String(part.estimatedMinutes),
    part.priority,
    "未着手",
    "",
  ]);

  await appendSheet(spreadsheetId, `${SHEET_NAME}!A:G`, rows);
  return rows.length;
}
