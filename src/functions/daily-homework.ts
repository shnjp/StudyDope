import { appendSheet, readSheet, writeSheet } from "./spreadsheet.js";
import {
  TEXTBOOK_BOUND_DAILY_KEYWORDS,
  type TextbookRow,
  formatLocalDate,
  readTextbookParts,
} from "./scheduler.js";

// 「もらったテキスト」の親行がサイクル内で日割り配分されるパートかを判定する。
// 1日分の完了で親を「完了」化すると、サイクル残り日分の配分が消える。
function isTextbookBoundDailyTask(partName: string): boolean {
  return TEXTBOOK_BOUND_DAILY_KEYWORDS.some((kw) => partName.includes(kw));
}

// Fisher–Yates シャッフル（BigUp の提案をランダムに選ぶため）
function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const HOMEWORK_SHEET = "子供の宿題";

export type HomeworkTask = {
  rowIndex: number; // シート上の行番号（1-indexed, ヘッダー含む）
  date: string;
  subject: string;
  textbookId: string;
  partName: string;
  estimatedMinutes: number;
  priority: "must" | "normal" | "bonus" | "bigup";
  status: string; // 未着手 / 完了
  note?: string; // 備考列（BIGUP元優先度等）
};

export type DailyHomework = {
  date: string;
  must: HomeworkTask[];
  normal: HomeworkTask[];
  bonus: HomeworkTask[];
  bigup: HomeworkTask[];
};

/** 指定日の宿題を取得 */
export async function getHomeworkForDate(
  spreadsheetId: string,
  date: string,
): Promise<DailyHomework> {
  const rows = await readSheet(spreadsheetId, `${HOMEWORK_SHEET}!A:I`);
  const must: HomeworkTask[] = [];
  const normal: HomeworkTask[] = [];
  const bonus: HomeworkTask[] = [];

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r[0] || r[0] !== date) continue;
    const task: HomeworkTask = {
      rowIndex: i + 1,
      date: r[0],
      subject: r[1] ?? "",
      textbookId: r[2] ?? "",
      partName: r[3] ?? "",
      estimatedMinutes: Number.parseInt(r[4], 10) || 0,
      priority: (r[5] as HomeworkTask["priority"]) ?? "normal",
      status: r[6] ?? "未着手",
      note: r[8] ?? "",
    };
    // BigUp は動的ビュー（computeBigupSuggestions）で算出するためシートからは読まない。
    // 過去に書かれた bigup 行が残っていても無視する。
    if (task.priority === "must") must.push(task);
    else if (task.priority === "normal") normal.push(task);
    else if (task.priority === "bonus") bonus.push(task);
  }

  // bigup は動的算出に置き換わるため、シート由来は常に空とする
  return { date, must, normal, bonus, bigup: [] };
}

/** 今日の宿題を取得（BigUp は動的提案を詰める） */
export async function getTodayHomework(spreadsheetId: string): Promise<DailyHomework> {
  const today = formatLocalDate(new Date());
  const homework = await getHomeworkForDate(spreadsheetId, today);
  homework.bigup = await computeBigupSuggestions(spreadsheetId);
  return homework;
}

/**
 * BigUp の提案リストを動的に算出する（シートには書き込まない）。
 *
 * 「もらったテキスト」の未完了パートから、今日すでに割り当て済みのもの・
 * サイクル型/毎日型を除外し、やり残し（解禁済み）優先で count 件をランダムに選ぶ。
 * 呼ぶたびに選び直すため、提案は毎回変わる。
 *
 * 返り値の rowIndex は 0（シート行を持たない動的タスクの目印）。
 * note にはパート本来の優先度を `BIGUP(元normal|bonus)` 形式で埋め、
 * 既存の表示・ポイント抽出ロジックと互換にする（元must は普通タスク扱い=元normal）。
 */
