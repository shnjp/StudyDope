import { describe, expect, it, vi } from "vite-plus/test";
import {
  DEFAULT_ESSENTIAL_DAILY,
  type EssentialDaily,
  type LessonCycle,
  type TextbookRow,
  assignPartsToCycles,
  assignPartsToDays,
  buildAvailableDays,
  buildCalendarView,
  deriveWeekdaySubjectOrder,
  formatLocalDate,
  generateDateRange,
  generateSchedule,
  isEssentialDaily,
  normalizeDayType,
  parseEssentialDaily,
  parseWeekdaySubjectOrder,
  readDayTypeLimits,
} from "./scheduler.js";
import type { SapixClassTimetable } from "../ai/interface.js";
import { ensureRowCount, readSheet, writeSheet } from "./spreadsheet.js";

vi.mock("./spreadsheet.js", () => ({
  readSheet: vi.fn(),
  writeSheet: vi.fn(),
  appendSheet: vi.fn(),
  ensureRowCount: vi.fn(),
}));

vi.mock("./settings.js", () => ({
  readSetting: vi.fn(async () => undefined),
}));

// ---- ヘルパー ----

function makeTask(
  overrides: Partial<TextbookRow> & { partName: string; subject: string },
): TextbookRow {
  return {
    textbookId: "510-05",
    estimatedMinutes: 15,
    priority: "must",
    ...overrides,
  };
}

// ---- formatLocalDate ----

describe("formatLocalDate", () => {
  it("日付をYYYY-MM-DD形式にフォーマットする", () => {
    const d = new Date(2026, 2, 23); // 2026-03-23 (month is 0-indexed)
    expect(formatLocalDate(d)).toBe("2026-03-23");
  });

  it("1桁の月・日をゼロ埋めする", () => {
    const d = new Date(2026, 0, 5); // 2026-01-05
    expect(formatLocalDate(d)).toBe("2026-01-05");
  });
});

// ---- generateDateRange ----

describe("generateDateRange", () => {
  it("開始日を含み終了日を含まない", () => {
    const dates = generateDateRange("2026-03-22", "2026-03-25");
    expect(dates).toEqual(["2026-03-22", "2026-03-23", "2026-03-24"]);
  });

  it("同じ日を指定すると空配列", () => {
    expect(generateDateRange("2026-03-22", "2026-03-22")).toEqual([]);
  });

  it("1日だけの範囲", () => {
    expect(generateDateRange("2026-03-22", "2026-03-23")).toEqual(["2026-03-22"]);
  });

  it("月またぎ", () => {
    const dates = generateDateRange("2026-03-30", "2026-04-02");
    expect(dates).toEqual(["2026-03-30", "2026-03-31", "2026-04-01"]);
  });
});

// ---- buildAvailableDays ----

describe("buildAvailableDays", () => {
  const dayTypeLimits = new Map([
    ["平日", 120],
    ["塾あり", 60],
    ["休日", 90],
  ]);

  it("カレンダーに登録がない日は平日扱い", () => {
    const calendarMap = new Map<string, string>();
    const result = buildAvailableDays(["2026-03-22"], calendarMap, dayTypeLimits);
    expect(result).toEqual([{ date: "2026-03-22", remainingMinutes: 120 }]);
  });

  it("塾あり日は60分", () => {
    const calendarMap = new Map([["2026-03-22", "塾あり"]]);
    const result = buildAvailableDays(["2026-03-22"], calendarMap, dayTypeLimits);
    expect(result).toEqual([{ date: "2026-03-22", remainingMinutes: 60 }]);
  });

  it("設定にない日程タイプは0分にせず平日上限へフォールバックする", () => {
    // 正規化は buildCalendarView 側で行うため、ここに未登録タイプが残った場合の保険挙動。
    const calendarMap = new Map([["2026-03-25", "講習"]]);
    const result = buildAvailableDays(["2026-03-25"], calendarMap, dayTypeLimits);
    expect(result).toEqual([{ date: "2026-03-25", remainingMinutes: 120 }]);
  });
});

