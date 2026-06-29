import { appendSheet, readSheet, writeSheet } from "./spreadsheet.js";
import { TEXTBOOK_BOUND_DAILY_KEYWORDS, formatLocalDate } from "./scheduler.js";

// 「もらったテキスト」の親行がサイクル内で日割り配分されるパートかを判定する。
// 1日分の完了で親を「完了」化すると、サイクル残り日分の配分が消える。
function isTextbookBoundDailyTask(partName: string): boolean {
  return TEXTBOOK_BOUND_DAILY_KEYWORDS.some((kw) => partName.includes(kw));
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
  const bigup: HomeworkTask[] = [];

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
    if (task.priority === "must") must.push(task);
    else if (task.priority === "normal") normal.push(task);
    else if (task.priority === "bigup") bigup.push(task);
    else bonus.push(task);
  }

  return { date, must, normal, bonus, bigup };
}

/** 今日の宿題を取得 */
export async function getTodayHomework(spreadsheetId: string): Promise<DailyHomework> {
  const today = formatLocalDate(new Date());
  return getHomeworkForDate(spreadsheetId, today);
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
    if (task.priority === "must") day.must.push(task);
    else if (task.priority === "normal") day.normal.push(task);
    else if (task.priority === "bigup") day.bigup.push(task);
    else day.bonus.push(task);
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

  // 「子供の宿題」シートを完了に
  if (note) {
    await writeSheet(spreadsheetId, `${HOMEWORK_SHEET}!G${task.rowIndex}:I${task.rowIndex}`, [
      ["完了", now, note],
    ]);
  } else {
    await writeSheet(spreadsheetId, `${HOMEWORK_SHEET}!G${task.rowIndex}:H${task.rowIndex}`, [
      ["完了", now],
    ]);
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

/** 前日の未完了タスクを繰り越す（must/normal/bonus いずれもBIGUP化） */
export async function carryOverUnfinishedTasks(spreadsheetId: string): Promise<HomeworkTask[]> {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = formatLocalDate(yesterday);
  const todayStr = formatLocalDate(today);

  const yesterdayHomework = await getHomeworkForDate(spreadsheetId, yesterdayStr);
  const todayHomework = await getHomeworkForDate(spreadsheetId, todayStr);
  const todayKeys = new Set(
    [
      ...todayHomework.must,
      ...todayHomework.normal,
      ...todayHomework.bonus,
      ...todayHomework.bigup,
    ].map((t) => `${t.textbookId}::${t.partName}`),
  );

  const rows: string[][] = [];
  const carried: HomeworkTask[] = [];

  // must未完了 → 翌日にBIGUPとして繰越
  const unfinishedMust = yesterdayHomework.must.filter((t) => t.status !== "完了");
  for (const t of unfinishedMust) {
    if (todayKeys.has(`${t.textbookId}::${t.partName}`)) continue;
    rows.push([
      `'${todayStr}`,
      t.subject,
      t.textbookId,
      t.partName,
      String(t.estimatedMinutes),
      "bigup",
      "未着手",
      "",
      "BIGUP(元must)",
    ]);
    carried.push(t);
  }

  // normal/bonus未完了 → BIGUPとして追加（既にBIGUPで存在する場合はスキップ）
  const unfinishedNormalBonus = [
    ...yesterdayHomework.normal.filter((t) => t.status !== "完了"),
    ...yesterdayHomework.bonus.filter((t) => t.status !== "完了"),
  ];
  for (const t of unfinishedNormalBonus) {
    if (todayKeys.has(`${t.textbookId}::${t.partName}`)) continue;
    rows.push([
      `'${todayStr}`,
      t.subject,
      t.textbookId,
      t.partName,
      String(t.estimatedMinutes),
      "bigup",
      "未着手",
      "",
      `BIGUP(元${t.priority})`,
    ]);
    carried.push(t);
  }

  // 前日以前の未完了BIGUPタスク → 今日の日付で再追加（永続化）
  const unfinishedBigup = yesterdayHomework.bigup.filter((t) => t.status !== "完了");
  for (const t of unfinishedBigup) {
    if (todayKeys.has(`${t.textbookId}::${t.partName}`)) continue;
    rows.push([
      `'${todayStr}`,
      t.subject,
      t.textbookId,
      t.partName,
      String(t.estimatedMinutes),
      "bigup",
      "未着手",
      "",
      t.note ?? "BIGUP",
    ]);
    carried.push(t);
  }

  if (rows.length > 0) {
    await appendSheet(spreadsheetId, `${HOMEWORK_SHEET}!A:I`, rows);
  }

  // 新テキストのタスク投入（昨日解禁されたテキスト）
  const { scheduleNewlyReleasedTextbooks, readTextbookParts } = await import("./scheduler.js");
  const newAssignments = await scheduleNewlyReleasedTextbooks(spreadsheetId);
  if (newAssignments.length > 0) {
    console.log(`📚 新テキスト ${newAssignments.length}件のタスクを投入しました`);
  }

  // 未スケジュール過去分のBIGUP投入
  // 「もらったテキスト」で解禁済み（releaseDate < 今日）かつ未完了で、
  // 「子供の宿題」シートのどの日付にも投入されていないパートを今日のBIGUPとして拾う。
  const allHomeworkRows = await readSheet(spreadsheetId, `${HOMEWORK_SHEET}!A:I`);
  const scheduledKeys = new Set<string>();
  for (let i = 1; i < allHomeworkRows.length; i++) {
    const r = allHomeworkRows[i];
    if (r[2] && r[3]) scheduledKeys.add(`${r[2]}::${r[3]}`);
  }
  const allParts = await readTextbookParts(spreadsheetId);
  const unscheduledRows: string[][] = [];
  for (const part of allParts) {
    // 解禁日不明 or 未来 → 対象外
    if (!part.releaseDate || part.releaseDate >= todayStr) continue;
    if (scheduledKeys.has(`${part.textbookId}::${part.partName}`)) continue;
    // mustパートの未スケジュール過去分も普通タスク扱いとしてポイント付与（normalにマッピング）
    const origPriority = part.priority === "bonus" ? "bonus" : "normal";
    unscheduledRows.push([
      `'${todayStr}`,
      part.subject,
      part.textbookId,
      part.partName,
      String(part.estimatedMinutes),
      "bigup",
      "未着手",
      "",
      `BIGUP(元${origPriority}, 未スケジュール)`,
    ]);
  }
  if (unscheduledRows.length > 0) {
    await appendSheet(spreadsheetId, `${HOMEWORK_SHEET}!A:I`, unscheduledRows);
    console.log(`📦 未スケジュール過去分 ${unscheduledRows.length}件をBIGUPとして投入しました`);
  }

  // 過去日付の未完了タスクを救出（昨日以前 / 既に bigup 連鎖が切れてしまった孤児）
  // carryOver は本来「昨日のみ」を対象にするので、2日以上前の未完了は孤児として残ってしまう。
  // ここでは 子供の宿題シート全体を見て、今日の行に未投入のものを BIGUP として今日に追加する。
  const refreshedHomeworkRows = await readSheet(spreadsheetId, `${HOMEWORK_SHEET}!A:I`);
  const todayPartKeys = new Set<string>();
  type PastTask = {
    textbookId: string;
    partName: string;
    subject: string;
    estimatedMinutes: number;
    priority: string;
    note: string;
  };
  const pastUnfinished: PastTask[] = [];
  for (let i = 1; i < refreshedHomeworkRows.length; i++) {
    const r = refreshedHomeworkRows[i];
    if (!r[0] || !r[3]) continue;
    const date = r[0];
    const status = r[6] ?? "";
    if (date === todayStr) {
      const key = r[2] ? `${r[2]}::${r[3]}` : `daily::${r[3]}`;
      todayPartKeys.add(key);
    } else if (date < todayStr && status !== "完了") {
      pastUnfinished.push({
        textbookId: r[2] ?? "",
        partName: r[3],
        subject: r[1] ?? "",
        estimatedMinutes: Number.parseInt(r[4], 10) || 0,
        priority: r[5] ?? "normal",
        note: r[8] ?? "",
      });
    }
  }
  // 同じ textbookId+partName が複数の過去日付に存在する場合は一度だけ拾う
  const salvageMap = new Map<string, PastTask>();
  for (const t of pastUnfinished) {
    // 毎日タスク（textbookId空）は救出対象外 — 過去の毎日タスクを今日に再投入しない
    if (!t.textbookId) continue;
    const key = `${t.textbookId}::${t.partName}`;
    if (todayPartKeys.has(key)) continue;
    if (!salvageMap.has(key)) salvageMap.set(key, t);
  }
  const salvageRows: string[][] = [];
  for (const t of salvageMap.values()) {
    let origPriority: "normal" | "bonus";
    if (t.priority === "bonus") origPriority = "bonus";
    else if (t.priority === "bigup") {
      const m = t.note.match(/元(normal|bonus)/);
      origPriority = m?.[1] === "bonus" ? "bonus" : "normal";
    } else {
      origPriority = "normal"; // must, normal, その他 → normal
    }
    salvageRows.push([
      `'${todayStr}`,
      t.subject,
      t.textbookId,
      t.partName,
      String(t.estimatedMinutes),
      "bigup",
      "未着手",
      "",
      `BIGUP(元${origPriority}, 救出)`,
    ]);
  }
  if (salvageRows.length > 0) {
    await appendSheet(spreadsheetId, `${HOMEWORK_SHEET}!A:I`, salvageRows);
    console.log(`🚑 過去の未完了 ${salvageRows.length}件を救出してBIGUPに追加しました`);
  }

  // 毎日タスク（テキスト無関係）を今日分として投入
  const { DAILY_TASKS } = await import("./textbook-template.js");
  const todayTaskKeys = new Set(
    [
      ...todayHomework.must,
      ...todayHomework.normal,
      ...todayHomework.bonus,
      ...todayHomework.bigup,
    ].map((t) => t.partName),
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

  return carried;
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
        lines.push(`  ⬜ ${t.subject} ${t.partName} (${t.estimatedMinutes}分)`);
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
        lines.push(`    ・${t.partName} (${t.estimatedMinutes}分)`);
      }
    }
  }

  if (homework.normal.length > 0) {
    lines.push("");
    lines.push("🟡 できたらBIG UP");
    for (const [subject, tasks] of groupBySubject(homework.normal)) {
      lines.push(`  【${subject}】`);
      for (const t of tasks) {
        lines.push(`    ・${t.partName} (${t.estimatedMinutes}分)`);
      }
    }
  }

  if (homework.bonus.length > 0) {
    lines.push("");
    lines.push("⚪ まだ余裕あるなら");
    for (const [subject, tasks] of groupBySubject(homework.bonus)) {
      lines.push(`  【${subject}】`);
      for (const t of tasks) {
        lines.push(`    ・${t.partName} (${t.estimatedMinutes}分)`);
      }
    }
  }

  if (homework.bigup.length > 0) {
    lines.push("");
    lines.push("🟣 やり残しBIGUP");
    for (const [subject, tasks] of groupBySubject(homework.bigup)) {
      lines.push(`  【${subject}】`);
      for (const t of tasks) {
        lines.push(`    ・${t.partName} (${t.estimatedMinutes}分)`);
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
      ? `  ✅ ${t.subject} ${t.partName} ── DONE`
      : `  ⬜ ${t.subject} ${t.partName} (${t.estimatedMinutes}分)`;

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
    lines.push("🟣 やり残しBIGUP");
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
            ? `  ✅ ${t.subject} ${t.partName} ── DONE`
            : `  ・${t.subject} ${t.partName} (${t.estimatedMinutes}分)`,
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