export async function computeBigupSuggestions(
  spreadsheetId: string,
  count = 3,
): Promise<HomeworkTask[]> {
  const todayStr = formatLocalDate(new Date());

  // 今日すでに割り当て済みのパート（マスト/normal/bonus）は提案対象から除外
  const todayHomework = await getHomeworkForDate(spreadsheetId, todayStr);
  const scheduledTodayKeys = new Set(
    [...todayHomework.must, ...todayHomework.normal, ...todayHomework.bonus].map(
      (t) => `${t.textbookId}::${t.partName}`,
    ),
  );

  // 未完了パート（完了済みは readTextbookParts が除外済み）からプールを作る
  const parts = await readTextbookParts(spreadsheetId);
  const pool = parts.filter((p) => {
    if (!p.textbookId || !p.partName) return false;
    if (isTextbookBoundDailyTask(p.partName)) return false; // サイクル型/毎日型は対象外
    if (scheduledTodayKeys.has(`${p.textbookId}::${p.partName}`)) return false;
    return true;
  });

  // やり残し（解禁済み: releaseDate < today）優先 → 残り（未来分・解禁日未定）から補充
  const isLeftover = (p: TextbookRow) => Boolean(p.releaseDate && p.releaseDate < todayStr);
  const ordered = [
    ...shuffle(pool.filter(isLeftover)),
    ...shuffle(pool.filter((p) => !isLeftover(p))),
  ];

  return ordered.slice(0, count).map((p) => ({
    rowIndex: 0,
    date: todayStr,
    subject: p.subject,
    textbookId: p.textbookId,
    partName: p.partName,
    estimatedMinutes: p.estimatedMinutes,
    priority: "bigup" as const,
    status: "未着手",
    note: `BIGUP(元${p.priority === "bonus" ? "bonus" : "normal"})`,
  }));
}

/**
 * 今日から N 日分の宿題を日付ごとにまとめて取得する。
 * シートは1回だけ読み込み、タスクが無い日も空の DailyHomework として含める。
 */
export async function getWeekHomework(spreadsheetId: string, days = 7): Promise<DailyHomework[]> {
  const today = new Date();

  // 対象日付（今日含む N 日分）を順序付きで用意
  const targetDates: string[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(today);
    d.setDate(d.getDate() + i);
    targetDates.push(formatLocalDate(d));
  }

  const byDate = new Map<string, DailyHomework>();
  for (const date of targetDates) {
    byDate.set(date, { date, must: [], normal: [], bonus: [], bigup: [] });
  }

  const rows = await readSheet(spreadsheetId, `${HOMEWORK_SHEET}!A:I`);
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const day = byDate.get(r[0]);
    if (!day) continue;
    const task: HomeworkTask = {
      rowIndex: i + 1,
      date: r[0],
      subject: r[1] ?? "",
      textbookId: r[2] ?? "",
      partName: r[3] ?? "",
      estimatedMinutes: Number.parseInt(r[4], 10) || 0,
      priority: (r[5] as HomeworkTask["priority"]) ?? "normal",
      status: r[6] ?? "未着手",
      note: r[8] ?? "",
    };
    // BigUp は動的ビュー（computeBigupSuggestions）で扱うためシートからは読まない。
    // 週表示はスケジュール済みタスクの一覧なので bigup は常に空のまま。
    if (task.priority === "must") day.must.push(task);
    else if (task.priority === "normal") day.normal.push(task);
    else if (task.priority === "bonus") day.bonus.push(task);
  }

  return targetDates.map((date) => byDate.get(date)!);
}

const TEXTBOOK_SHEET = "もらったテキスト";

