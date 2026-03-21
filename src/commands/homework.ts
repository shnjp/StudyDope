import { Command } from "commander";
import {
  type Assignment,
  type ScheduleResult,
  assignPartsToDays,
  buildAvailableDays,
  generateDateRange,
  generateSchedule,
  readCalendar,
  readDayTypeLimits,
  readTextbookParts,
} from "../functions/scheduler.js";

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

    if (options.dryRun) {
      const [dayTypeLimits, calendar, parts] = await Promise.all([
        readDayTypeLimits(spreadsheetId),
        readCalendar(spreadsheetId),
        readTextbookParts(spreadsheetId),
      ]);

      console.log(`\n未スケジュールのパート: ${parts.length}件`);
      for (const p of parts) {
        console.log(
          `  [${p.priority.padEnd(6)}] ${p.subject} / ${p.partName} (${p.estimatedMinutes}分)`,
        );
      }

      const calendarMap = new Map<string, string>();
      for (const day of calendar) {
        calendarMap.set(day.date, day.dayType);
      }

      const dateRange = generateDateRange(options.start, options.end);
      const availableDays = buildAvailableDays(dateRange, calendarMap, dayTypeLimits);

      console.log(`\n利用可能日数: ${availableDays.length}日`);
      for (const d of availableDays) {
        const dayType = calendarMap.get(d.date) ?? "平日";
        console.log(`  ${d.date} [${dayType}] ${d.remainingMinutes}分`);
      }

      const result = assignPartsToDays(parts, availableDays);
      formatResult(result);
      console.log("\n[dry-run] シートへの書き込みをスキップしました");
    } else {
      const result = await generateSchedule(spreadsheetId, options.start, options.end);
      formatResult(result);
      console.log("\n✅ 「子供の宿題」シートに書き込みました");
    }
  });

export const homeworkCommand = new Command("homework")
  .description("子供の宿題スケジュール管理")
  .addCommand(generateCommand);
