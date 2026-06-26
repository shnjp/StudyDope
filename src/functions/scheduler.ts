import { appendSheet, ensureRowCount, readSheet, writeSheet } from "./spreadsheet.js";
import type { SapixClassTimetable } from "../ai/interface.js";
import { readSetting } from "./settings.js";
import { DAILY_TASKS } from "./textbook-template.js";

const SCHEDULE_SHEET = "年間スケジュール";
const TEXTBOOK_SHEET = "もらったテキスト";
const HOMEWORK_SHEET = "子供の宿題";
const SETTINGS_SHEET = "設定";

/** もらったテキストの1行 */
export type TextbookRow = {
  textbookId: string;
  subject: string;
  partName: string;
  estimatedMinutes: number;
  priority: "must" | "normal" | "bonus";
  releaseDate?: string; // 解禁日（授業日）
};

/** 年間スケジュールの1行 */
export type CalendarDay = {
  date: string;
  dayOfWeek: string;
  dayType: string;
  note: string;
};

/** スケジュール結果の1割り当て */
export type Assignment = {
  date: string;
  subject: string;
  textbookId: string;
  partName: string;
  estimatedMinutes: number;
  priority: string;
};

/** スケジュール結果 */
export type ScheduleResult = {
  assignments: Assignment[];
  unassigned: { partName: string; subject: string; reason: string }[];
};

/** 毎日系タスクのキーワード */
const DAILY_TASK_KEYWORDS = ["デイリーステップ", "基礎力トレーニング", "漢字の学習", "言葉ナビ"];

/**
 * 「もらったテキスト」に親行を持ち、サイクル内で日割り配分されるデイリー系パートのキーワード。
 * これらは子供の宿題1行を完了しても親行を完了化してはいけない（サイクル全日が完了して
 * 初めて親完了とみなす）。
 *
 * 基礎力トレーニング・言葉ナビは textbook-template.ts の DAILY_TASKS で「テキスト無関係の
 * 毎日タスク」として別管理されており、もらったテキストに親行を持たないためここには含めない。
 */
export const TEXTBOOK_BOUND_DAILY_KEYWORDS = ["デイリーステップ", "漢字の学習"];

function isDailyTask(partName: string): boolean {
  return DAILY_TASK_KEYWORDS.some((kw) => partName.includes(kw));
}

/**
 * 必須日課（マスト内で最優先配分するタスク）の1件。
 * 科目 + パート名キーワードで該当パートを特定する。
 *
 * 完了判定・報酬は優先度（must/normal/bonus）でこれまで通り扱い、ここは
 * 「マスト内で先に時間枠を確保する配分順」だけに使う。
 */
export type EssentialDaily = { subject: string; partKeyword: string };

/** 設定シートの ESSENTIAL_DAILY が未設定のときに使うデフォルト */
export const DEFAULT_ESSENTIAL_DAILY: EssentialDaily[] = [
  { subject: "算数", partKeyword: "基礎力トレーニング" },
  { subject: "国語", partKeyword: "言葉ナビ" },
  { subject: "理科", partKeyword: "デイリーステップ" },
];

/**
 * 設定シートの ESSENTIAL_DAILY 値をパースする。
 * 形式: "算数/基礎力トレーニング, 国語/言葉ナビ, 理科/デイリーステップ"
 * （区切りは "," または "、"、科目とパート名キーワードは "/" で区切る）
 * 未設定・空・全件不正なら DEFAULT_ESSENTIAL_DAILY を返す。
 */
export function parseEssentialDaily(value: string | undefined): EssentialDaily[] {
  if (!value?.trim()) return DEFAULT_ESSENTIAL_DAILY;
  const items = value
    .split(/[,、]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [subject, partKeyword] = s.split("/").map((x) => x.trim());
      return subject && partKeyword ? { subject, partKeyword } : null;
    })
    .filter((x): x is EssentialDaily => x != null);
  return items.length > 0 ? items : DEFAULT_ESSENTIAL_DAILY;
}

/** パートが必須日課に該当するか */
export function isEssentialDaily(
  subject: string,
  partName: string,
  list: EssentialDaily[],
): boolean {
  return list.some((e) => e.subject === subject && partName.includes(e.partKeyword));
}

// ---- 曜日ごとの科目巡回順（ラウンドロビン配分） ----

/** 曜日 → 科目の巡回順（先頭＝その日のメイン科目） */
export type WeekdaySubjectOrder = Map<string, string[]>;

/** 日曜始まりの曜日表（Date.getDay() のインデックスに対応） */
const WEEKDAY_SEQUENCE = ["日", "月", "火", "水", "木", "金", "土"] as const;

/**
 * 設定シートの WEEKDAY_SUBJECT_ORDER 値をパースする。
 * 形式: "火:算数,国語,理科,社会; 木:国語,理科,社会,算数; 土:理科,社会,算数,国語; 日:算数,国語,理科,社会"
 * （エントリ区切り ";" / 改行、曜日と科目リストの区切り ":"、科目同士 "," / "、" / "，"）
 * 未設定・空なら空 Map を返す（呼び出し側で時間割からの自動導出にフォールバックする）。
 */
