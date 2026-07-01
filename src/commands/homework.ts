import { Command } from "commander";
import {
  formatMorningMessage,
  formatProgressMessage,
  getHomeworkForDate,
  getTodayHomework,
} from "../functions/daily-homework.js";
import { type Assignment, type ScheduleResult, generateSchedule } from "../functions/scheduler.js";

function formatResult(result: ScheduleResult): void {
  // 日付ごとにグループ化
  const byDate = new Map<string, Assignment[]>();
  for (const a of result.assignments) {
    if (!byDate.has(a.date)) byDate.set(a.date, []);
    byDate.get(a.date)!.push(a);
  }

  for (const [date, parts] of [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const totalMin = parts.reduce((sum, p) => sum + p.estimatedMinutes, 0);
    console.log(`\n📅 ${date} (${totalMin}分)`);
    // 科目でグループ化してソート
    const bySubject = new Map<string, Assignment[]>();
    for (const part of parts) {
      if (!bySubject.has(part.subject)) bySubject.set(part.subject, []);
      bySubject.get(part.subject)!.push(part);
    }
    for (const [subject, subjectParts] of bySubject) {
      const subTotal = subjectParts.reduce((sum, p) => sum + p.estimatedMinutes, 0);
      console.log(`  【${subject}】(${subTotal}分)`);
      for (const part of subjectParts) {
        console.log(`    - ${part.partName} (${part.estimatedMinutes}分)`);
      }
    }
  }

  if (result.unassigned.length > 0) {
    console.log("\n⚠️  割り当てられなかったパート:");
    for (const u of result.unassigned) {
      console.log(`  - [${u.subject}] ${u.partName}: ${u.reason}`);
    }
  }

  const totalAssigned = result.assignments.reduce((sum, a) => sum + a.estimatedMinutes, 0);
  console.log(
    `\n合計: ${result.assignments.length}件割り当て (${totalAssigned}分) / ${result.unassigned.length}件未割り当て`,
  );
}

const generateCommand = new Command("generate")
  .description("未スケジュールのパートを日ごとに配分する")
  .requiredOption("--start <date>", "開始日 (YYYY-MM-DD)")
  .requiredOption("--end <date>", "終了日 (YYYY-MM-DD, この日は含まない)")
  .option("--dry-run", "結果の表示のみ（シートへの書き込みをスキップ）")
  .action(async (options: { start: string; end: string; dryRun?: boolean }) => {
    const spreadsheetId = process.env.SPREADSHEET_ID;
    if (!spreadsheetId) {
      console.error("SPREADSHEET_ID が未設定です");
      process.exit(1);
    }

    console.log(`スケジュール生成: ${options.start} 〜 ${options.end}`);

    // dry-run も通常実行も同じ generateSchedule を使用
    // dry-run の場合はシートへの書き込みをスキップ（generateSchedule 内で差分更新される）
    if (options.dryRun) {
      console.log("[dry-run モード]\n");
    }
    const result = await generateSchedule(
      spreadsheetId,
      options.start,
      options.end,
      options.dryRun,
    );
    formatResult(result);
    if (options.dryRun) {
      console.log("\n[dry-run] シートへの書き込みをスキップしました");
    } else {
      console.log("\n✅ 「子供の宿題」シートに書き込みました");
    }
  });

const todayCommand = new Command("today")
  .description("TODAY'S MISSION 通知メッセージをそのまま出力する（デバッグ用）")
  .option("--date <date>", "対象日 (YYYY-MM-DD)。省略時は今日")
  .option("--progress", "朝の通知ではなく進捗表示（完了/未完了付き）で出力する")
  .action(async (options: { date?: string; progress?: boolean }) => {
    const spreadsheetId = process.env.SPREADSHEET_ID;
    if (!spreadsheetId) {
      console.error("SPREADSHEET_ID が未設定です");
      process.exit(1);
    }

    // --date 指定時はその日を、省略時はリセット時刻を考慮した「今日」を取得
    // （getTodayHomework は BigUp 動的提案も詰めるため通知に最も近い）
    const homework = options.date
      ? await getHomeworkForDate(spreadsheetId, options.date)
      : await getTodayHomework(spreadsheetId);

    const message = options.progress
      ? formatProgressMessage(homework)
      : formatMorningMessage(homework);
    console.log(message);
  });

export const homeworkCommand = new Command("homework")
  .description("子供の宿題スケジュール管理")
  .addCommand(generateCommand)
  .addCommand(todayCommand);
