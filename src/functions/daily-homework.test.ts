import { describe, expect, it, vi } from "vite-plus/test";
import {
  type DailyHomework,
  type HomeworkTask,
  carryOverUnfinishedTasks,
  completeTask,
  completeTaskEarly,
  getUpcomingTasks,
  findTaskByPartName,
  findTasksBySubject,
  formatMorningMessage,
  formatProgressMessage,
  formatWeekMessage,
  getWeekHomework,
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

  it("BIGUPは先頭4件まで表示し、超過分は件数と案内を出す", () => {
    const hw = makeHomework({
      bigup: Array.from({ length: 7 }, (_, i) =>
        makeTask({ partName: `繰越${i + 1}`, priority: "bigup", rowIndex: i + 2 }),
      ),
    });
    const msg = formatProgressMessage(hw);
    expect(msg).toContain("繰越4");
    expect(msg).not.toContain("繰越5");
    expect(msg).toContain("ほか3件");
    expect(msg).toContain("/bigup一覧");
  });

  it("BIGUPが4件以内なら案内は出さない", () => {
    const hw = makeHomework({
      bigup: Array.from({ length: 4 }, (_, i) =>
        makeTask({ partName: `繰越${i + 1}`, priority: "bigup", rowIndex: i + 2 }),
      ),
    });
    const msg = formatProgressMessage(hw);
    expect(msg).toContain("繰越4");
    expect(msg).not.toContain("ほか");
    expect(msg).not.toContain("/bigup一覧");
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

  it("前日のマスト未完了タスクを当日にBIGUPとして繰り越す", async () => {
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
      [`'${todayDate}`, "算数", "510-05", "確認問題", "15", "bigup", "未着手", "", "BIGUP(元must)"],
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

  it("もらったテキストの未スケジュール過去分をBIGUPとして投入する", async () => {
    const yesterdayDate = (() => {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      return d.toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
    })();
    const todayDate = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
    const pastDate = (() => {
      const d = new Date();
      d.setDate(d.getDate() - 5);
      return d.toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
    })();
    const futureDate = (() => {
      const d = new Date();
      d.setDate(d.getDate() + 3);
      return d.toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
    })();

    // 子供の宿題: 既存はからっぽ
    const homeworkRows = [header];
    // もらったテキスト: A:textbookId, B:科目, C:partName, D:時間, E:優先度, F:ステータス, G:解禁日
    const textbookRows = [
      ["テキスト番号", "科目", "パート名", "見込み時間", "優先度", "ステータス", "解禁日"],
      ["510-01", "算数", "やり残し問題", "20", "normal", "未着手", pastDate], // 投入対象
      ["520-02", "国語", "完了済み", "10", "normal", "完了", pastDate], // 完了済み → 対象外
      ["530-03", "理科", "未来解禁", "15", "normal", "未着手", futureDate], // 未来 → 対象外
      ["540-04", "社会", "解禁日なし", "10", "normal", "未着手", ""], // 解禁日なし → 対象外
    ];

    const readMock = vi.spyOn(spreadsheet, "readSheet").mockImplementation(async (_id, range) => {
      if (range.startsWith("もらったテキスト")) return textbookRows;
      // 子供の宿題（複数回呼ばれる）
      return homeworkRows;
    });
    const appendMock = vi.spyOn(spreadsheet, "appendSheet").mockResolvedValue();

    await carryOverUnfinishedTasks("test-id");

    // 未スケジュール過去分のBIGUP投入が呼ばれる（解禁済み&未完了&未投入の1件のみ）
    const bigupCall = appendMock.mock.calls.find(
      (call) =>
        Array.isArray(call[2]) &&
        (call[2] as string[][]).some((r) =>
          typeof r[8] === "string" ? r[8].includes("未スケジュール") : false,
        ),
    );
    expect(bigupCall).toBeDefined();
    const rows = bigupCall![2] as string[][];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual([
      `'${todayDate}`,
      "算数",
      "510-01",
      "やり残し問題",
      "20",
      "bigup",
      "未着手",
      "",
      "BIGUP(元normal, 未スケジュール)",
    ]);
    // yesterdayDate変数がunused警告を回避するために参照
    expect(yesterdayDate).toBeTruthy();

    readMock.mockRestore();
    appendMock.mockRestore();
  });

  it("既に子供の宿題に投入済みのパートはBIGUP化しない", async () => {
    const todayDate = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
    const pastDate = (() => {
      const d = new Date();
      d.setDate(d.getDate() - 5);
      return d.toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
    })();

    // 子供の宿題に既に同じパートが投入済み（未来日付）
    const homeworkRows = [
      header,
      ["2099-12-31", "算数", "510-01", "やり残し問題", "20", "normal", "未着手", "", ""],
    ];
    const textbookRows = [
      ["テキスト番号", "科目", "パート名", "見込み時間", "優先度", "ステータス", "解禁日"],
      ["510-01", "算数", "やり残し問題", "20", "normal", "未着手", pastDate],
    ];

    const readMock = vi.spyOn(spreadsheet, "readSheet").mockImplementation(async (_id, range) => {
      if (range.startsWith("もらったテキスト")) return textbookRows;
      return homeworkRows;
    });
    const appendMock = vi.spyOn(spreadsheet, "appendSheet").mockResolvedValue();

    await carryOverUnfinishedTasks("test-id");

    // BIGUP(...未スケジュール)のappendSheet呼び出しが無いことを確認
    const bigupCall = appendMock.mock.calls.find(
      (call) =>
        Array.isArray(call[2]) &&
        (call[2] as string[][]).some((r) =>
          typeof r[8] === "string" ? r[8].includes("未スケジュール") : false,
        ),
    );
    expect(bigupCall).toBeUndefined();
    expect(todayDate).toBeTruthy();

    readMock.mockRestore();
    appendMock.mockRestore();
  });

  it("過去日付の未完了タスク（孤児）をBIGUPとして救出する", async () => {
    const todayDate = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
    const oldDate = (() => {
      const d = new Date();
      d.setDate(d.getDate() - 5);
      return d.toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
    })();

    // 5日前の未完了normal、5日前の未完了bonus、今日の宿題なし
    const homeworkRows = [
      header,
      [oldDate, "算数", "510-01", "孤児normal", "20", "normal", "未着手", "", ""],
      [oldDate, "理科", "510-02", "孤児bonus", "30", "bonus", "未着手", "", ""],
      [oldDate, "国語", "510-03", "孤児完了", "10", "normal", "完了", "...", ""],
    ];
    // もらったテキストは空（未スケジュール過去分のテストとは別）
    const textbookRows = [
      ["テキスト番号", "科目", "パート名", "見込み時間", "優先度", "ステータス", "解禁日"],
    ];

    const readMock = vi.spyOn(spreadsheet, "readSheet").mockImplementation(async (_id, range) => {
      if (range.startsWith("もらったテキスト")) return textbookRows;
      return homeworkRows;
    });
    const appendMock = vi.spyOn(spreadsheet, "appendSheet").mockResolvedValue();

    await carryOverUnfinishedTasks("test-id");

    // 救出BIGUP行が含まれるappendSheet呼び出し
    const salvageCall = appendMock.mock.calls.find(
      (call) =>
        Array.isArray(call[2]) &&
        (call[2] as string[][]).some((r) =>
          typeof r[8] === "string" ? r[8].includes("救出") : false,
        ),
    );
    expect(salvageCall).toBeDefined();
    const rows = salvageCall![2] as string[][];
    expect(rows).toHaveLength(2); // 完了済みは除外、孤児normal+孤児bonusの2件
    expect(rows.find((r) => r[3] === "孤児normal")).toEqual([
      `'${todayDate}`,
      "算数",
      "510-01",
      "孤児normal",
      "20",
      "bigup",
      "未着手",
      "",
      "BIGUP(元normal, 救出)",
    ]);
    expect(rows.find((r) => r[3] === "孤児bonus")).toEqual([
      `'${todayDate}`,
      "理科",
      "510-02",
      "孤児bonus",
      "30",
      "bigup",
      "未着手",
      "",
      "BIGUP(元bonus, 救出)",
    ]);

    readMock.mockRestore();
    appendMock.mockRestore();
  });

  it("過去未完了でも今日に既にあるタスクは救出しない", async () => {
    const todayDate = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
    const oldDate = (() => {
      const d = new Date();
      d.setDate(d.getDate() - 3);
      return d.toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
    })();

    const homeworkRows = [
      header,
      [oldDate, "算数", "510-01", "重複タスク", "20", "normal", "未着手", "", ""],
      [todayDate, "算数", "510-01", "重複タスク", "20", "bigup", "未着手", "", "BIGUP(元normal)"],
    ];
    const textbookRows = [
      ["テキスト番号", "科目", "パート名", "見込み時間", "優先度", "ステータス", "解禁日"],
    ];

    const readMock = vi.spyOn(spreadsheet, "readSheet").mockImplementation(async (_id, range) => {
      if (range.startsWith("もらったテキスト")) return textbookRows;
      return homeworkRows;
    });
    const appendMock = vi.spyOn(spreadsheet, "appendSheet").mockResolvedValue();

    await carryOverUnfinishedTasks("test-id");

    // 救出BIGUP行のappendSheet呼び出しが無い
    const salvageCall = appendMock.mock.calls.find(
      (call) =>
        Array.isArray(call[2]) &&
        (call[2] as string[][]).some((r) =>
          typeof r[8] === "string" ? r[8].includes("救出") : false,
        ),
    );
    expect(salvageCall).toBeUndefined();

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

// ---- completeTask / completeTaskEarly ----

describe("completeTask", () => {
  const textbookHeader = [
    "テキスト番号",
    "科目",
    "パート名",
    "見込み時間",
    "優先度",
    "ステータス",
    "解禁日",
  ];

  it("通常パート（確認問題）はもらったテキストのF列を完了化する", async () => {
    const textbookRows = [
      textbookHeader,
      ["530-10", "理科", "確認問題", "20", "must", "未着手", "2026-04-29"],
    ];
    const readMock = vi.spyOn(spreadsheet, "readSheet").mockResolvedValue(textbookRows);
    const writeMock = vi.spyOn(spreadsheet, "writeSheet").mockResolvedValue();

    await completeTask("test-id", {
      rowIndex: 100,
      date: "2026-05-10",
      subject: "理科",
      textbookId: "530-10",
      partName: "確認問題",
      estimatedMinutes: 20,
      priority: "must",
      status: "未着手",
    });

    // もらったテキストのF列が完了化される
    const textbookCalls = writeMock.mock.calls.filter((c) =>
      String(c[1]).startsWith("もらったテキスト!F"),
    );
    expect(textbookCalls).toHaveLength(1);
    expect(textbookCalls[0][1]).toBe("もらったテキスト!F2");
    expect(textbookCalls[0][2]).toEqual([["完了"]]);

    readMock.mockRestore();
    writeMock.mockRestore();
  });

  it("デイリーステップはもらったテキストのF列を更新しない", async () => {
    const textbookRows = [
      textbookHeader,
      ["530-10", "理科", "デイリーステップ", "20", "must", "未着手", "2026-04-29"],
    ];
    const readMock = vi.spyOn(spreadsheet, "readSheet").mockResolvedValue(textbookRows);
    const writeMock = vi.spyOn(spreadsheet, "writeSheet").mockResolvedValue();

    await completeTask("test-id", {
      rowIndex: 100,
      date: "2026-05-09",
      subject: "理科",
      textbookId: "530-10",
      partName: "デイリーステップ",
      estimatedMinutes: 2,
      priority: "must",
      status: "未着手",
    });

    // もらったテキストへの書き込みは無い（子供の宿題のG:Hだけ）
    const textbookCalls = writeMock.mock.calls.filter((c) =>
      String(c[1]).startsWith("もらったテキスト"),
    );
    expect(textbookCalls).toHaveLength(0);

    readMock.mockRestore();
    writeMock.mockRestore();
  });

  it("漢字の学習はもらったテキストのF列を更新しない", async () => {
    const textbookRows = [
      textbookHeader,
      ["52A-10", "国語", "漢字の学習", "30", "must", "未着手", "2026-04-29"],
    ];
    const readMock = vi.spyOn(spreadsheet, "readSheet").mockResolvedValue(textbookRows);
    const writeMock = vi.spyOn(spreadsheet, "writeSheet").mockResolvedValue();

    await completeTask("test-id", {
      rowIndex: 100,
      date: "2026-05-09",
      subject: "国語",
      textbookId: "52A-10",
      partName: "漢字の学習",
      estimatedMinutes: 5,
      priority: "must",
      status: "未着手",
    });

    const textbookCalls = writeMock.mock.calls.filter((c) =>
      String(c[1]).startsWith("もらったテキスト"),
    );
    expect(textbookCalls).toHaveLength(0);

    readMock.mockRestore();
    writeMock.mockRestore();
  });
});

describe("completeTaskEarly", () => {
  const textbookHeader = [
    "テキスト番号",
    "科目",
    "パート名",
    "見込み時間",
    "優先度",
    "ステータス",
    "解禁日",
  ];

  it("通常パートはもらったテキストのF列を完了化する", async () => {
    const textbookRows = [
      textbookHeader,
      ["530-11", "理科", "確認問題", "20", "must", "未着手", "2026-05-13"],
    ];
    const readMock = vi.spyOn(spreadsheet, "readSheet").mockResolvedValue(textbookRows);
    const writeMock = vi.spyOn(spreadsheet, "writeSheet").mockResolvedValue();

    await completeTaskEarly("test-id", {
      rowIndex: 100,
      date: "2026-05-15",
      subject: "理科",
      textbookId: "530-11",
      partName: "確認問題",
      estimatedMinutes: 20,
      priority: "must",
      status: "未着手",
    });

    const textbookCalls = writeMock.mock.calls.filter((c) =>
      String(c[1]).startsWith("もらったテキスト!F"),
    );
    expect(textbookCalls).toHaveLength(1);
    expect(textbookCalls[0][2]).toEqual([["完了"]]);

    readMock.mockRestore();
    writeMock.mockRestore();
  });

  it("デイリーステップはもらったテキストのF列を更新しない", async () => {
    const textbookRows = [
      textbookHeader,
      ["540-11", "社会", "デイリーステップ", "20", "must", "未着手", "2026-05-13"],
    ];
    const readMock = vi.spyOn(spreadsheet, "readSheet").mockResolvedValue(textbookRows);
    const writeMock = vi.spyOn(spreadsheet, "writeSheet").mockResolvedValue();

    await completeTaskEarly("test-id", {
      rowIndex: 100,
      date: "2026-05-15",
      subject: "社会",
      textbookId: "540-11",
      partName: "デイリーステップ",
      estimatedMinutes: 4,
      priority: "must",
      status: "未着手",
    });

    const textbookCalls = writeMock.mock.calls.filter((c) =>
      String(c[1]).startsWith("もらったテキスト"),
    );
    expect(textbookCalls).toHaveLength(0);

    readMock.mockRestore();
    writeMock.mockRestore();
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

// ---- getWeekHomework ----

describe("getWeekHomework", () => {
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

  function dateFromToday(daysAhead: number): string {
    const d = new Date();
    d.setDate(d.getDate() + daysAhead);
    return d.toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
  }

  it("今日から7日分を日付ごとにまとめる（タスクなしの日も含む）", async () => {
    const sheetData = [
      header,
      [dateFromToday(0), "算数", "510-05", "確認問題", "15", "must", "未着手", "", ""],
      [dateFromToday(2), "理科", "510-06", "デイリーステップ", "10", "normal", "未着手", "", ""],
      // 7日後は範囲外（今日含む0〜6日のみ）
      [dateFromToday(7), "国語", "510-07", "漢字の学習", "10", "must", "未着手", "", ""],
    ];

    const readMock = vi.spyOn(spreadsheet, "readSheet").mockResolvedValue(sheetData);

    const result = await getWeekHomework("test-id");

    expect(result).toHaveLength(7);
    expect(result[0].date).toBe(dateFromToday(0));
    expect(result[0].must).toHaveLength(1);
    expect(result[0].must[0].partName).toBe("確認問題");
    // タスクのない日も空配列で含まれる
    expect(result[1].must).toHaveLength(0);
    expect(result[1].normal).toHaveLength(0);
    expect(result[2].normal).toHaveLength(1);
    // 7日後は範囲外
    expect(result.some((d) => d.must.some((t) => t.partName === "漢字の学習"))).toBe(false);

    readMock.mockRestore();
  });

  it("優先度ごとにmust/normal/bonus/bigupへ振り分ける", async () => {
    const sheetData = [
      header,
      [dateFromToday(0), "算数", "510-05", "マスト課題", "15", "must", "未着手", "", ""],
      [dateFromToday(0), "理科", "510-06", "普通課題", "10", "normal", "未着手", "", ""],
      [dateFromToday(0), "社会", "510-07", "努力課題", "10", "bonus", "未着手", "", ""],
      [dateFromToday(0), "国語", "510-08", "繰越課題", "10", "bigup", "未着手", "", ""],
    ];

    const readMock = vi.spyOn(spreadsheet, "readSheet").mockResolvedValue(sheetData);

    const result = await getWeekHomework("test-id");

    expect(result[0].must[0].partName).toBe("マスト課題");
    expect(result[0].normal[0].partName).toBe("普通課題");
    expect(result[0].bonus[0].partName).toBe("努力課題");
    expect(result[0].bigup[0].partName).toBe("繰越課題");

    readMock.mockRestore();
  });

  it("日数を指定できる", async () => {
    const readMock = vi.spyOn(spreadsheet, "readSheet").mockResolvedValue([header]);

    const result = await getWeekHomework("test-id", 3);

    expect(result).toHaveLength(3);

    readMock.mockRestore();
  });
});

// ---- formatWeekMessage ----

describe("formatWeekMessage", () => {
  it("マストは全タスク列挙、normal/bonus/bigupは件数のみ表示", () => {
    const weekly: DailyHomework[] = [
      makeHomework({
        date: "2026-06-26",
        must: [
          makeTask({ subject: "算数", partName: "確認問題", estimatedMinutes: 15 }),
          makeTask({ subject: "理科", partName: "デイリーステップ", estimatedMinutes: 10 }),
        ],
        normal: [makeTask({ partName: "普通A", priority: "normal", estimatedMinutes: 20 })],
        bonus: [makeTask({ partName: "努力B", priority: "bonus", estimatedMinutes: 5 })],
      }),
    ];

    const messages = formatWeekMessage(weekly);
    const text = messages.join("\n");

    // 日付見出し（曜日付き）
    expect(text).toContain("6/26(金)");
    // マストは個別に列挙される
    expect(text).toContain("算数 確認問題 (15分)");
    expect(text).toContain("理科 デイリーステップ (10分)");
    // normal+bonus は件数・合計分の集約表示
    expect(text).toContain("BIG UP他: 2件 (25分)");
    // 個別のパート名は出さない
    expect(text).not.toContain("普通A");
  });

  it("タスクのない日はREST DAY表示", () => {
    const weekly: DailyHomework[] = [makeHomework({ date: "2026-06-27" })];

    const messages = formatWeekMessage(weekly);
    const text = messages.join("\n");

    expect(text).toContain("6/27(土)");
    expect(text).toContain("REST DAY");
  });

  it("完了済みマストはDONE表示になる", () => {
    const weekly: DailyHomework[] = [
      makeHomework({
        date: "2026-06-26",
        must: [makeTask({ subject: "算数", partName: "確認問題", status: "完了" })],
      }),
    ];

    const text = formatWeekMessage(weekly).join("\n");

    expect(text).toContain("✅ 算数 確認問題 ── DONE");
  });

  it("週合計の見込み時間を表示する", () => {
    const weekly: DailyHomework[] = [
      makeHomework({
        date: "2026-06-26",
        must: [makeTask({ partName: "A", estimatedMinutes: 30 })],
        normal: [makeTask({ partName: "B", priority: "normal", estimatedMinutes: 20 })],
      }),
    ];

    const text = formatWeekMessage(weekly).join("\n");

    expect(text).toContain("今週のマスト合計: 約30分");
    expect(text).toContain("全部やったら: 約50分");
  });

  it("大量のタスクは2000文字制限内の複数メッセージに分割される", () => {
    const weekly: DailyHomework[] = [];
    for (let i = 0; i < 7; i++) {
      const must: HomeworkTask[] = [];
      for (let j = 0; j < 30; j++) {
        must.push(
          makeTask({
            subject: "算数",
            partName: `とても長いパート名のサンプルタスク番号${i}-${j}`,
            estimatedMinutes: 15,
          }),
        );
      }
      weekly.push(makeHomework({ date: `2026-06-${String(20 + i).padStart(2, "0")}`, must }));
    }

    const messages = formatWeekMessage(weekly);

    expect(messages.length).toBeGreaterThan(1);
    for (const msg of messages) {
      expect(msg.length).toBeLessThanOrEqual(2000);
    }
  });
});