// ---- normalizeDayType ----

describe("normalizeDayType", () => {
  const known = new Set(["平日", "塾あり", "休日", "試験前", "試験日", "講習"]);

  it("登録済みの正規名はそのまま返す", () => {
    expect(normalizeDayType("塾あり", known)).toBe("塾あり");
    expect(normalizeDayType("試験日", known)).toBe("試験日");
  });

  it("テスト名は試験日に寄せる", () => {
    expect(normalizeDayType("7月度組分けテスト", known)).toBe("試験日");
    expect(normalizeDayType("6月度マンスリー確認テスト", known)).toBe("試験日");
    expect(normalizeDayType("3月度復習テスト", known)).toBe("試験日");
    expect(normalizeDayType("新学年組分けテスト", known)).toBe("試験日");
  });

  it("サピックスオープンは試験日に寄せる", () => {
    expect(normalizeDayType("第1回志望校診断サピックスオープン", known)).toBe("試験日");
  });

  it("「夏期講習マンスリー確認テスト」はテスト優先で試験日", () => {
    expect(normalizeDayType("夏期講習マンスリー確認テスト", known)).toBe("試験日");
  });

  it("各種講習は講習にまとめる", () => {
    expect(normalizeDayType("春期講習", known)).toBe("講習");
    expect(normalizeDayType("夏期講習", known)).toBe("講習");
    expect(normalizeDayType("冬期講習", known)).toBe("講習");
  });

  it("未知の名前・空欄は平日にフォールバック", () => {
    expect(normalizeDayType("謎の予定", known)).toBe("平日");
    expect(normalizeDayType("", known)).toBe("平日");
  });
});

// ---- buildCalendarView ----

describe("buildCalendarView", () => {
  const known = new Set(["平日", "塾あり", "休日", "試験前", "試験日", "講習"]);

  it("テスト日を試験日に正規化し、前日を試験前に昇格する", () => {
    // 2026-06-28(日)が組分けテスト。前日 06-27(土)はカレンダー未登録。
    const calendar = [
      { date: "2026-06-28", dayOfWeek: "日", dayType: "7月度組分けテスト", note: "" },
    ];
    const { calendarMap } = buildCalendarView(calendar, null, known);
    expect(calendarMap.get("2026-06-28")).toBe("試験日");
    expect(calendarMap.get("2026-06-27")).toBe("試験前");
  });

  it("試験前の前日が塾あり（実授業日）なら上書きしない", () => {
    const calendar = [
      { date: "2026-06-26", dayOfWeek: "金", dayType: "塾あり", note: "" },
      { date: "2026-06-27", dayOfWeek: "土", dayType: "塾あり", note: "" },
      { date: "2026-06-28", dayOfWeek: "日", dayType: "7月度組分けテスト", note: "" },
    ];
    // 時間割: 金・土が授業曜日 → 塾ありが実授業日として残る
    const timetable: SapixClassTimetable = {
      className: "5B",
      schedule: [
        { dayOfWeek: "金", subjects: ["算数"] },
        { dayOfWeek: "土", subjects: ["国語"] },
      ],
    };
    const { calendarMap, lessonDates } = buildCalendarView(calendar, timetable, known);
    expect(calendarMap.get("2026-06-28")).toBe("試験日");
    // 前日 06-27 は塾あり → 試験前で上書きしない
    expect(calendarMap.get("2026-06-27")).toBe("塾あり");
    expect(lessonDates.has("2026-06-27")).toBe(true);
  });

  it("講習名を講習に正規化する", () => {
    const calendar = [{ date: "2026-12-26", dayOfWeek: "土", dayType: "冬期講習", note: "" }];
    const { calendarMap } = buildCalendarView(calendar, null, known);
    expect(calendarMap.get("2026-12-26")).toBe("講習");
  });
});

// ---- readDayTypeLimits ----