/** タスクを完了にする（子供の宿題 + もらったテキストの両方を更新） */
export async function completeTask(
  spreadsheetId: string,
  task: HomeworkTask,
  note?: string,
): Promise<void> {
  const now = new Date().toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" });

  // 完了対象の「子供の宿題」行を決める。
  // 通常タスクは自身の行（rowIndex）。動的BigUp（rowIndex=0, シート行なし）は
  // 同じパートの未完了行をシート全体から探して完了する（未来マストの先取り等の
  // 幽霊マスト防止）。該当行が無ければ「もらったテキスト」のみ完了にする。
  let rowsToComplete: number[];
  if (task.rowIndex > 0) {
    rowsToComplete = [task.rowIndex];
  } else {
    rowsToComplete = await findUnfinishedHomeworkRows(
      spreadsheetId,
      task.textbookId,
      task.partName,
    );
  }

  for (const rowIndex of rowsToComplete) {
    if (note) {
      await writeSheet(spreadsheetId, `${HOMEWORK_SHEET}!G${rowIndex}:I${rowIndex}`, [
        ["完了", now, note],
      ]);
    } else {
      await writeSheet(spreadsheetId, `${HOMEWORK_SHEET}!G${rowIndex}:H${rowIndex}`, [
        ["完了", now],
      ]);
    }
  }

  // 「もらったテキスト」シートの該当行も完了に（A:テキスト番号, C:パート名, F:ステータス）
  // ただしサイクル内日割り配分系（デイリーステップ・漢字の学習）は親行を更新しない
  if (!isTextbookBoundDailyTask(task.partName)) {
    const textbookRows = await readSheet(spreadsheetId, `${TEXTBOOK_SHEET}!A:G`);
    for (let i = 1; i < textbookRows.length; i++) {
      const r = textbookRows[i];
      if (r[0] === task.textbookId && r[2] === task.partName && r[5] !== "完了") {
        const sheetRow = i + 1;
        await writeSheet(spreadsheetId, `${TEXTBOOK_SHEET}!F${sheetRow}`, [["完了"]]);
        break;
      }
    }
  }
}

/** 同じ textbookId+partName の未完了行を「子供の宿題」シート全体から探す（1-indexed行番号） */
async function findUnfinishedHomeworkRows(
  spreadsheetId: string,
  textbookId: string,
  partName: string,
): Promise<number[]> {
  if (!textbookId || !partName) return [];
  const rows = await readSheet(spreadsheetId, `${HOMEWORK_SHEET}!A:I`);
  const matched: number[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (r[2] === textbookId && r[3] === partName && (r[6] ?? "") !== "完了") {
      matched.push(i + 1);
    }
  }
  return matched;
}

/** 科目名で未完了タスクをフィルタ */
export function findTasksBySubject(homework: DailyHomework, subject: string): HomeworkTask[] {
  const all = [...homework.must, ...homework.normal, ...homework.bonus];
  return all.filter((t) => t.subject.includes(subject) && t.status !== "完了");
}

/** パート名で未完了タスクを検索 */
export function findTaskByPartName(
  homework: DailyHomework,
  partName: string,
): HomeworkTask | undefined {
  const all = [...homework.must, ...homework.normal, ...homework.bonus];
  return all.find((t) => t.partName.includes(partName) && t.status !== "完了");
}

/** 明日〜N日後の未完了タスクを取得（先取り完了用） */
export async function getUpcomingTasks(spreadsheetId: string, days = 7): Promise<HomeworkTask[]> {
  const today = new Date();
  const todayStr = formatLocalDate(today);

  // 対象日付の集合を作成（明日〜N日後）
  const targetDates = new Set<string>();
  for (let i = 1; i <= days; i++) {
    const d = new Date(today);
    d.setDate(d.getDate() + i);
    targetDates.add(formatLocalDate(d));
  }

  const rows = await readSheet(spreadsheetId, `${HOMEWORK_SHEET}!A:I`);
  const tasks: HomeworkTask[] = [];

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r[0] || !targetDates.has(r[0])) continue;
    const status = r[6] ?? "未着手";
    if (status === "完了") continue;

    tasks.push({
      rowIndex: i + 1,
      date: r[0],
      subject: r[1] ?? "",
      textbookId: r[2] ?? "",
      partName: r[3] ?? "",
      estimatedMinutes: Number.parseInt(r[4], 10) || 0,
      priority: (r[5] as "must" | "normal" | "bonus") ?? "normal",
      status,
    });
  }

  return tasks;
}

/** タスクを先取り完了にする（備考に「先取り完了」を記載） */
export async function completeTaskEarly(spreadsheetId: string, task: HomeworkTask): Promise<void> {
  const now = new Date().toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" });

  // 「子供の宿題」シートを完了に（備考に先取り完了を記載）
  await writeSheet(spreadsheetId, `${HOMEWORK_SHEET}!G${task.rowIndex}:I${task.rowIndex}`, [
    ["完了", now, "先取り完了"],
  ]);

  // 「もらったテキスト」シートの該当行も完了に
  // ただしサイクル内日割り配分系（デイリーステップ・漢字の学習）は親行を更新しない
  if (!isTextbookBoundDailyTask(task.partName)) {
    const textbookRows = await readSheet(spreadsheetId, `${TEXTBOOK_SHEET}!A:G`);
    for (let i = 1; i < textbookRows.length; i++) {
      const r = textbookRows[i];
      if (r[0] === task.textbookId && r[2] === task.partName && r[5] !== "完了") {
        const sheetRow = i + 1;
        await writeSheet(spreadsheetId, `${TEXTBOOK_SHEET}!F${sheetRow}`, [["完了"]]);
        break;
      }
    }
  }
}