export function parseWeekdaySubjectOrder(value: string | undefined): WeekdaySubjectOrder {
  const map: WeekdaySubjectOrder = new Map();
  if (!value?.trim()) return map;
  for (const entry of value.split(/[;；\n]/)) {
    const [dowPart, subjectsPart] = entry.split(/[:：]/);
    const dow = dowPart?.trim();
    if (!dow || !subjectsPart) continue;
    const subjects = subjectsPart
      .split(/[,，、]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (subjects.length > 0) map.set(dow, subjects);
  }
  return map;
}

/**
 * 時間割から曜日ごとの科目巡回順を自動導出する（WEEKDAY_SUBJECT_ORDER 未設定時のフォールバック）。
 *
 * 各曜日のメイン科目 = その曜日以前（自身を含む）で最も近い授業日の科目。
 * メイン科目を先頭に、残りの科目を続ける。
 * クラス変更で時間割を入れ替えれば巡回順も自動追従する。
 */
export function deriveWeekdaySubjectOrder(timetable: SapixClassTimetable): WeekdaySubjectOrder {
  const lessonDayToSubjects = new Map<string, string[]>();
  for (const e of timetable.schedule) {
    lessonDayToSubjects.set(e.dayOfWeek, [...new Set(e.subjects.map(normalizeSubject))]);
  }
  if (lessonDayToSubjects.size === 0) return new Map();

  const allSubjects = [...new Set([...lessonDayToSubjects.values()].flat())];
  const result: WeekdaySubjectOrder = new Map();

  for (let i = 0; i < WEEKDAY_SEQUENCE.length; i++) {
    // この曜日以前（自身を含む）で最も近い授業日の科目を探す
    let main: string[] = [];
    for (let back = 0; back < WEEKDAY_SEQUENCE.length; back++) {
      const idx = (i - back + WEEKDAY_SEQUENCE.length) % WEEKDAY_SEQUENCE.length;
      const subs = lessonDayToSubjects.get(WEEKDAY_SEQUENCE[idx]);
      if (subs && subs.length > 0) {
        main = subs;
        break;
      }
    }
    result.set(WEEKDAY_SEQUENCE[i], [...main, ...allSubjects.filter((s) => !main.includes(s))]);
  }
  return result;
}

/** 日付文字列から日本語曜日を返す（JSTセーフ） */
function dayOfWeekJa(dateStr: string): string {
  return WEEKDAY_SEQUENCE[new Date(`${dateStr}T00:00:00`).getDay()];
}

/** ラウンドロビン配分の対象アイテム（通常タスク＋有効期間） */
type RegularItem = {
  task: TextbookRow;
  windowStart: string; // 授業日（この日より後が有効）
  windowEnd: string; // 次の授業日（この日より前が有効）。空なら配置不可
};

/**
 * 通常タスクを日付順・曜日ごとの科目巡回でラウンドロビン配分する。
 *
 * - 科目ごとに優先度（must→normal→bonus）→締切早い順のキューを作る。
 * - 日付順に各日を見て、その曜日の科目巡回順に「1タスクずつ」詰める（1巡で全科目に枠を回す）。
 *   先頭＝メイン科目が毎巡で先取りするため、メイン科目が自然と厚くなりつつ他科目も入る。
 * - 各タスクは自分のサイクル期間内（授業日〜次授業日の間）の日にのみ置ける。
 * - 授業日（塾あり）はマスト専用とするため通常タスクを置かない。
 */
function assignRegularRoundRobin(
  items: RegularItem[],
  days: DaySlot[],
  weekdayOrder: WeekdaySubjectOrder,
  lessonDates: Set<string>,
  assignments: Assignment[],
  unassigned: ScheduleResult["unassigned"],
): void {
  if (items.length === 0) return;
  const priorityOrder = { must: 0, normal: 1, bonus: 2 } as const;

  const queues = new Map<string, RegularItem[]>();
  for (const it of items) {
    if (!queues.has(it.task.subject)) queues.set(it.task.subject, []);
    queues.get(it.task.subject)!.push(it);
  }
  for (const q of queues.values()) {
    q.sort(
      (a, b) =>
        priorityOrder[a.task.priority] - priorityOrder[b.task.priority] ||
        a.windowStart.localeCompare(b.windowStart) ||
        a.task.partName.localeCompare(b.task.partName),
    );
  }
  const allSubjects = [...queues.keys()];

  const dayList = days
    .filter((d) => d.remainingMinutes > 0 && !lessonDates.has(d.date))
    .sort((a, b) => a.date.localeCompare(b.date));

  for (const day of dayList) {
    const configured = weekdayOrder.get(dayOfWeekJa(day.date)) ?? [];
    // 設定にない科目はキューの登場順で末尾に補完（取りこぼし防止）
    const order = [...configured, ...allSubjects.filter((s) => !configured.includes(s))];
    let placed = true;
    while (day.remainingMinutes > 0 && placed) {
      placed = false;
      for (const subject of order) {
        const q = queues.get(subject);
        if (!q || q.length === 0) continue;
        const idx = q.findIndex(
          (it) =>
            it.windowEnd !== "" &&
            it.windowStart < day.date &&
            day.date < it.windowEnd &&
            it.task.estimatedMinutes <= day.remainingMinutes,
        );
        if (idx < 0) continue;
        const [it] = q.splice(idx, 1);
        day.remainingMinutes -= it.task.estimatedMinutes;
        assignments.push({
          date: day.date,
          subject: it.task.subject,
          textbookId: it.task.textbookId,
          partName: it.task.partName,
          estimatedMinutes: it.task.estimatedMinutes,
          priority: it.task.priority,
        });
        placed = true;
      }
    }
  }

  for (const q of queues.values()) {
    for (const it of q) {
      unassigned.push({
        partName: it.task.partName,
        subject: it.task.subject,
        reason: "時間枠に収まらなかった",
      });
    }
  }
}

/** 日課パートを「必須日課を先に」並べ替える（in-place、安定的に先頭へ寄せる） */
function sortEssentialFirst<T extends { subject: string; partName: string }>(
  parts: T[],
  essential: EssentialDaily[],
): void {
  parts.sort((a, b) => {
    const ae = isEssentialDaily(a.subject, a.partName, essential) ? 0 : 1;
    const be = isEssentialDaily(b.subject, b.partName, essential) ? 0 : 1;
    return ae - be;
  });
}

/** 日課パートを対象日へ均等配分する（残時間を消費しながら assignments に追加） */
function spreadDailyAcross(part: TextbookRow, dayRefs: DaySlot[], assignments: Assignment[]): void {
  if (dayRefs.length === 0) return;
  const minutesPerDay = Math.ceil(part.estimatedMinutes / dayRefs.length);
  for (const day of dayRefs) {
    const allocated = Math.min(minutesPerDay, day.remainingMinutes);
    if (allocated > 0) {
      day.remainingMinutes -= allocated;
      assignments.push({
        date: day.date,
        subject: part.subject,
        textbookId: part.textbookId,
        partName: part.partName,
        estimatedMinutes: allocated,
        priority: part.priority,
      });
    }
  }
}

// ---- ローカル日付ユーティリティ（JSTセーフ） ----

export function formatLocalDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** 日付範囲を生成（startDate含む、endDate含まない） */
export function generateDateRange(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  const current = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  while (current < end) {
    dates.push(formatLocalDate(current));
    current.setDate(current.getDate() + 1);
  }
  return dates;
}

// ---- データ読み込み ----

/** 設定シートから日程タイプ定義を読む */
export async function readDayTypeLimits(spreadsheetId: string): Promise<Map<string, number>> {
  // 日程タイプ定義テーブル: A列=タイプ名, B列=説明, C列=学習時間上限（分）。
  // ヘッダー行（C列が数値でない）は数値チェックで除外される。
  const rows = await readSheet(spreadsheetId, `${SETTINGS_SHEET}!A14:C25`);
  const map = new Map<string, number>();
  for (const row of rows) {
    const name = row[0];
    const minutes = Number.parseInt(row[2], 10);
    if (name && Number.isFinite(minutes)) {
      map.set(name, minutes);
    }
  }
  return map;
}

/** 設定シートから日程タイプごとのマスト全完了ポイントを読む */
export async function readDayTypePoints(spreadsheetId: string): Promise<Map<string, number>> {
  // 日程タイプ定義テーブル: A列=タイプ名, D列=マスト全完了ポイント（pt）。
  // ヘッダー行（D列が数値でない）は数値チェックで除外される。
  const rows = await readSheet(spreadsheetId, `${SETTINGS_SHEET}!A14:D25`);
  const map = new Map<string, number>();
  for (const row of rows) {
    const name = row[0];
    const points = Number.parseInt(row[3], 10);
    if (name && Number.isFinite(points)) {
      map.set(name, points);
    }
  }
  return map;
}

/** 年間スケジュールを読む */
export async function readCalendar(spreadsheetId: string): Promise<CalendarDay[]> {
  const rows = await readSheet(spreadsheetId, `${SCHEDULE_SHEET}!A:D`);
  return rows
    .slice(1)
    .filter((r) => r[0])
    .map((r) => ({
      date: r[0],
      dayOfWeek: r[1] ?? "",
      dayType: r[2] ?? "",
      note: r[3] ?? "",
    }));
}

/** 設定シートの SAPIX_TIMETABLE_JSON をパースする（未設定・失敗時は null） */
export function parseTimetableSetting(json: string | undefined): SapixClassTimetable | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as SapixClassTimetable;
  } catch {
    console.warn("時間割の解析に失敗、フラット配分にフォールバック");
    return null;
  }
}

