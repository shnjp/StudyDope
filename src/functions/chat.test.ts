import { describe, expect, it, vi } from "vite-plus/test";

// daily-homework をモック
vi.mock("./daily-homework.js", () => ({
  getTodayHomework: vi.fn(),
  getUpcomingTasks: vi.fn(),
}));

// reward をモック
vi.mock("./reward.js", () => ({
  getBalance: vi.fn(),
}));

describe("ChatResponder.executeFunctionCall (get_available_tasks)", () => {
  // executeFunctionCall は private なので、ChatResponder をインスタンス化して
  // Reflect 経由でテストする。GEMINI_API_KEY がないとコンストラクタが落ちるので先にセット
  const ORIGINAL_ENV = process.env.GEMINI_API_KEY;

  async function callGetAvailableTasks(args: Record<string, unknown> = {}) {
    process.env.GEMINI_API_KEY = "test-key";
    const { ChatResponder } = await import("./chat.js");
    const responder = new ChatResponder("test-spreadsheet");
    // private メソッドを呼ぶ
    const fn = (responder as any).executeFunctionCall.bind(responder);
    const result = await fn("get_available_tasks", args);
    process.env.GEMINI_API_KEY = ORIGINAL_ENV || "";
    return JSON.parse(result);
  }

  it("未完了のNormal/BigUpタスクをポイント付きで返す", async () => {
    const { getTodayHomework } = await import("./daily-homework.js");
    (getTodayHomework as any).mockResolvedValue({
      date: "2026-04-26",
      must: [
        {
          rowIndex: 2,
          date: "2026-04-26",
          subject: "算数",
          textbookId: "T01",
          partName: "基礎トレ",
          estimatedMinutes: 15,
          priority: "must",
          status: "完了",
        },
      ],
      normal: [
        {
          rowIndex: 3,
          date: "2026-04-26",
          subject: "算数",
          textbookId: "T02",
          partName: "デイリーサポート 確認1",
          estimatedMinutes: 20,
          priority: "normal",
          status: "未着手",
        },
        {
          rowIndex: 4,
          date: "2026-04-26",
          subject: "国語",
          textbookId: "T03",
          partName: "漢字練習",
          estimatedMinutes: 10,
          priority: "normal",
          status: "未着手",
        },
      ],
      bonus: [
        {
          rowIndex: 5,
          date: "2026-04-26",
          subject: "理科",
          textbookId: "T04",
          partName: "発展問題",
          estimatedMinutes: 30,
          priority: "bonus",
          status: "未着手",
        },
      ],
      bigup: [
        {
          rowIndex: 6,
          date: "2026-04-26",
          subject: "算数",
          textbookId: "T05",
          partName: "応用チャレンジ",
          estimatedMinutes: 25,
          priority: "bigup",
          status: "未着手",
        },
      ],
    });

    const result = await callGetAvailableTasks();

    // todayTasks に Normal(3pt) と BigUp(10pt) と Bonus(10pt) が含まれる
    expect(result.todayTasks).toHaveLength(4);

    // Normal タスクは 3pt
    const normalTask = result.todayTasks.find((t: any) => t.partName === "デイリーサポート 確認1");
    expect(normalTask).toBeDefined();
    expect(normalTask.points).toBe(3);
    expect(normalTask.priority).toBe("normal");

    // BigUp タスクは 10pt
    const bigupTask = result.todayTasks.find((t: any) => t.partName === "応用チャレンジ");
    expect(bigupTask).toBeDefined();
    expect(bigupTask.points).toBe(10);

    // Bonus タスクは 10pt
    const bonusTask = result.todayTasks.find((t: any) => t.partName === "発展問題");
    expect(bonusTask).toBeDefined();
    expect(bonusTask.points).toBe(10);

    // must が完了していないので allTodayDone は false
    // (must 1個完了、normal/bonus/bigup が未着手)
    expect(result.allTodayDone).toBe(false);
  });

  it("完了済みタスクは含まない", async () => {
    const { getTodayHomework } = await import("./daily-homework.js");
    (getTodayHomework as any).mockResolvedValue({
      date: "2026-04-26",
      must: [],
      normal: [
        {
          rowIndex: 3,
          date: "2026-04-26",
          subject: "算数",
          textbookId: "T02",
          partName: "確認1",
          estimatedMinutes: 20,
          priority: "normal",
          status: "完了",
        },
        {
          rowIndex: 4,
          date: "2026-04-26",
          subject: "国語",
          textbookId: "T03",
          partName: "漢字",
          estimatedMinutes: 10,
          priority: "normal",
          status: "未着手",
        },
      ],
      bonus: [],
      bigup: [],
    });

    const result = await callGetAvailableTasks();
    expect(result.todayTasks).toHaveLength(1);
    expect(result.todayTasks[0].partName).toBe("漢字");
  });

  it("全タスク完了時は先取りタスクを返す", async () => {
    const { getTodayHomework } = await import("./daily-homework.js");
    const { getUpcomingTasks } = await import("./daily-homework.js");

    (getTodayHomework as any).mockResolvedValue({
      date: "2026-04-26",
      must: [{ rowIndex: 2, priority: "must", status: "完了" }],
      normal: [{ rowIndex: 3, priority: "normal", status: "完了" }],
      bonus: [],
      bigup: [],
    });
    (getUpcomingTasks as any).mockResolvedValue([
      {
        rowIndex: 10,
        date: "2026-04-27",
        subject: "算数",
        textbookId: "T10",
        partName: "明日の基本問題",
        estimatedMinutes: 20,
        priority: "normal",
        status: "未着手",
      },
    ]);

    const result = await callGetAvailableTasks();
    expect(result.allTodayDone).toBe(true);
    expect(result.todayTasks).toHaveLength(0);
    expect(result.upcomingTasks).toHaveLength(1);
    expect(result.upcomingTasks[0].partName).toBe("明日の基本問題");
    expect(result.upcomingTasks[0].points).toBe(3);
  });

  it("Mustが残っている時はBIGUPを案内せずmustGateを返す", async () => {
    const { getTodayHomework } = await import("./daily-homework.js");
    (getTodayHomework as any).mockResolvedValue({
      date: "2026-04-26",
      must: [
        {
          rowIndex: 2,
          date: "2026-04-26",
          subject: "算数",
          textbookId: "T01",
          partName: "基礎トレ",
          estimatedMinutes: 15,
          priority: "must",
          status: "未着手",
        },
        {
          rowIndex: 3,
          date: "2026-04-26",
          subject: "国語",
          textbookId: "T02",
          partName: "漢字",
          estimatedMinutes: 10,
          priority: "must",
          status: "完了",
        },
      ],
      normal: [
        {
          rowIndex: 4,
          date: "2026-04-26",
          subject: "算数",
          textbookId: "T03",
          partName: "確認1",
          estimatedMinutes: 20,
          priority: "normal",
          status: "未着手",
        },
      ],
      bonus: [],
      bigup: [
        {
          rowIndex: 5,
          date: "2026-04-26",
          subject: "理科",
          textbookId: "T04",
          partName: "やり残し問題",
          estimatedMinutes: 20,
          priority: "bigup",
          status: "未着手",
        },
      ],
    });

    const result = await callGetAvailableTasks();
    expect(result.mustGate).toBe(true);
    expect(result.mustRemaining).toHaveLength(1);
    expect(result.mustRemaining[0].partName).toBe("基礎トレ");
    // BIGUPやnormalは案内しない
    expect(result.todayTasks).toBeUndefined();
  });

  it("Must全完了後はBIGUPも案内する", async () => {
    const { getTodayHomework } = await import("./daily-homework.js");
    (getTodayHomework as any).mockResolvedValue({
      date: "2026-04-26",
      must: [
        {
          rowIndex: 2,
          date: "2026-04-26",
          subject: "算数",
          textbookId: "T01",
          partName: "基礎トレ",
          estimatedMinutes: 15,
          priority: "must",
          status: "完了",
        },
      ],
      normal: [],
      bonus: [],
      bigup: [
        {
          rowIndex: 3,
          date: "2026-04-26",
          subject: "理科",
          textbookId: "T04",
          partName: "やり残し問題",
          estimatedMinutes: 20,
          priority: "bigup",
          status: "未着手",
          note: "BIGUP(未スケジュール)",
        },
      ],
    });

    const result = await callGetAvailableTasks();
    expect(result.mustGate).toBeUndefined();
    expect(result.allMustCompleted).toBe(true);
    expect(result.todayTasks).toHaveLength(1);
    expect(result.todayTasks[0].partName).toBe("やり残し問題");
    expect(result.todayTasks[0].points).toBe(10); // bigup → 10pt
    expect(result.todayTasks[0].note).toBe("BIGUP(未スケジュール)");
  });

  it("やれるタスクが何もない場合のメッセージ", async () => {
    const { getTodayHomework } = await import("./daily-homework.js");
    const { getUpcomingTasks } = await import("./daily-homework.js");

    (getTodayHomework as any).mockResolvedValue({
      date: "2026-04-26",
      must: [{ rowIndex: 2, priority: "must", status: "完了" }],
      normal: [],
      bonus: [],
      bigup: [],
    });
    (getUpcomingTasks as any).mockResolvedValue([]);

    const result = await callGetAvailableTasks();
    expect(result.tasks).toEqual([]);
    expect(result.message).toContain("全部クリア済み");
  });
});