/**
 * 日次リセット処理。
 *
 * BigUp（やり残し・先の課題）はシートに書かず `computeBigupSuggestions` で動的に
 * 算出するようになったため、ここでは「その日に必要な実タスクの投入」だけを行う:
 * - 昨日解禁されたテキストのスケジュール投入
 * - 毎日タスク（テキスト無関係）の当日投入
 */
export async function runDailyReset(spreadsheetId: string): Promise<void> {
  const todayStr = formatLocalDate(new Date());
  const todayHomework = await getHomeworkForDate(spreadsheetId, todayStr);

  // 新テキストのタスク投入（昨日解禁されたテキスト）
  const { scheduleNewlyReleasedTextbooks } = await import("./scheduler.js");
  const newAssignments = await scheduleNewlyReleasedTextbooks(spreadsheetId);
  if (newAssignments.length > 0) {
    console.log(`📚 新テキスト ${newAssignments.length}件のタスクを投入しました`);
  }

  // 毎日タスク（テキスト無関係）を今日分として投入
  const { DAILY_TASKS } = await import("./textbook-template.js");
  const todayTaskKeys = new Set(
    [...todayHomework.must, ...todayHomework.normal, ...todayHomework.bonus].map((t) => t.partName),
  );
  const dailyRows: string[][] = [];
  for (const task of DAILY_TASKS) {
    if (!todayTaskKeys.has(task.partName)) {
      dailyRows.push([
        `'${todayStr}`,
        task.subject,
        "",
        task.partName,
        String(task.estimatedMinutes),
        task.priority,
        "未着手",
        "",
        "",
      ]);
    }
  }
  if (dailyRows.length > 0) {
    await appendSheet(spreadsheetId, `${HOMEWORK_SHEET}!A:I`, dailyRows);
    console.log(`📝 毎日タスク ${dailyRows.length}件を投入しました`);
  }
}

// ---- メッセージフォーマット ----

function groupBySubject(tasks: HomeworkTask[]): Map<string, HomeworkTask[]> {
  const map = new Map<string, HomeworkTask[]>();
  for (const t of tasks) {
    if (!map.has(t.subject)) map.set(t.subject, []);
    map.get(t.subject)!.push(t);
  }
  return map;
}

function progressBar(done: number, total: number): string {
  const filled = total > 0 ? Math.round((done / total) * 10) : 0;
  return "█".repeat(filled) + "░".repeat(10 - filled);
}

/** タスク名の末尾に付けるテキスト番号サフィックス（番号がなければ空文字） */
export function taskTextbookSuffix(task: { textbookId: string }): string {
  return task.textbookId ? ` [${task.textbookId}]` : "";
}

/** タスクの統一表示名: "科目 パート名 [テキスト番号]"（番号がなければ省略） */
export function formatTaskName(task: {
  subject: string;
  partName: string;
  textbookId: string;
}): string {
  return `${task.subject} ${task.partName}${taskTextbookSuffix(task)}`;
}

export type UnfinishedTextbook = {
  textbookId: string;
  subject: string;
  partName: string;
  estimatedMinutes: number;
};