/**
 * 年間スケジュールの自由記述な日程タイプ名を、設定シートの正規タイプへ解決する。
 *
 * SAPIX のテスト名・講習名は回ごとに変わる（例: 「7月度組分けテスト」「夏期講習マンスリー
 * 確認テスト」）。これらを設定シートの日程タイプ表に都度追加するのは現実的でないため、
 * キーワードで正規タイプへ寄せる。判定順:
 *   1. 設定表に登録済みの正規名と完全一致 → そのまま
 *   2. 「テスト」「サピックスオープン」を含む → 試験日（※「夏期講習〜テスト」もテスト優先）
 *   3. 「講習」を含む → 講習（春期・夏期・冬期をまとめる）
 *   4. それ以外（未知の名前）→ 平日（デフォルト）
 */
export function normalizeDayType(rawType: string, knownTypes: Set<string>): string {
  if (!rawType) return "平日";
  if (knownTypes.has(rawType)) return rawType;
  if (rawType.includes("テスト") || rawType.includes("サピックスオープン")) return "試験日";
  if (rawType.includes("講習")) return "講習";
  return "平日";
}

/**
 * 時間割を基準にカレンダーを解釈し、日付→日程タイプのマップと授業日集合を返す。
 *
 * 年間スケジュールは全クラス共通の授業日に「塾あり」を付けるため、このクラスの授業曜日
 * （時間割にある曜日）でない「塾あり」日が混ざる。これらは実際には授業がない学習日なので
 * 「平日」として扱い、通常タスク（宿題）を置けるようにする。授業曜日の「塾あり」のみを
 * 真の授業日（マスト専用日）とみなす。重複行は Map / Set により自動的に集約される。
 *
 * 日程タイプ名は normalizeDayType で正規タイプへ解決する。さらに試験日の前日1日を
 * 「試験前」に昇格させる（前日が塾あり等で勉強枠が確保済みの日は上書きしない）。
 */