describe("readDayTypeLimits", () => {
  // 実シート構成: A列=タイプ名, B列=説明, C列=学習時間上限（分）
  it("設定シートのC列から日程タイプ上限を読む（ヘッダー行は除外）", async () => {
    vi.mocked(readSheet).mockResolvedValue([
      ["タイプ名", "説明", "学習時間上限（分）"], // ヘッダー行（C列が数値でない）
      ["平日", "通常の平日（デフォルト）", "90"],
      ["塾あり", "塾の授業がある日", "60"],
      ["休日", "土日・祝日", "120"],
    ]);
    const limits = await readDayTypeLimits("dummy-id");
    expect(limits.size).toBe(3);
    expect(limits.get("平日")).toBe(90);
    expect(limits.get("塾あり")).toBe(60);
    expect(limits.get("休日")).toBe(120);
    // C列が数値でないヘッダー行は除外される
    expect(limits.has("タイプ名")).toBe(false);
  });

  it("設定シートの A14:C25 を読む（分数はC列）", async () => {
    vi.mocked(readSheet).mockResolvedValue([["平日", "通常の平日", "90"]]);
    await readDayTypeLimits("sheet-1");
    expect(vi.mocked(readSheet)).toHaveBeenCalledWith("sheet-1", "設定!A14:C25");
  });

  it("名前が空、またはC列が数値でない行は無視する", async () => {
    vi.mocked(readSheet).mockResolvedValue([
      ["平日", "通常の平日", "90"],
      ["メモ", "雑記", "あとで決める"],
      ["", "", ""],
      ["", "名前なし", "120"],
    ]);
    const limits = await readDayTypeLimits("x");
    expect(limits.size).toBe(1);
    expect(limits.get("平日")).toBe(90);
  });
});

// ---- assignPartsToDays ----

describe("assignPartsToDays", () => {
  it("mustタスクが優先的に配分される", () => {
    const parts: TextbookRow[] = [
      makeTask({ partName: "確認問題", subject: "理科", priority: "must", estimatedMinutes: 30 }),
      makeTask({ partName: "発展問題", subject: "理科", priority: "normal", estimatedMinutes: 30 }),
    ];
    const days = [{ date: "2026-03-22", remainingMinutes: 40 }];
    const result = assignPartsToDays(parts, days);

    // 40分しかないのでmustの確認問題だけ入る
    expect(result.assignments.map((a) => a.partName)).toContain("確認問題");
    expect(result.unassigned.map((u) => u.partName)).toContain("発展問題");
  });

  it("毎日系タスクが全日に均等配分される", () => {
    const parts: TextbookRow[] = [
      makeTask({
        partName: "デイリーステップ",
        subject: "理科",
        estimatedMinutes: 10,
      }),
    ];
    const days = [
      { date: "2026-03-22", remainingMinutes: 60 },
      { date: "2026-03-23", remainingMinutes: 60 },
    ];
    const result = assignPartsToDays(parts, days);

    const dates = result.assignments.map((a) => a.date);
    expect(dates).toContain("2026-03-22");
    expect(dates).toContain("2026-03-23");
  });

  it("0分の日（テスト日）にはアサインされない", () => {
    const parts: TextbookRow[] = [
      makeTask({ partName: "確認問題", subject: "理科", estimatedMinutes: 15 }),
    ];
    const days = [
      { date: "2026-03-25", remainingMinutes: 0 },
      { date: "2026-03-26", remainingMinutes: 120 },
    ];
    const result = assignPartsToDays(parts, days);

    expect(result.assignments.every((a) => a.date !== "2026-03-25")).toBe(true);
    expect(result.assignments[0].date).toBe("2026-03-26");
  });

  it("全タスクが時間枠に収まらない場合unassignedに入る", () => {
    const parts: TextbookRow[] = [
      makeTask({ partName: "確認問題", subject: "理科", estimatedMinutes: 100 }),
    ];
    const days = [{ date: "2026-03-22", remainingMinutes: 30 }];
    const result = assignPartsToDays(parts, days);

    expect(result.assignments).toHaveLength(0);
    expect(result.unassigned).toHaveLength(1);
    expect(result.unassigned[0].partName).toBe("確認問題");
  });

  it("タスクもスロットも空なら空結果", () => {
    const result = assignPartsToDays([], []);
    expect(result.assignments).toHaveLength(0);
    expect(result.unassigned).toHaveLength(0);
  });

  it("科目ブロック単位でまとまる", () => {
    const parts: TextbookRow[] = [
      makeTask({ partName: "確認問題", subject: "理科", estimatedMinutes: 15 }),
      makeTask({ partName: "ポイントチェック", subject: "理科", estimatedMinutes: 15 }),
      makeTask({ partName: "総合問題①", subject: "算数", estimatedMinutes: 15 }),
    ];
    const days = [{ date: "2026-03-22", remainingMinutes: 120 }];
    const result = assignPartsToDays(parts, days);

    // 同じ科目のタスクが連続して配分されている
    const subjects = result.assignments.map((a) => a.subject);
    const firstSankasu = subjects.indexOf("算数");
    const lastRika = subjects.lastIndexOf("理科");
    // 理科が全部先に来て、算数がその後
    expect(lastRika).toBeLessThan(firstSankasu);
  });

  it("必須日課が同種の非必須日課より先に時間枠を確保する", () => {
    // 社会デイリーステップ（非必須）と理科デイリーステップ（必須）が10分の枠を奪い合う。
    // 入力順は社会が先だが、必須の理科が先に確保されるべき。
    const parts: TextbookRow[] = [
      makeTask({
        partName: "デイリーステップ",
        subject: "社会",
        textbookId: "540-05",
        estimatedMinutes: 20,
      }),
      makeTask({
        partName: "デイリーステップ",
        subject: "理科",
        textbookId: "530-05",
        estimatedMinutes: 20,
      }),
    ];
    const days = [{ date: "2026-03-22", remainingMinutes: 10 }];
    const result = assignPartsToDays(parts, days); // デフォルト必須リスト（理科/デイリーステップ含む）

    const rikaAllocated = result.assignments.some((a) => a.subject === "理科");
    const shakaiAllocated = result.assignments.some((a) => a.subject === "社会");
    expect(rikaAllocated).toBe(true);
    expect(shakaiAllocated).toBe(false);
  });
});

