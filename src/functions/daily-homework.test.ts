import { describe, expect, it, vi } from "vite-plus/test";
import {
  type DailyHomework,
  type HomeworkTask,
  carryOverUnfinishedTasks,
  getUpcomingTasks,
  findTaskByPartName,
  findTasksBySubject,
  formatMorningMessage,
  formatProgressMessage,
} from "./daily-homework.js";
import * as spreadsheet from "./spreadsheet.js";

// ---- ヘルパー ----

function makeTask(overrides: Partial<HomeworkTask> & { partName: string }): HomeworkTask {
  return {
    rowIndex: 2,
    date: "2026-03-23",
    subject: "算数",
    textbookId: "510-05",
    estimatedMinutes: 15,
    priority: "must",
    status: "未着手",
    ...overrides,
  };
}

function makeHomework(overrides: Partial<DailyHomework> = {}): DailyHomework {
  return {
    date: "2026-03-23",
    must: [],
    normal: [],
    bonus: [],
    bigup: [],
    ...overrides,
  };
}

// ---- formatMorningMessage ----

describe("formatMorningMessage", () => {
  it("タスクなしの日はREST DAYメッセージ", () => {
    const msg = formatMorningMessage(makeHomework());
    expect(msg).toContain("REST DAY");
  });

  it("mustタスクがある日はマスト見出しが含まれる", () => {
    const hw = makeHomework({
      must: [makeTask({ partName: "確認問題", subject: "理科" })],
    });
    const msg = formatMorningMessage(hw);
    expect(msg).toContain("🔴 マスト");
    expect(msg).toContain("確認問題");
    expect(msg).toContain("理科");
  });

  it("normalタスクがある日はBIG UP見出しが含まれる", () => {
    const hw = makeHomework({
      must: [makeTask({ partName: "確認問題", subject: "理科" })],
      normal: [makeTask({ partName: "発展問題", subject: "理科", priority: "normal" })],
    });
    const msg = formatMorningMessage(hw);
    expect(msg).toContain("🟡 できたらBIG UP");
    expect(msg).toContain("発展問題");
  });

  it("合計時間が表示される", () => {
    const hw = makeHomework({
      must: [makeTask({ partName: "確認問題", estimatedMinutes: 30 })],
      normal: [makeTask({ partName: "発展問題", estimatedMinutes: 20, priority: "normal" })],
    });
    const msg = formatMorningMessage(hw);
    expect(msg).toContain("約30分");
    expect(msg).toContain("約50分");
  });

  it("日付が含まれる", () => {
    const msg = formatMorningMessage(
      makeHomework({
        must: [makeTask({ partName: "テスト" })],
      }),
    );
    expect(msg).toContain("2026-03-23");
  });
});

// ---- formatProgressMessage ----

describe("formatProgressMessage", () => {
  it("タスクなしの場合", () => {
    const msg = formatProgressMessage(makeHomework());
    expect(msg).toContain("REST DAY");
  });

  it("全未完了の場合に進捗バーが0", () => {
    const hw = makeHomework({
      must: [makeTask({ partName: "タスク1" }), makeTask({ partName: "タスク2", rowIndex: 3 })],
    });
    const msg = formatProgressMessage(hw);
    expect(msg).toContain("0/2 マスト完了");
    expect(msg).toContain("⬜");
  });

  it("一部完了の場合", () => {
    const hw = makeHomework({
      must: [
        makeTask({ partName: "タスク1", status: "完了" }),
        makeTask({ partName: "タスク2", rowIndex: 3 }),
      ],
    });
    const msg = formatProgressMessage(hw);
    expect(msg).toContain("1/2 マスト完了");
    expect(msg).toContain("✅");
    expect(msg).toContain("⬜");
  });

  it("全完了の場合", () => {
    const hw = makeHomework({
      must: [
        makeTask({ partName: "タスク1", status: "完了" }),
        makeTask({ partName: "タスク2", status: "完了", rowIndex: 3 }),
      ],
    });
    const msg = formatProgressMessage(hw);
    expect(msg).toContain("2/2 マスト完了");
    expect(msg).toContain("パーフェクト");
  });
});