export function buildCalendarView(
  calendar: CalendarDay[],
  timetable: SapixClassTimetable | null,
  knownTypes: Set<string> = new Set(),
): { calendarMap: Map<string, string>; lessonDates: Set<string> } {
  const lessonWeekdays = new Set(timetable?.schedule.map((s) => s.dayOfWeek) ?? []);
  const calendarMap = new Map<string, string>();
  for (const day of calendar) {
    let type = day.dayType;
    if (
      type === "塾あり" &&
      lessonWeekdays.size > 0 &&
      !lessonWeekdays.has(dayOfWeekJa(day.date))
    ) {
      type = "平日";
    }
    calendarMap.set(day.date, normalizeDayType(type, knownTypes));
  }
  const lessonDates = new Set([...calendarMap].filter(([, t]) => t === "塾あり").map(([d]) => d));

  // 試験日の前日1日を「試験前」に昇格。ただし塾あり・講習・試験日・試験前など
  // 既に勉強枠が確保されている日は上書きしない（カレンダー未登録/平日/休日のみ対象）。
  const examDates = [...calendarMap].filter(([, t]) => t === "試験日").map(([d]) => d);
  for (const examDate of examDates) {
    const prev = new Date(`${examDate}T00:00:00`);
    prev.setDate(prev.getDate() - 1);
    const prevDate = formatLocalDate(prev);
    const prevType = calendarMap.get(prevDate);
    if (prevType === undefined || prevType === "平日" || prevType === "休日") {
      calendarMap.set(prevDate, "試験前");
    }
  }

  return { calendarMap, lessonDates };
}

/** もらったテキストの全パートを読む */
export async function readTextbookParts(spreadsheetId: string): Promise<TextbookRow[]> {
  // A:テキスト番号, B:科目, C:パート名, D:見込み時間, E:優先度, F:ステータス, G:解禁日
  const rows = await readSheet(spreadsheetId, `${TEXTBOOK_SHEET}!A:G`);
  const parts: TextbookRow[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r[0]) continue;
    const status = r[5] ?? "";
    if (status === "完了") continue; // 完了済みパーツはスケジュール対象外
    parts.push({
      textbookId: r[0],
      subject: r[1] ?? "",
      partName: r[2] ?? "",
      estimatedMinutes: Number.parseInt(r[3], 10) || 0,
      priority: (r[4] as "must" | "normal" | "bonus") ?? "normal",
      releaseDate: r[6] ?? undefined,
    });
  }
  return parts;
}

// ---- スケジューリングロジック ----

type DaySlot = { date: string; remainingMinutes: number };

/**
 * パートを日ごとに配分する
 *
 * 方針:
 * - 毎日系タスク（デイリーステップ、基礎力トレーニング、漢字等）は全日に均等配分
 * - 通常タスクは科目ごとにまとめて、優先度順（must → normal → bonus）に前詰め
 */
export function assignPartsToDays(
  parts: TextbookRow[],
  availableDays: DaySlot[],
  essential: EssentialDaily[] = DEFAULT_ESSENTIAL_DAILY,
): ScheduleResult {
  const assignments: Assignment[] = [];
  const unassigned: ScheduleResult["unassigned"] = [];
  const days = availableDays.map((d) => ({ ...d }));

  // 毎日系と通常タスクを分離
  const dailyParts = parts.filter((p) => isDailyTask(p.partName));
  const regularParts = parts.filter((p) => !isDailyTask(p.partName));

  // 必須日課を先に配分して時間枠を確保する（残りのマスト日課は後）
  sortEssentialFirst(dailyParts, essential);

  // ---- 毎日系タスク: 日数で割って各日に配分 ----
  const activeDays = days.filter((d) => d.remainingMinutes > 0);
  for (const part of dailyParts) {
    const eligible = part.releaseDate
      ? activeDays.filter((d) => d.date > part.releaseDate!)
      : activeDays;
    if (eligible.length === 0) {
      unassigned.push({
        partName: part.partName,
        subject: part.subject,
        reason: "利用可能な日がない",
      });
      continue;
    }
    const minutesPerDay = Math.ceil(part.estimatedMinutes / eligible.length);
    for (const day of eligible) {
      const allocated = Math.min(minutesPerDay, day.remainingMinutes);
      if (allocated > 0) {
        day.remainingMinutes -= allocated;
        assignments.push({
          date: day.date,
          subject: part.subject,
          textbookId: part.textbookId,
          partName: part.partName,
          estimatedMinutes: allocated,
          priority: part.priority,
        });
      }
    }
  }

  // ---- 通常タスク: 科目ブロック単位で配分 ----
  const priorityOrder = { must: 0, normal: 1, bonus: 2 };

  const bySubject = new Map<string, TextbookRow[]>();
  for (const part of regularParts) {
    if (!bySubject.has(part.subject)) bySubject.set(part.subject, []);
    bySubject.get(part.subject)!.push(part);
  }
  for (const group of bySubject.values()) {
    group.sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority]);
  }

  for (const [, group] of bySubject) {
    for (const part of group) {
      const day = days.find(
        (d) =>
          d.remainingMinutes >= part.estimatedMinutes &&
          (!part.releaseDate || d.date > part.releaseDate),
      );
      if (day) {
        day.remainingMinutes -= part.estimatedMinutes;
        assignments.push({
          date: day.date,
          subject: part.subject,
          textbookId: part.textbookId,
          partName: part.partName,
          estimatedMinutes: part.estimatedMinutes,
          priority: part.priority,
        });
      } else {
        unassigned.push({
          partName: part.partName,
          subject: part.subject,
          reason: "時間枠に収まらなかった",
        });
      }
    }
  }

  return { assignments, unassigned };
}

// ---- 授業サイクル対応スケジューリング ----

/** テキストIDプレフィックス → 科目 */
const TEXTBOOK_SUBJECT_PREFIX: Record<string, string> = {
  "510": "算数",
  "52A": "国語",
  "52B": "国語",
  "530": "理科",
  "540": "社会",
};

/** テキストIDからDナンバーの数字部分を抽出（例: "510-05" → "05"） */
function extractDNumberSuffix(textbookId: string): string | null {
  const match = textbookId.match(/-(\d+)$/);
  return match ? match[1] : null;
}

/** 時間割の科目名から主科目を抽出（"算数A" → "算数"） */
function normalizeSubject(subject: string): string {
  return subject.replace(/[A-Z]$/, "");
}