// ---- assignPartsToCycles（必須日課の全サイクル横断優先） ----

describe("assignPartsToCycles", () => {
  function makeCycle(overrides: Partial<LessonCycle> & { textbookId: string }): LessonCycle {
    return {
      subject: "理科",
      dNumber: "05",
      lessonDate: "2026-03-21",
      deadlineDate: "2026-03-28",
      availableDays: [{ date: "2026-03-22", remainingMinutes: 20 }],
      ...overrides,
    };
  }

  it("必須日課が、別科目サイクルの通常マストより先に同じ日の枠を確保する", () => {
    // 社会サイクルが先に処理される並びでも、理科の必須デイリーステップが
    // 20分しかない3/22の枠を先取りし、社会の確認問題(must)が押し出される。
    const parts: TextbookRow[] = [
      makeTask({
        partName: "確認問題",
        subject: "社会",
        textbookId: "540-05",
        priority: "must",
        estimatedMinutes: 20,
      }),
      makeTask({
        partName: "デイリーステップ",
        subject: "理科",
        textbookId: "530-05",
        priority: "must",
        estimatedMinutes: 20,
      }),
    ];
    const cycles: LessonCycle[] = [
      makeCycle({ subject: "社会", textbookId: "540-05" }),
      makeCycle({ subject: "理科", textbookId: "530-05" }),
    ];
    const allDays = [{ date: "2026-03-22", remainingMinutes: 20 }];

    const result = assignPartsToCycles(parts, cycles, allDays);

    const assigned = result.assignments.map((a) => `${a.subject}:${a.partName}`);
    expect(assigned).toContain("理科:デイリーステップ");
    expect(result.unassigned.map((u) => u.partName)).toContain("確認問題");
  });
});

// ---- parseWeekdaySubjectOrder ----

