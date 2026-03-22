import { readSheet, writeSheet } from "./spreadsheet.js";
import { formatLocalDate } from "./scheduler.js";

const HOMEWORK_SHEET = "子供の宿題";

export type HomeworkTask = {
  rowIndex: number; // シート上の行番号（1-indexed, ヘッダー含む）
  date: string;
  subject: string;
  textbookId: string;
  partName: string;
  estimatedMinutes: number;
  priority: "must" | "normal" | "bonus";
  status: string; // 未着手 / 完了
};

export type DailyHomework = {
  date: string;
  must: HomeworkTask[];
  normal: HomeworkTask[];
  bonus: HomeworkTask[];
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
      priority: (r[5] as "must" | "normal" | "bonus") ?? "normal",
      status: r[6] ?? "未着手",
    };
    if (task.priority === "must") must.push(task);
    else if (task.priority === "normal") normal.push(task);
    else bonus.push(task);
  }

  return { date, must, normal, bonus };
}

/** 今日の宿題を取得 */
export async function getTodayHomework(spreadsheetId: string): Promise<DailyHomework> {
  const today = formatLocalDate(new Date());
  return getHomeworkForDate(spreadsheetId, today);
}

/** タスクを完了にする */
export async function completeTask(spreadsheetId: string, rowIndex: number): Promise<void> {
  const now = new Date().toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" });
  await writeSheet(spreadsheetId, `${HOMEWORK_SHEET}!G${rowIndex}:H${rowIndex}`, [["完了", now]]);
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

/** 朝の通知用メッセージを生成 */
export function formatMorningMessage(homework: DailyHomework): string {
  const allTasks = [...homework.must, ...homework.normal, ...homework.bonus];
  if (allTasks.length === 0) {
    return "YO！おはよう🎤 今日はミッションなし、REST DAYだ！\nテスト頑張ってこいよ💪";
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
  const allTasks = [...homework.must, ...homework.normal, ...homework.bonus];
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