/** 授業サイクル */
export type LessonCycle = {
  subject: string;
  textbookId: string;
  dNumber: string;
  lessonDate: string;
  deadlineDate: string;
  availableDays: DaySlot[];
};

/**
 * カレンダー + 時間割 → 授業サイクル一覧を構築
 *
 * 年間スケジュールの "塾あり" エントリから授業日を抽出し、
 * 時間割の曜日→科目マッピングで各授業日の科目を特定。
 * 同じ科目の連続する授業日の間がサイクルとなる。
 */
export function buildLessonCycles(
  calendar: CalendarDay[],
  timetable: SapixClassTimetable,
  allDays: DaySlot[],
  textbookParts: TextbookRow[],
): LessonCycle[] {
  // 曜日 → 科目リスト（正規化済み）
  const dayToSubjects = new Map<string, string[]>();
  for (const entry of timetable.schedule) {
    dayToSubjects.set(entry.dayOfWeek, entry.subjects.map(normalizeSubject));
  }

  // カレンダーから授業日を抽出（type="塾あり"、note=Dナンバー）
  type LessonEntry = { date: string; dayOfWeek: string; dNumber: string; subjects: string[] };
  const lessons: LessonEntry[] = [];
  for (const day of calendar) {
    if (day.dayType !== "塾あり" || !day.note) continue;
    const dow = day.dayOfWeek;
    const subjects = dayToSubjects.get(dow);
    if (!subjects || subjects.length === 0) continue;
    lessons.push({
      date: day.date,
      dayOfWeek: dow,
      dNumber: day.note,
      subjects: [...new Set(subjects)],
    });
  }
  lessons.sort((a, b) => a.date.localeCompare(b.date));

  // 科目ごとに授業日を整理
  const lessonsBySubject = new Map<string, LessonEntry[]>();
  for (const lesson of lessons) {
    for (const subject of lesson.subjects) {
      if (!lessonsBySubject.has(subject)) lessonsBySubject.set(subject, []);
      lessonsBySubject.get(subject)!.push(lesson);
    }
  }

  // テキストIDのDナンバーサフィックスでマッチ
  const daySlotMap = new Map<string, DaySlot>();
  for (const d of allDays) daySlotMap.set(d.date, d);

  const cycles: LessonCycle[] = [];

  for (const [subject, subjectLessons] of lessonsBySubject) {
    for (let i = 0; i < subjectLessons.length; i++) {
      const lesson = subjectLessons[i];
      const nextLesson = subjectLessons[i + 1];
      const dNumberSuffix = lesson.dNumber.replace(/^D0?/, "").padStart(2, "0");

      // このDナンバーに対応するテキストを探す
      const matchedTextbooks = textbookParts.filter((p) => {
        const prefix = p.textbookId.substring(0, 3);
        const expectedSubject = TEXTBOOK_SUBJECT_PREFIX[prefix];
        if (expectedSubject !== subject) return false;
        const suffix = extractDNumberSuffix(p.textbookId);
        return suffix === dNumberSuffix;
      });

      if (matchedTextbooks.length === 0) continue;

      const textbookId = matchedTextbooks[0].textbookId;
      const deadlineDate = nextLesson?.date ?? "";

      // サイクル内の利用可能日（授業翌日〜次の授業前日）
      const cycleDays: DaySlot[] = [];
      if (deadlineDate) {
        for (const d of allDays) {
          if (d.date > lesson.date && d.date < deadlineDate && d.remainingMinutes > 0) {
            cycleDays.push(d);
          }
        }
      }

      cycles.push({
        subject,
        textbookId,
        dNumber: lesson.dNumber,
        lessonDate: lesson.date,
        deadlineDate,
        availableDays: cycleDays,
      });
    }
  }

  return cycles;
}

/** 基礎力トレーニングのキーワード（サイクル外で毎日配分） */
const KISO_TRAINING_KEYWORD = "基礎力トレーニング";

/**
 * サイクル対応でパートを配分する
 *
 * 1. 基礎力トレーニングは全activeDayに均等配分（サイクル外）
 * 2. 残りのパートはサイクル内で配分:
 *    - デイリー系（デイリーステップ、漢字の学習等）→ サイクル内均等
 *    - デイリーチェック → サイクル末尾（deadline 1-2日前）
 *    - must → サイクル前半
 *    - normal/bonus → サイクル後半
 */