describe("parseWeekdaySubjectOrder", () => {
  it("曜日→科目巡回順をパースする", () => {
    const result = parseWeekdaySubjectOrder("火:算数,国語,理科,社会; 木:国語,理科,社会,算数");
    expect(result.get("火")).toEqual(["算数", "国語", "理科", "社会"]);
    expect(result.get("木")).toEqual(["国語", "理科", "社会", "算数"]);
  });

  it("読点・全角コロンも受け付ける", () => {
    const result = parseWeekdaySubjectOrder("土：理科、社会、算数");
    expect(result.get("土")).toEqual(["理科", "社会", "算数"]);
  });

  it("未設定・空なら空Mapを返す", () => {
    expect(parseWeekdaySubjectOrder(undefined).size).toBe(0);
    expect(parseWeekdaySubjectOrder("   ").size).toBe(0);
  });
});

// ---- deriveWeekdaySubjectOrder ----

describe("deriveWeekdaySubjectOrder", () => {
  // 月=算数 / 水=国語 / 金=理科社会 の時間割
  const timetable: SapixClassTimetable = {
    className: "5A",
    schedule: [
      { dayOfWeek: "月", subjects: ["算数B", "算数A"] },
      { dayOfWeek: "水", subjects: ["国語B", "国語A"] },
      { dayOfWeek: "金", subjects: ["社会", "理科"] },
    ],
  };

  it("各曜日のメイン科目を直近の授業科目にする", () => {
    const order = deriveWeekdaySubjectOrder(timetable);
    // 火は直前の月(算数)がメイン
    expect(order.get("火")?.[0]).toBe("算数");
    // 木は直前の水(国語)がメイン
    expect(order.get("木")?.[0]).toBe("国語");
    // 土は直前の金(理科社会)がメイン
    expect(order.get("土")?.slice(0, 2)).toEqual(["社会", "理科"]);
  });

  it("全曜日に全科目が含まれる（取りこぼしなし）", () => {
    const order = deriveWeekdaySubjectOrder(timetable);
    for (const dow of ["月", "火", "水", "木", "金", "土", "日"]) {
      expect(order.get(dow)?.length).toBe(4);
    }
  });
});

// ---- assignPartsToCycles（曜日巡回ラウンドロビン） ----