// ---- findTasksBySubject ----

describe("findTasksBySubject", () => {
  const hw = makeHomework({
    must: [
      makeTask({ partName: "確認問題", subject: "理科" }),
      makeTask({ partName: "総合問題①", subject: "算数", rowIndex: 3 }),
    ],
    normal: [makeTask({ partName: "発展問題", subject: "理科", priority: "normal", rowIndex: 4 })],
  });

  it("科目でフィルタできる", () => {
    const result = findTasksBySubject(hw, "理科");
    expect(result.map((t) => t.partName)).toEqual(["確認問題", "発展問題"]);
  });

  it("マッチしない科目は空配列", () => {
    expect(findTasksBySubject(hw, "国語")).toEqual([]);
  });

  it("完了済みタスクは除外される", () => {
    const hw2 = makeHomework({
      must: [makeTask({ partName: "確認問題", subject: "理科", status: "完了" })],
    });
    expect(findTasksBySubject(hw2, "理科")).toEqual([]);
  });
});

// ---- findTaskByPartName ----

describe("findTaskByPartName", () => {
  const hw = makeHomework({
    must: [
      makeTask({ partName: "確認問題", subject: "理科" }),
      makeTask({ partName: "デイリーステップ", subject: "理科", rowIndex: 3 }),
    ],
  });

  it("パート名で検索できる", () => {
    expect(findTaskByPartName(hw, "確認問題")?.partName).toBe("確認問題");
  });

  it("部分一致でも見つかる", () => {
    expect(findTaskByPartName(hw, "デイリー")?.partName).toBe("デイリーステップ");
  });

  it("マッチしない場合はundefined", () => {
    expect(findTaskByPartName(hw, "存在しない")).toBeUndefined();
  });
});

// ---- carryOverUnfinishedTasks ----

describe("carryOverUnfinishedTasks", () => {
  const header = [
    "予定日",
    "科目",
    "テキスト番号",
    "パート名",
    "見込み時間",
    "優先度",
    "ステータス",
    "完了日時",
    "備考",
  ];

  it("前日のマスト未完了タスクを当日に繰り越す", async () => {
    // 前日のデータ（マスト未完了1件、完了1件）
    const yesterdayDate = (() => {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      return d.toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
    })();
    const todayDate = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });

    const sheetData = [
      header,
      [yesterdayDate, "算数", "510-05", "確認問題", "15", "must", "未着手", "", ""],
      [
        yesterdayDate,
        "理科",
        "510-06",
        "デイリーステップ",
        "10",
        "must",
        "完了",
        "2026-03-22 20:00",
        "",
      ],
      [todayDate, "国語", "510-07", "漢字の学習", "10", "must", "未着手", "", ""],
    ];

    const readMock = vi.spyOn(spreadsheet, "readSheet").mockResolvedValue(sheetData);
    const appendMock = vi.spyOn(spreadsheet, "appendSheet").mockResolvedValue();

    const result = await carryOverUnfinishedTasks("test-id");

    expect(result).toHaveLength(1);
    expect(result[0].partName).toBe("確認問題");
    // 繰越分のappendSheetが呼ばれていることを確認（毎日タスク等の追加呼び出しもある）
    expect(appendMock).toHaveBeenCalledWith("test-id", "子供の宿題!A:I", [
      [`'${todayDate}`, "算数", "510-05", "確認問題", "15", "must", "未着手", "", "前日繰越"],
    ]);

    readMock.mockRestore();
    appendMock.mockRestore();
  });

  it("前日マスト全完了なら繰越なし", async () => {
    const yesterdayDate = (() => {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      return d.toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
    })();

    const sheetData = [
      header,
      [yesterdayDate, "算数", "510-05", "確認問題", "15", "must", "完了", "2026-03-22 18:00", ""],
    ];

    const readMock = vi.spyOn(spreadsheet, "readSheet").mockResolvedValue(sheetData);
    const appendMock = vi.spyOn(spreadsheet, "appendSheet").mockResolvedValue();

    const result = await carryOverUnfinishedTasks("test-id");

    // 繰越タスクなし（毎日タスク等のappendは呼ばれる可能性あり）
    expect(result).toHaveLength(0);

    readMock.mockRestore();
    appendMock.mockRestore();
  });

  it("当日に同じタスクが既にある場合は重複追加しない", async () => {
    const yesterdayDate = (() => {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      return d.toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
    })();
    const todayDate = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });

    const sheetData = [
      header,
      [yesterdayDate, "算数", "510-05", "確認問題", "15", "must", "未着手", "", ""],
      [todayDate, "算数", "510-05", "確認問題", "15", "must", "未着手", "", ""],
    ];

    const readMock = vi.spyOn(spreadsheet, "readSheet").mockResolvedValue(sheetData);
    const appendMock = vi.spyOn(spreadsheet, "appendSheet").mockResolvedValue();

    const result = await carryOverUnfinishedTasks("test-id");

    // 重複タスクなので繰越なし
    expect(result).toHaveLength(0);

    readMock.mockRestore();
    appendMock.mockRestore();
  });
});