export function assignPartsToCycles(
  parts: TextbookRow[],
  cycles: LessonCycle[],
  allDays: DaySlot[],
  essential: EssentialDaily[] = DEFAULT_ESSENTIAL_DAILY,
  weekdayOrder: WeekdaySubjectOrder = new Map(),
  lessonDates: Set<string> = new Set(),
): ScheduleResult {
  const assignments: Assignment[] = [];
  const unassigned: ScheduleResult["unassigned"] = [];
  const days = allDays.map((d) => ({ ...d }));
  const activeDays = days.filter((d) => d.remainingMinutes > 0);

  // Step 1: 基礎力トレーニング → 全activeDayに均等配分
  const kisoParts = parts.filter((p) => p.partName.includes(KISO_TRAINING_KEYWORD));
  const cycleParts = parts.filter((p) => !p.partName.includes(KISO_TRAINING_KEYWORD));

  for (const part of kisoParts) {
    if (activeDays.length === 0) {
      unassigned.push({
        partName: part.partName,
        subject: part.subject,
        reason: "利用可能な日がない",
      });
      continue;
    }
    const minutesPerDay = Math.ceil(part.estimatedMinutes / activeDays.length);
    for (const day of activeDays) {
      const allocated = Math.min(minutesPerDay, day.remainingMinutes);
      if (allocated > 0) {
        day.remainingMinutes -= allocated;
        assignments.push({
          date: day.date,
          subject: part.subject,
          textbookId: part.textbookId,
          partName: part.partName,
          estimatedMinutes: allocated,
          priority: part.priority,
        });
      }
    }
  }

  const assignedPartKeys = new Set<string>();
  const dailyCycleKeywords = TEXTBOOK_BOUND_DAILY_KEYWORDS;

  const cycleDayRefsOf = (cycle: LessonCycle): DaySlot[] =>
    cycle.availableDays
      .map((cd) => days.find((d) => d.date === cd.date))
      .filter((d): d is DaySlot => d != null && d.remainingMinutes > 0);

  // Step 2a: 必須日課を全サイクル横断で先に確保（科目をまたいで最優先）。
  // ここで配分したパートは assignedPartKeys に入り、Step 2b の通常配分から除外される。
  for (const cycle of cycles) {
    if (cycle.availableDays.length === 0) continue;
    const cycleDayRefs = cycleDayRefsOf(cycle);
    if (cycleDayRefs.length === 0) continue;

    const essentialDaily = cycleParts.filter(
      (p) =>
        p.textbookId === cycle.textbookId &&
        !assignedPartKeys.has(`${p.textbookId}::${p.partName}`) &&
        dailyCycleKeywords.some((kw) => p.partName.includes(kw)) &&
        isEssentialDaily(p.subject, p.partName, essential),
    );
    for (const part of essentialDaily) {
      spreadDailyAcross(part, cycleDayRefs, assignments);
      assignedPartKeys.add(`${part.textbookId}::${part.partName}`);
    }
  }

  // Step 2b: サイクル内配分（残りの日課・デイリーチェック）＋通常タスクの収集
  // 通常タスクはここでは配分せず、Step 2c で曜日巡回ラウンドロビンにまとめて回す。
  const regularItems: RegularItem[] = [];
  for (const cycle of cycles) {
    if (cycle.availableDays.length === 0) continue;

    // このサイクルに属するパーツ（必須日課は Step 2a で配分済みのため除外される）
    const partsInCycle = cycleParts.filter(
      (p) =>
        p.textbookId === cycle.textbookId &&
        !assignedPartKeys.has(`${p.textbookId}::${p.partName}`),
    );

    // サイクル内のday参照（days配列のポインタを使って残時間を共有）
    const cycleDayRefs = cycleDayRefsOf(cycle);

    if (cycleDayRefs.length === 0) {
      for (const p of partsInCycle) {
        unassigned.push({
          partName: p.partName,
          subject: p.subject,
          reason: "サイクル内に利用可能な日がない",
        });
        assignedPartKeys.add(`${p.textbookId}::${p.partName}`);
      }
      continue;
    }

    // カテゴリ分け（必須日課は Step 2a で配分済みのためここには含まれない）
    const dailyInCycle = partsInCycle.filter((p) =>
      dailyCycleKeywords.some((kw) => p.partName.includes(kw)),
    );
    const dailyCheck = partsInCycle.filter((p) => p.partName.includes("デイリーチェック"));
    const regular = partsInCycle.filter(
      (p) =>
        !dailyCycleKeywords.some((kw) => p.partName.includes(kw)) &&
        !p.partName.includes("デイリーチェック"),
    );

    // デイリー系 → サイクル内均等配分
    for (const part of dailyInCycle) {
      spreadDailyAcross(part, cycleDayRefs, assignments);
      assignedPartKeys.add(`${part.textbookId}::${part.partName}`);
    }

    // デイリーチェック → サイクル末尾（最後から1-2番目の日）
    for (const part of dailyCheck) {
      const targetDay =
        cycleDayRefs.length >= 2
          ? cycleDayRefs[cycleDayRefs.length - 2]
          : cycleDayRefs[cycleDayRefs.length - 1];
      if (targetDay && targetDay.remainingMinutes >= part.estimatedMinutes) {
        targetDay.remainingMinutes -= part.estimatedMinutes;
        assignments.push({
          date: targetDay.date,
          subject: part.subject,
          textbookId: part.textbookId,
          partName: part.partName,
          estimatedMinutes: part.estimatedMinutes,
          priority: part.priority,
        });
      } else {
        // フォールバック: 空きがある日を探す
        const fallback = cycleDayRefs.find((d) => d.remainingMinutes >= part.estimatedMinutes);
        if (fallback) {
          fallback.remainingMinutes -= part.estimatedMinutes;
          assignments.push({
            date: fallback.date,
            subject: part.subject,
            textbookId: part.textbookId,
            partName: part.partName,
            estimatedMinutes: part.estimatedMinutes,
            priority: part.priority,
          });
        } else {
          unassigned.push({
            partName: part.partName,
            subject: part.subject,
            reason: "時間枠に収まらなかった",
          });
        }
      }
      assignedPartKeys.add(`${part.textbookId}::${part.partName}`);
    }

    // 通常タスク → Step 2c のラウンドロビン用に収集（サイクル期間を有効期間として保持）
    for (const part of regular) {
      regularItems.push({
        task: part,
        windowStart: cycle.lessonDate,
        windowEnd: cycle.deadlineDate,
      });
      assignedPartKeys.add(`${part.textbookId}::${part.partName}`);
    }
  }

  // Step 2c: 通常タスクを日付順・曜日ごとの科目巡回でラウンドロビン配分
  assignRegularRoundRobin(regularItems, days, weekdayOrder, lessonDates, assignments, unassigned);

  // サイクルに割り当てられなかった孤児パーツ → フラット配分にフォールバック
  const orphans = cycleParts.filter((p) => !assignedPartKeys.has(`${p.textbookId}::${p.partName}`));
  if (orphans.length > 0) {
    const fallback = assignPartsToDays(orphans, days, essential);
    assignments.push(...fallback.assignments);
    unassigned.push(...fallback.unassigned);
  }

  return { assignments, unassigned };
}

/**
 * カレンダーの日程タイプから利用可能時間を算出
 * 設定に定義されたタイプのみ学習可能。それ以外（テスト名等）は0分。
 */