/** 朝の通知用メッセージを生成 */
export function formatMorningMessage(
  homework: DailyHomework,
  unfinishedTextbooks?: UnfinishedTextbook[],
): string {
  const allTasks = [...homework.must, ...homework.normal, ...homework.bonus, ...homework.bigup];
  if (allTasks.length === 0) {
    const lines = ["YO！おはよう🎤 今日はミッションなし、REST DAYだ！"];
    if (unfinishedTextbooks && unfinishedTextbooks.length > 0) {
      lines.push("");
      lines.push("💰 やってないやつ片付けてポイントゲットするチャンスだぜ👇");
      const shown = unfinishedTextbooks.slice(0, 10);
      for (const t of shown) {
        lines.push(`  ⬜ ${formatTaskName(t)} (${t.estimatedMinutes}分)`);
      }
      if (unfinishedTextbooks.length > 10) {
        lines.push(`  ...他 ${unfinishedTextbooks.length - 10}件`);
      }
    } else {
      lines.push("テスト頑張ってこいよ💪");
    }
    return lines.join("\n");
  }

  const lines: string[] = [];
  lines.push("YO！おはよう、今日も始めようぜ🎤 ドープ師匠参上！");
  lines.push("");
  lines.push(`📚 TODAY'S MISSION (${homework.date})`);
  lines.push("━━━━━━━━━━━━━━");

  if (homework.must.length > 0) {
    lines.push("");
    lines.push("🔴 マスト");
    for (const [subject, tasks] of groupBySubject(homework.must)) {
      lines.push(`  【${subject}】`);
      for (const t of tasks) {
        lines.push(`    ・${t.partName}${taskTextbookSuffix(t)} (${t.estimatedMinutes}分)`);
      }
    }
  }

  if (homework.normal.length > 0) {
    lines.push("");
    lines.push("🟡 できたらBIG UP");
    for (const [subject, tasks] of groupBySubject(homework.normal)) {
      lines.push(`  【${subject}】`);
      for (const t of tasks) {
        lines.push(`    ・${t.partName}${taskTextbookSuffix(t)} (${t.estimatedMinutes}分)`);
      }
    }
  }

  if (homework.bonus.length > 0) {
    lines.push("");
    lines.push("⚪ まだ余裕あるなら");
    for (const [subject, tasks] of groupBySubject(homework.bonus)) {
      lines.push(`  【${subject}】`);
      for (const t of tasks) {
        lines.push(`    ・${t.partName}${taskTextbookSuffix(t)} (${t.estimatedMinutes}分)`);
      }
    }
  }

  if (homework.bigup.length > 0) {
    lines.push("");
    lines.push("🟣 BIGUP（他にもやってみる？）");
    for (const [subject, tasks] of groupBySubject(homework.bigup)) {
      lines.push(`  【${subject}】`);
      for (const t of tasks) {
        lines.push(`    ・${t.partName}${taskTextbookSuffix(t)} (${t.estimatedMinutes}分)`);
      }
    }
  }

  const mustMin = homework.must.reduce((s, t) => s + t.estimatedMinutes, 0);
  const totalMin = allTasks.reduce((s, t) => s + t.estimatedMinutes, 0);
  lines.push("");
  if (mustMin === totalMin) {
    lines.push(`マストだけで: 約${mustMin}分`);
  } else {
    lines.push(`マストだけで: 約${mustMin}分 / 全部やったら: 約${totalMin}分`);
  }
  lines.push("");
  lines.push("終わったら写真撮ってドロップしな📸👊");

  return lines.join("\n");
}