describe("assignPartsToCycles 曜日巡回ラウンドロビン", () => {
  it("曜日のメイン科目を先頭に巡回し、他科目も埋まる（算数独占を防ぐ）", () => {
    // 1サイクル・利用可能日は火(算数メイン)1日・90分。
    // 算数3件・理科1件・社会1件(各15分)を巡回配分すると、算数だけで埋めず理科社会も入る。
    const parts: TextbookRow[] = [
      makeTask({ partName: "算数1", subject: "算数", textbookId: "510-05", estimatedMinutes: 15 }),
      makeTask({ partName: "算数2", subject: "算数", textbookId: "510-05", estimatedMinutes: 15 }),
      makeTask({ partName: "算数3", subject: "算数", textbookId: "510-05", estimatedMinutes: 15 }),
      makeTask({ partName: "理科1", subject: "理科", textbookId: "530-05", estimatedMinutes: 15 }),
      makeTask({ partName: "社会1", subject: "社会", textbookId: "540-05", estimatedMinutes: 15 }),
    ];
    const cycles: LessonCycle[] = [
      {
        subject: "算数",
        dNumber: "05",
        lessonDate: "2026-06-29", // 月
        deadlineDate: "2026-07-06",
        textbookId: "510-05",
        availableDays: [{ date: "2026-06-30", remainingMinutes: 90 }], // 火
      },
      {
        subject: "理科",
        dNumber: "05",
        lessonDate: "2026-06-26", // 金
        deadlineDate: "2026-07-03",
        textbookId: "530-05",
        availableDays: [{ date: "2026-06-30", remainingMinutes: 90 }],
      },
      {
        subject: "社会",
        dNumber: "05",
        lessonDate: "2026-06-26",
        deadlineDate: "2026-07-03",
        textbookId: "540-05",
        availableDays: [{ date: "2026-06-30", remainingMinutes: 90 }],
      },
    ];
    const allDays = [{ date: "2026-06-30", remainingMinutes: 90 }]; // 火・90分
    const weekdayOrder = new Map([["火", ["算数", "国語", "理科", "社会"]]]);

    const result = assignPartsToCycles(
      parts,
      cycles,
      allDays,
      DEFAULT_ESSENTIAL_DAILY,
      weekdayOrder,
    );

    const subjects = result.assignments.map((a) => a.subject);
    // 90分=6枠だが、巡回で算数・理科・社会すべてが少なくとも1件入る
    expect(subjects).toContain("算数");
    expect(subjects).toContain("理科");
    expect(subjects).toContain("社会");
    // 先頭メインの算数が最も多い
    const count = (s: string) => subjects.filter((x) => x === s).length;
    expect(count("算数")).toBeGreaterThanOrEqual(count("理科"));
  });

  it("授業日（lessonDates）には通常タスクを置かない", () => {
    const parts: TextbookRow[] = [
      makeTask({ partName: "算数1", subject: "算数", textbookId: "510-05", estimatedMinutes: 15 }),
    ];
    const cycles: LessonCycle[] = [
      {
        subject: "算数",
        dNumber: "05",
        lessonDate: "2026-06-22",
        deadlineDate: "2026-07-06",
        textbookId: "510-05",
        availableDays: [{ date: "2026-06-29", remainingMinutes: 90 }],
      },
    ];
    const allDays = [{ date: "2026-06-29", remainingMinutes: 90 }];
    // 6/29 を授業日として除外 → 配置されず unassigned
    const result = assignPartsToCycles(
      parts,
      cycles,
      allDays,
      DEFAULT_ESSENTIAL_DAILY,
      new Map(),
      new Set(["2026-06-29"]),
    );
    expect(result.assignments).toHaveLength(0);
    expect(result.unassigned.map((u) => u.partName)).toContain("算数1");
  });
});

// ---- parseEssentialDaily ----

describe("parseEssentialDaily", () => {
  it("科目/パート名キーワードのリストをパースする", () => {
    const result = parseEssentialDaily(
      "算数/基礎力トレーニング, 国語/言葉ナビ, 理科/デイリーステップ",
    );
    expect(result).toEqual([
      { subject: "算数", partKeyword: "基礎力トレーニング" },
      { subject: "国語", partKeyword: "言葉ナビ" },
      { subject: "理科", partKeyword: "デイリーステップ" },
    ]);
  });

  it("読点区切りも受け付ける", () => {
    const result = parseEssentialDaily("算数/基礎力トレーニング、国語/言葉ナビ");
    expect(result).toEqual([
      { subject: "算数", partKeyword: "基礎力トレーニング" },
      { subject: "国語", partKeyword: "言葉ナビ" },
    ]);
  });

  it("未設定・空ならデフォルトを返す", () => {
    expect(parseEssentialDaily(undefined)).toEqual(DEFAULT_ESSENTIAL_DAILY);
    expect(parseEssentialDaily("")).toEqual(DEFAULT_ESSENTIAL_DAILY);
    expect(parseEssentialDaily("   ")).toEqual(DEFAULT_ESSENTIAL_DAILY);
  });

  it("全件不正ならデフォルトを返す", () => {
    expect(parseEssentialDaily("ゴミ, /, 国語")).toEqual(DEFAULT_ESSENTIAL_DAILY);
  });
});

// ---- isEssentialDaily ----

describe("isEssentialDaily", () => {
  const list: EssentialDaily[] = [{ subject: "理科", partKeyword: "デイリーステップ" }];

  it("科目一致かつパート名にキーワードを含めば該当", () => {
    expect(isEssentialDaily("理科", "デイリーステップ", list)).toBe(true);
  });

  it("科目が違えば非該当（社会のデイリーステップは別物）", () => {
    expect(isEssentialDaily("社会", "デイリーステップ", list)).toBe(false);
  });

  it("パート名にキーワードを含まなければ非該当", () => {
    expect(isEssentialDaily("理科", "確認問題", list)).toBe(false);
  });
});

