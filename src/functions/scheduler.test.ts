import { describe, expect, it, vi } from "vite-plus/test";
import {
  type TextbookRow,
  assignPartsToDays,
  buildAvailableDays,
  formatLocalDate,
  generateDateRange,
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
});
