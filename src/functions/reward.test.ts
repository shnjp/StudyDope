import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

// spreadsheet をモック（readSheet で設定/履歴を返し、appendSheet は no-op）
vi.mock("./spreadsheet.js", () => ({
  readSheet: vi.fn(),
  appendSheet: vi.fn(),
}));

// scheduler をモック（日程タイプ判定とポイント参照）
vi.mock("./scheduler.js", () => ({
  readCalendar: vi.fn(),
  readDayTypePoints: vi.fn(),
}));

const SPREADSHEET_ID = "test-spreadsheet";

/** getTodayDayType と同じロジックで当日の日付文字列を作る */
function todayStr(): string {
  const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Tokyo" }));
  return `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, "0")}/${String(now.getDate()).padStart(2, "0")}`;
}

/**
 * モックをセットアップする。
 * @param dayType 当日の日程タイプ（null なら年間スケジュールに該当行なし → 平日フォールバック）
 * @param rewardPoints 「# ご褒美ポイント」セクションの行（[条件, ポイント]）
 * @param dayTypePoints 日程タイプ→マスト全完了ポイントの Map
 */
async function setupMocks(
  dayType: string | null,
  rewardPoints: string[][],
  dayTypePoints: Map<string, number>,
) {
  const { readSheet } = await import("./spreadsheet.js");
  const { readCalendar, readDayTypePoints } = await import("./scheduler.js");

  (readSheet as any).mockImplementation(async (_id: string, range: string) => {
    if (range.includes("A26")) return rewardPoints; // 設定!A26:B40
    if (range.startsWith("褒美ポイント")) return []; // 履歴なし → 残高0
    return [];
  });
  (readCalendar as any).mockResolvedValue(
    dayType ? [{ date: todayStr(), dayOfWeek: "", dayType, note: "" }] : [],
  );
  (readDayTypePoints as any).mockResolvedValue(dayTypePoints);
}

describe("processRewardForCompletion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("マスト全完了で当日の日程タイプ（平日）のポイントを付与する", async () => {
    await setupMocks(
      "平日",
      [],
      new Map([
        ["平日", 30],
        ["休日", 50],
      ]),
    );
    const { processRewardForCompletion } = await import("./reward.js");

    const rewards = await processRewardForCompletion(SPREADSHEET_ID, "must", true, "", "");

    expect(rewards).toEqual([{ points: 30, type: "マスト全完了", newBalance: 30 }]);
  });

  it("マスト全完了で休日は休日のポイントを付与する", async () => {
    await setupMocks(
      "休日",
      [],
      new Map([
        ["平日", 30],
        ["休日", 50],
      ]),
    );
    const { processRewardForCompletion } = await import("./reward.js");

    const rewards = await processRewardForCompletion(SPREADSHEET_ID, "must", true, "", "");

    expect(rewards).toEqual([{ points: 50, type: "マスト全完了", newBalance: 50 }]);
  });

  it("当日が年間スケジュールにない場合は平日のポイントにフォールバックする", async () => {
    await setupMocks(null, [], new Map([["平日", 30]]));
    const { processRewardForCompletion } = await import("./reward.js");

    const rewards = await processRewardForCompletion(SPREADSHEET_ID, "must", true, "", "");

    expect(rewards).toEqual([{ points: 30, type: "マスト全完了", newBalance: 30 }]);
  });

  it("休日はマスト半分完了ボーナスを付与する", async () => {
    await setupMocks("休日", [["マスト半分完了", "30"]], new Map());
    const { processRewardForCompletion } = await import("./reward.js");

    const rewards = await processRewardForCompletion(
      SPREADSHEET_ID,
      "must",
      false,
      "",
      "",
      undefined,
      undefined,
      { done: 2, prevDone: 1, total: 4 },
    );

    expect(rewards).toEqual([{ points: 30, type: "マスト半分完了", newBalance: 30 }]);
  });

  it("平日はマスト半分完了ボーナスを付与しない", async () => {
    await setupMocks("平日", [["マスト半分完了", "30"]], new Map());
    const { processRewardForCompletion } = await import("./reward.js");

    const rewards = await processRewardForCompletion(
      SPREADSHEET_ID,
      "must",
      false,
      "",
      "",
      undefined,
      undefined,
      { done: 2, prevDone: 1, total: 4 },
    );

    expect(rewards).toEqual([]);
  });

  it("普通タスク完了でポイントを付与する", async () => {
    await setupMocks("平日", [["普通タスク完了", "5"]], new Map());
    const { processRewardForCompletion } = await import("./reward.js");

    const rewards = await processRewardForCompletion(
      SPREADSHEET_ID,
      "normal",
      false,
      "算数",
      "計算",
    );

    expect(rewards).toEqual([{ points: 5, type: "普通タスク完了", newBalance: 5 }]);
  });

  it("ポイント0の条件（3件完了）は付与をスキップする", async () => {
    await setupMocks(
      "平日",
      [
        ["普通タスク完了", "5"],
        ["普通タスク3件完了", "0"],
      ],
      new Map(),
    );
    const { processRewardForCompletion } = await import("./reward.js");

    const rewards = await processRewardForCompletion(
      SPREADSHEET_ID,
      "normal",
      false,
      "算数",
      "計算",
      undefined,
      3, // 3件目 → ボーナス判定が走るが、0ptなのでスキップ
    );

    expect(rewards).toEqual([{ points: 5, type: "普通タスク完了", newBalance: 5 }]);
  });

  it("休日は全タスク完了ボーナスを付与する", async () => {
    await setupMocks("休日", [["全タスク完了", "20"]], new Map());
    const { processRewardForCompletion } = await import("./reward.js");

    const rewards = await processRewardForCompletion(
      SPREADSHEET_ID,
      "must",
      false,
      "",
      "",
      undefined,
      undefined,
      undefined,
      0,
      true, // allTasksCompleted
    );

    expect(rewards).toEqual([{ points: 20, type: "全タスク完了", newBalance: 20 }]);
  });
});