// ---- generateSchedule 書き込みパス ----

describe("generateSchedule 書き込みパス", () => {
  const HOMEWORK = "子供の宿題";

  // generateSchedule が読む各レンジを range 文字列で振り分けるモックを作る。
  // 時間割は未設定（readSetting → undefined）なので assignPartsToDays 経路になり、
  // テキストパーツが空なら割り当ては DAILY_TASKS（基礎力トレーニング・言葉ナビ）のみ。
  function mockReads(existingHomework: string[][]): void {
    vi.mocked(readSheet).mockImplementation(async (_id, range) => {
      if (range.startsWith("設定")) return [["平日", "通常の平日", "120"]];
      if (range.startsWith("年間スケジュール")) return [["日付", "曜日", "日程タイプ", "備考"]];
      if (range.startsWith("もらったテキスト")) {
        return [
          ["テキスト番号", "科目", "パート名", "見込み時間", "優先度", "ステータス", "解禁日"],
        ];
      }
      if (range.startsWith(HOMEWORK)) return existingHomework;
      return [];
    });
  }

  it("追記前にグリッド行数を確保し、既存データ末尾の次の行へ書き込む", async () => {
    // ヘッダー行のみ（既存データなし）→ existingHomework.length=1, 追記開始は2行目
    mockReads([
      ["予定日", "科目", "テキスト番号", "パート名", "見込み時間", "優先度", "ステータス"],
    ]);
    vi.mocked(ensureRowCount).mockClear();
    vi.mocked(writeSheet).mockClear();

    // 2026-06-26〜06-27 の2日間。各日 DAILY_TASKS 2件 → 計4行
    await generateSchedule("sheet-1", "2026-06-26", "2026-06-28");

    // 追記は A2:I5（4行）
    const appendCall = vi
      .mocked(writeSheet)
      .mock.calls.find(([, range]) => range.includes("!A2:I5"));
    expect(appendCall).toBeDefined();
    expect(appendCall?.[2]).toHaveLength(4);

    // グリッド確保は endRow(5)+100 = 105 行以上で、writeSheet より前に呼ばれる
    expect(vi.mocked(ensureRowCount)).toHaveBeenCalledWith("sheet-1", HOMEWORK, expect.any(Number));
    const minRows = vi.mocked(ensureRowCount).mock.calls[0][2];
    expect(minRows).toBeGreaterThanOrEqual(105);
    expect(vi.mocked(ensureRowCount).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(writeSheet).mock.invocationCallOrder[0],
    );
  });

  it("クリアより先に追記する（失敗時のデータ消失を防ぐ順序）", async () => {
    // 06-26 の未着手行(row2)が置き換え対象。追記が先、クリアが後になることを確認。
    mockReads([
      ["予定日", "科目", "テキスト番号", "パート名", "見込み時間", "優先度", "ステータス"],
      ["2026-06-26", "算数", "510-01", "確認問題", "20", "normal", "未着手"],
    ]);
    vi.mocked(ensureRowCount).mockClear();
    vi.mocked(writeSheet).mockClear();

    await generateSchedule("sheet-1", "2026-06-26", "2026-06-28");

    const calls = vi.mocked(writeSheet).mock.calls;
    // 1回目は追記（既存末尾 row2 の次=A3〜）、その後にクリア（A2:I2）
    expect(calls[0][1]).toContain("!A3:I");
    const clearCall = calls.find(([, range]) => range.includes("!A2:I2"));
    expect(clearCall).toBeDefined();
    // クリア対象は空文字9列
    expect(clearCall?.[2][0]).toEqual(["", "", "", "", "", "", "", "", ""]);
    // 追記がクリアより先
    const appendOrder = vi.mocked(writeSheet).mock.invocationCallOrder[0];
    const clearOrder = vi.mocked(writeSheet).mock.invocationCallOrder[calls.indexOf(clearCall!)];
    expect(appendOrder).toBeLessThan(clearOrder);
  });
});
