import { describe, expect, it, vi } from "vite-plus/test";
import {
  DEFAULT_ESSENTIAL_DAILY,
  type EssentialDaily,
  type LessonCycle,
  type TextbookRow,
  assignPartsToCycles,
  assignPartsToDays,
  buildAvailableDays,
  formatLocalDate,
  generateDateRange,
  isEssentialDaily,
  parseEssentialDaily,
  readDayTypeLimits,
} from "./scheduler.js";
import { readSheet } from "./spreadsheet.js";

vi.mock("./spreadsheet.js", () => ({
  readSheet: vi.fn(),
  writeSheet: vi.fn(),
  appendSheet: vi.fn(),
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

  it("設定にない日程タイプ（テスト名等）は0分", () => {
    const calendarMap = new Map([["2026-03-25", "3月度復習テスト"]]);
    const result = buildAvailableDays(["2026-03-25"], calendarMap, dayTypeLimits);
    expect(result).toEqual([{ date: "2026-03-25", remainingMinutes: 0 }]);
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