export function buildAvailableDays(
  dateRange: string[],
  calendarMap: Map<string, string>,
  dayTypeLimits: Map<string, number>,
): DaySlot[] {
  // 正規化済みでも設定表に未登録のタイプ（例: 「講習」行が未追加）が残りうるため、
  // その場合は 0 分にせず平日上限へフォールバックして、意図せぬ REST DAY 化を防ぐ。
  const fallback = dayTypeLimits.get("平日") ?? 120;
  return dateRange.map((date) => {
    const dayType = calendarMap.get(date);
    const remainingMinutes = dayType ? (dayTypeLimits.get(dayType) ?? fallback) : fallback;
    return { date, remainingMinutes };
  });
}

/**
 * スケジュールを生成して「子供の宿題」シートに書き込む
 * @param dryRun trueの場合シートへの書き込みをスキップ
 */
export async function generateSchedule(
  spreadsheetId: string,
  startDate: string,
  endDate: string,
  dryRun?: boolean,
): Promise<ScheduleResult> {
  const [dayTypeLimits, calendar, allParts] = await Promise.all([
    readDayTypeLimits(spreadsheetId),
    readCalendar(spreadsheetId),
    readTextbookParts(spreadsheetId),
  ]);

  // 対象期間に関連するパーツのみ: 解禁日が startDate の7日前〜endDate の範囲
  const releaseWindowStart = new Date(`${startDate}T00:00:00`);
  releaseWindowStart.setDate(releaseWindowStart.getDate() - 7);
  const releaseWindowStartStr = formatLocalDate(releaseWindowStart);
  const parts = allParts.filter(
    (p) => !p.releaseDate || (p.releaseDate >= releaseWindowStartStr && p.releaseDate < endDate),
  );

  // 時間割を先に読む（カレンダー補正・巡回順の自動導出に使う）
  const timetable = parseTimetableSetting(await readSetting("SAPIX_TIMETABLE_JSON", spreadsheetId));
  // 時間割基準でカレンダーを補正（授業曜日でない「塾あり」は平日扱い）し、授業日集合を得る
  const { calendarMap, lessonDates } = buildCalendarView(
    calendar,
    timetable,
    new Set(dayTypeLimits.keys()),
  );

  const dateRange = generateDateRange(startDate, endDate);
  const availableDays = buildAvailableDays(dateRange, calendarMap, dayTypeLimits);

  // 必須日課（マスト内で先に時間枠を確保するタスク）を設定シートから読む
  const essential = parseEssentialDaily(await readSetting("ESSENTIAL_DAILY", spreadsheetId));

  // 曜日ごとの科目巡回順（設定優先、未設定なら時間割から自動導出）
  let weekdayOrder = parseWeekdaySubjectOrder(
    await readSetting("WEEKDAY_SUBJECT_ORDER", spreadsheetId),
  );

  // サイクル対応: 時間割がある場合はサイクル配分を使用
  let result: ScheduleResult;
  if (timetable) {
    if (weekdayOrder.size === 0) weekdayOrder = deriveWeekdaySubjectOrder(timetable);
    const cycles = buildLessonCycles(calendar, timetable, availableDays, parts);
    result = assignPartsToCycles(
      parts,
      cycles,
      availableDays,
      essential,
      weekdayOrder,
      lessonDates,
    );
  } else {
    result = assignPartsToDays(parts, availableDays, essential);
  }

  // 毎日タスク（テキスト無関係）を各日に追加
  const activeDaysForDaily = availableDays.filter((d) => d.remainingMinutes > 0);
  for (const day of activeDaysForDaily) {
    for (const task of DAILY_TASKS) {
      result.assignments.push({
        date: day.date,
        subject: task.subject,
        textbookId: "",
        partName: task.partName,
        estimatedMinutes: task.estimatedMinutes,
        priority: task.priority,
      });
    }
  }

  // 差分更新: 既存の完了済みタスクを保護し、未着手タスクのみ差し替え
  const existingHomework = await readSheet(spreadsheetId, `${HOMEWORK_SHEET}!A:I`);
  const completedKeys = new Set<string>();
  const rowsToClear: number[] = [];

  // 「日割り配分系（textbookId空の毎日タスク・テキスト紐づきのデイリーステップ/漢字の学習）」は
  // 1日分の完了が翌日以降のタスクに影響しないよう、日付込みキーで判定する。
  const completedKeyFor = (textbookId: string, date: string, partName: string): string => {
    const isDailyBound =
      !textbookId || TEXTBOOK_BOUND_DAILY_KEYWORDS.some((kw) => partName.includes(kw));
    return isDailyBound ? `${date}::${textbookId}::${partName}` : `${textbookId}::${partName}`;
  };

  for (let i = 1; i < existingHomework.length; i++) {
    const r = existingHomework[i];
    if (!r[0]) continue;
    const date = r[0];
    if (date < startDate || date >= endDate) continue;

    const textbookId = r[2] ?? "";
    const partName = r[3] ?? "";
    const key = completedKeyFor(textbookId, date, partName);
    const status = r[6] ?? "";

    if (status === "完了") {
      completedKeys.add(key);
    } else if (status === "未着手") {
      rowsToClear.push(i + 1);
    }
  }

  const sorted = [...result.assignments]
    .filter((a) => !completedKeys.has(completedKeyFor(a.textbookId, a.date, a.partName)))
    .sort((a, b) => a.date.localeCompare(b.date));

  if (!dryRun) {
    // 「追記 → クリア」の順で書き込む。
    // - appendSheet はクリアで生じた空行にオフセット追記する場合があるため、既存データ末尾の
    //   次の行に writeSheet で明示的に書き込む（位置を自前で制御する）。
    // - writeSheet（values.update）はグリッドを自動拡張しないため、書き込み前に
    //   ensureRowCount で行数を確保する（行数上限超過による失敗を防ぐ）。
    // - クリアより先に追記することで、万一どこかで失敗してもクリア済みデータが消えたまま
    //   になる事故を防ぐ（最悪でも重複行が残るだけで、再実行で解消できる）。
    //   追記は既存データより後の行に置くため、後続のクリア対象行インデックスは変わらない。
    const rows = sorted.map((a) => [
      `'${a.date}`,
      a.subject,
      a.textbookId,
      a.partName,
      String(a.estimatedMinutes),
      a.priority,
      "未着手",
      "",
      "",
    ]);

    if (rows.length > 0) {
      const startRow = existingHomework.length + 1;
      const endRow = startRow + rows.length - 1;
      // 余裕を持って拡張し、毎回の拡張呼び出しを減らす
      await ensureRowCount(spreadsheetId, HOMEWORK_SHEET, endRow + 100);
      await writeSheet(spreadsheetId, `${HOMEWORK_SHEET}!A${startRow}:I${endRow}`, rows);
    }

    // 置き換え対象の旧・未着手行を一括クリア（連続行をまとめてバッチ化）
    if (rowsToClear.length > 0) {
      // 連続する行をグループ化して一括writeSheet
      rowsToClear.sort((a, b) => a - b);
      let batchStart = rowsToClear[0];
      let batchEnd = rowsToClear[0];
      const batches: [number, number][] = [];
      for (let i = 1; i < rowsToClear.length; i++) {
        if (rowsToClear[i] === batchEnd + 1) {
          batchEnd = rowsToClear[i];
        } else {
          batches.push([batchStart, batchEnd]);
          batchStart = rowsToClear[i];
          batchEnd = rowsToClear[i];
        }
      }
      batches.push([batchStart, batchEnd]);

      for (const [start, end] of batches) {
        const emptyRows = Array.from({ length: end - start + 1 }, () => [
          "",
          "",
          "",
          "",
          "",
          "",
          "",
          "",
          "",
        ]);
        await writeSheet(spreadsheetId, `${HOMEWORK_SHEET}!A${start}:I${end}`, emptyRows);
      }
    }
  }

  return result;
}