/** 進捗確認用メッセージを生成（完了/未完了を表示） */
export function formatProgressMessage(homework: DailyHomework): string {
  const allTasks = [...homework.must, ...homework.normal, ...homework.bonus, ...homework.bigup];
  if (allTasks.length === 0) {
    return "今日はミッションなし、REST DAYだ🎤";
  }

  const lines: string[] = [];
  lines.push(`📚 TODAY'S MISSION (${homework.date})`);
  lines.push("━━━━━━━━━━━━━━");

  const formatTask = (t: HomeworkTask) =>
    t.status === "完了"
      ? `  ✅ ${formatTaskName(t)} ── DONE`
      : `  ⬜ ${formatTaskName(t)} (${t.estimatedMinutes}分)`;

  if (homework.must.length > 0) {
    lines.push("");
    lines.push("🔴 マスト");
    for (const t of homework.must) lines.push(formatTask(t));
  }

  if (homework.normal.length > 0) {
    lines.push("");
    lines.push("🟡 できたらBIG UP");
    for (const t of homework.normal) lines.push(formatTask(t));
  }

  if (homework.bonus.length > 0) {
    lines.push("");
    lines.push("⚪ まだ余裕あるなら");
    for (const t of homework.bonus) lines.push(formatTask(t));
  }

  if (homework.bigup.length > 0) {
    lines.push("");
    lines.push("🟣 BIGUP（他にもやってみる？）");
    // 多すぎるとDiscordの文字数制限を超えてクラッシュするので先頭4件まで表示
    const BIGUP_DISPLAY_LIMIT = 4;
    for (const t of homework.bigup.slice(0, BIGUP_DISPLAY_LIMIT)) lines.push(formatTask(t));
    const rest = homework.bigup.length - BIGUP_DISPLAY_LIMIT;
    if (rest > 0) {
      lines.push(`  …ほか${rest}件（全部は /bigup一覧 で確認しな👊）`);
    }
  }

  const mustDone = homework.must.filter((t) => t.status === "完了").length;
  const mustTotal = homework.must.length;
  lines.push("");
  lines.push(`進捗: ${progressBar(mustDone, mustTotal)} ${mustDone}/${mustTotal} マスト完了`);

  if (mustDone === mustTotal && mustTotal > 0) {
    lines.push("\nパーフェクト！！🎉🔥");
  } else if (mustDone > 0) {
    lines.push("\n残りの分を片付けろ、あと少しだ🔥");
  }

  return lines.join("\n");
}

const WEEKDAY_JA = ["日", "月", "火", "水", "木", "金", "土"];

/** "2026-06-26" → "6/26(金)" 形式に整形する */
function formatDateHeader(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  return `${d.getMonth() + 1}/${d.getDate()}(${WEEKDAY_JA[d.getDay()]})`;
}

/**
 * 1週間分の宿題メッセージを生成する。
 * マストは全タスクを列挙し、それ以外（normal/bonus/bigup）は件数・合計分のみ表示。
 * Discordの2000文字制限に収まるよう、日単位で区切った複数メッセージ（string[]）を返す。
 */
export function formatWeekMessage(weekly: DailyHomework[]): string[] {
  const CHAR_LIMIT = 1900;
  const messages: string[] = [];
  let current = "📅 THIS WEEK'S MISSION\n━━━━━━━━━━━━━━";

  const pushBlock = (block: string) => {
    if (current.length + 1 + block.length > CHAR_LIMIT) {
      messages.push(current);
      current = block;
    } else {
      current += `\n${block}`;
    }
  };

  let weekMustMin = 0;
  let weekTotalMin = 0;

  for (const day of weekly) {
    const lines: string[] = ["", `📌 ${formatDateHeader(day.date)}`];

    const dayMustMin = day.must.reduce((s, t) => s + t.estimatedMinutes, 0);
    const otherTasks = [...day.normal, ...day.bonus, ...day.bigup];
    const dayOtherMin = otherTasks.reduce((s, t) => s + t.estimatedMinutes, 0);
    weekMustMin += dayMustMin;
    weekTotalMin += dayMustMin + dayOtherMin;

    if (day.must.length === 0 && otherTasks.length === 0) {
      lines.push("  REST DAY 🛌");
      pushBlock(lines.join("\n"));
      continue;
    }

    if (day.must.length > 0) {
      lines.push("🔴 マスト");
      for (const t of day.must) {
        lines.push(
          t.status === "完了"
            ? `  ✅ ${formatTaskName(t)} ── DONE`
            : `  ・${formatTaskName(t)} (${t.estimatedMinutes}分)`,
        );
      }
    }

    if (otherTasks.length > 0) {
      const done = otherTasks.filter((t) => t.status === "完了").length;
      const doneSuffix = done > 0 ? ` / ${done}件完了` : "";
      lines.push(`🟡 BIG UP他: ${otherTasks.length}件 (${dayOtherMin}分)${doneSuffix}`);
    }

    pushBlock(lines.join("\n"));
  }

  const summary =
    weekMustMin === weekTotalMin
      ? `\n━━━━━━━━━━━━━━\n今週のマスト合計: 約${weekMustMin}分`
      : `\n━━━━━━━━━━━━━━\n今週のマスト合計: 約${weekMustMin}分 / 全部やったら: 約${weekTotalMin}分`;
  pushBlock(summary);

  messages.push(current);
  return messages;
}