// ---- getUpcomingTasks ----

describe("getUpcomingTasks", () => {
  const header = [
    "予定日",
    "科目",
    "テキスト番号",
    "パート名",
    "見込み時間",
    "優先度",
    "ステータス",
    "完了日時",
    "備考",
  ];

  function futureDate(daysAhead: number): string {
    const d = new Date();
    d.setDate(d.getDate() + daysAhead);
    return d.toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
  }

  it("明日〜7日後の未完了タスクを取得する", async () => {
    const sheetData = [
      header,
      [futureDate(1), "算数", "510-05", "確認問題", "15", "must", "未着手", "", ""],
      [futureDate(3), "理科", "510-06", "デイリーステップ", "10", "normal", "未着手", "", ""],
      [futureDate(8), "国語", "510-07", "漢字の学習", "10", "must", "未着手", "", ""],
    ];

    const readMock = vi.spyOn(spreadsheet, "readSheet").mockResolvedValue(sheetData);

    const result = await getUpcomingTasks("test-id");

    // 8日後は範囲外なので2件のみ
    expect(result).toHaveLength(2);
    expect(result[0].partName).toBe("確認問題");
    expect(result[1].partName).toBe("デイリーステップ");

    readMock.mockRestore();
  });

  it("完了済みタスクは除外される", async () => {
    const sheetData = [
      header,
      [futureDate(1), "算数", "510-05", "確認問題", "15", "must", "完了", "2026-03-23 18:00", ""],
      [futureDate(2), "理科", "510-06", "デイリーステップ", "10", "normal", "未着手", "", ""],
    ];

    const readMock = vi.spyOn(spreadsheet, "readSheet").mockResolvedValue(sheetData);

    const result = await getUpcomingTasks("test-id");

    expect(result).toHaveLength(1);
    expect(result[0].partName).toBe("デイリーステップ");

    readMock.mockRestore();
  });

  it("当日のタスクは含まれない", async () => {
    const todayDate = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
    const sheetData = [
      header,
      [todayDate, "算数", "510-05", "確認問題", "15", "must", "未着手", "", ""],
      [futureDate(1), "理科", "510-06", "デイリーステップ", "10", "normal", "未着手", "", ""],
    ];

    const readMock = vi.spyOn(spreadsheet, "readSheet").mockResolvedValue(sheetData);

    const result = await getUpcomingTasks("test-id");

    expect(result).toHaveLength(1);
    expect(result[0].partName).toBe("デイリーステップ");

    readMock.mockRestore();
  });
});