/**
 * 昨日解禁されたテキストのタスクを「子供の宿題」に投入する（日次処理用）
 *
 * 昨日の夜に授業 → 今朝の日次リセットでそのテキストのタスクをスケジュール配分。
 * 既にスケジュール済みのパーツはスキップ。
 */
export async function scheduleNewlyReleasedTextbooks(spreadsheetId: string): Promise<Assignment[]> {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = formatLocalDate(yesterday);

  // 解禁日が昨日のパーツを取得
  const allParts = await readTextbookParts(spreadsheetId);
  const newParts = allParts.filter((p) => p.releaseDate === yesterdayStr);
  if (newParts.length === 0) return [];

  // 既にスケジュール済みのパーツをチェック
  const existingHomework = await readSheet(spreadsheetId, `${HOMEWORK_SHEET}!A:I`);
  const scheduledKeys = new Set<string>();
  for (let i = 1; i < existingHomework.length; i++) {
    const r = existingHomework[i];
    if (r[2] && r[3]) scheduledKeys.add(`${r[2]}::${r[3]}`);
  }

  const unscheduled = newParts.filter((p) => !scheduledKeys.has(`${p.textbookId}::${p.partName}`));
  if (unscheduled.length === 0) return [];

  // サイクル内に配分
  const [dayTypeLimits, calendar] = await Promise.all([
    readDayTypeLimits(spreadsheetId),
    readCalendar(spreadsheetId),
  ]);

  const timetable = parseTimetableSetting(await readSetting("SAPIX_TIMETABLE_JSON", spreadsheetId));
  const { calendarMap, lessonDates } = buildCalendarView(
    calendar,
    timetable,
    new Set(dayTypeLimits.keys()),
  );

  // 今日から30日後まで（十分なウィンドウ）
  const today = new Date();
  const endDate = new Date(today);
  endDate.setDate(endDate.getDate() + 30);
  const dateRange = generateDateRange(formatLocalDate(today), formatLocalDate(endDate));
  const availableDays = buildAvailableDays(dateRange, calendarMap, dayTypeLimits);

  const essential = parseEssentialDaily(await readSetting("ESSENTIAL_DAILY", spreadsheetId));
  let weekdayOrder = parseWeekdaySubjectOrder(
    await readSetting("WEEKDAY_SUBJECT_ORDER", spreadsheetId),
  );

  let result: ScheduleResult;
  if (timetable) {
    if (weekdayOrder.size === 0) weekdayOrder = deriveWeekdaySubjectOrder(timetable);
    const cycles = buildLessonCycles(calendar, timetable, availableDays, unscheduled);
    result = assignPartsToCycles(
      unscheduled,
      cycles,
      availableDays,
      essential,
      weekdayOrder,
      lessonDates,
    );
  } else {
    result = assignPartsToDays(unscheduled, availableDays, essential);
  }

  // 書き込み
  const sorted = [...result.assignments].sort((a, b) => a.date.localeCompare(b.date));
  const rows = sorted.map((a) => [
    `'${a.date}`,
    a.subject,
    a.textbookId,
    a.partName,
    String(a.estimatedMinutes),
    a.priority,
    "未着手",
    "",
    "",
  ]);

  if (rows.length > 0) {
    await appendSheet(spreadsheetId, `${HOMEWORK_SHEET}!A:I`, rows);
  }

  if (result.unassigned.length > 0) {
    console.warn(
      `⚠️ ${result.unassigned.length}件のパーツを配分できませんでした:`,
      result.unassigned.map((u) => `${u.subject} ${u.partName}: ${u.reason}`).join(", "),
    );
  }

  return result.assignments;
}
