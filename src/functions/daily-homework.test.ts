import { describe, expect, it, vi } from "vite-plus/test";
import {
  type DailyHomework,
  type HomeworkTask,
  completeTask,
  completeTaskEarly,
  computeBigupSuggestions,
  findTaskByPartName,
  findTasksBySubject,
  formatMorningMessage,
  formatProgressMessage,
  formatTaskName,
  formatWeekMessage,
  getUpcomingTasks,
  getWeekHomework,
  runDailyReset,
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

// ---- computeBigupSuggestions ----

const TEXTBOOK_HEADER = [
  "テキスト番号",
  "科目",
  "パート名",
  "見込み時間",
  "優先度",
  "ステータス",
  "解禁日",
];
const HOMEWORK_HEADER = [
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

function relativeDate(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
}

describe("computeBigupSuggestions", () => {
  it("未完了パートからBigUp提案を返す（完了済み・サイクル型・今日割当済みは除外）", async () => {
    const todayDate = relativeDate(0);
    const pastDate = relativeDate(-5);

    // 子供の宿題: 今日「確認問題」がマストとして割当済み
    const homeworkRows = [
      HOMEWORK_HEADER,
      [todayDate, "算数", "510-05", "確認問題", "15", "must", "未着手", "", ""],
    ];
    // もらったテキスト（readTextbookParts は完了済みを除外する）
    const textbookRows = [
      TEXTBOOK_HEADER,
      ["510-05", "算数", "確認問題", "15", "must", "未着手", pastDate], // 今日割当済み → 除外
      ["510-06", "理科", "デイリーステップ", "10", "must", "未着手", pastDate], // サイクル型 → 除外
      ["510-07", "国語", "やり残し問題", "20", "normal", "未着手", pastDate], // 対象（やり残し）
    ];

    const readMock = vi.spyOn(spreadsheet, "readSheet").mockImplementation(async (_id, range) => {
      if (range.startsWith("もらったテキスト")) return textbookRows;
      return homeworkRows;
    });

    const suggestions = await computeBigupSuggestions("test-id");

    expect(suggestions.map((t) => t.partName)).toEqual(["やり残し問題"]);
    const t = suggestions[0];
    expect(t.priority).toBe("bigup");
    expect(t.rowIndex).toBe(0);
    expect(t.note).toBe("BIGUP(元normal)");

    readMock.mockRestore();
  });

  it("やり残し（解禁済み）を未来分より優先して選ぶ", async () => {
    const todayDate = relativeDate(0);
    const pastDate = relativeDate(-3);
    const futureDate = relativeDate(5);

    const homeworkRows = [HOMEWORK_HEADER];
    const textbookRows = [
      TEXTBOOK_HEADER,
      ["510-01", "算数", "やり残しA", "20", "normal", "未着手", pastDate], // 解禁済み
      ["520-01", "国語", "未来B", "20", "normal", "未着手", futureDate], // 未来
      ["530-01", "理科", "未来C", "20", "bonus", "未着手", futureDate], // 未来
    ];

    const readMock = vi.spyOn(spreadsheet, "readSheet").mockImplementation(async (_id, range) => {
      if (range.startsWith("もらったテキスト")) return textbookRows;
      return homeworkRows;
    });

    // 2件だけ取得 → やり残しが必ず含まれる
    const suggestions = await computeBigupSuggestions("test-id", 2);

    expect(suggestions).toHaveLength(2);
    expect(suggestions.map((t) => t.partName)).toContain("やり残しA");
    expect(todayDate).toBeTruthy();

    readMock.mockRestore();
  });

  it("元bonusパートはnoteにBIGUP(元bonus)を持つ", async () => {
    const pastDate = relativeDate(-2);
    const homeworkRows = [HOMEWORK_HEADER];
    const textbookRows = [
      TEXTBOOK_HEADER,
      ["540-01", "社会", "発展編", "20", "bonus", "未着手", pastDate],
    ];

    const readMock = vi.spyOn(spreadsheet, "readSheet").mockImplementation(async (_id, range) => {
      if (range.startsWith("もらったテキスト")) return textbookRows;
      return homeworkRows;
    });

    const suggestions = await computeBigupSuggestions("test-id");
    expect(suggestions[0].note).toBe("BIGUP(元bonus)");

    readMock.mockRestore();
  });
});

// ---- runDailyReset ----

describe("runDailyReset", () => {
  it("毎日タスク（未投入分）を当日に投入する", async () => {
    const todayDate = relativeDate(0);
    // 子供の宿題は空、もらったテキストに昨日解禁分なし → 新テキスト投入はスキップ
    const homeworkRows = [HOMEWORK_HEADER];
    const textbookRows = [TEXTBOOK_HEADER];

    const readMock = vi.spyOn(spreadsheet, "readSheet").mockImplementation(async (_id, range) => {
      if (range.startsWith("もらったテキスト")) return textbookRows;
      return homeworkRows;
    });
    const appendMock = vi.spyOn(spreadsheet, "appendSheet").mockResolvedValue();

    await runDailyReset("test-id");

    // 毎日タスク（基礎力トレーニング・言葉ナビ）が投入される
    const dailyCall = appendMock.mock.calls.find(
      (call) =>
        Array.isArray(call[2]) &&
        (call[2] as string[][]).some((r) => r[3] === "基礎力トレーニング"),
    );
    expect(dailyCall).toBeDefined();
    const rows = dailyCall![2] as string[][];
    expect(rows.map((r) => r[3])).toEqual(["基礎力トレーニング", "言葉ナビ"]);
    expect(rows[0][0]).toBe(`'${todayDate}`);

    readMock.mockRestore();
    appendMock.mockRestore();
  });

  it("毎日タスクが既に投入済みなら追加しない", async () => {
    const todayDate = relativeDate(0);
    const homeworkRows = [
      HOMEWORK_HEADER,
      [todayDate, "算数", "", "基礎力トレーニング", "10", "must", "未着手", "", ""],
      [todayDate, "国語", "", "言葉ナビ", "5", "must", "未着手", "", ""],
    ];
    const textbookRows = [TEXTBOOK_HEADER];

    const readMock = vi.spyOn(spreadsheet, "readSheet").mockImplementation(async (_id, range) => {
      if (range.startsWith("もらったテキスト")) return textbookRows;
      return homeworkRows;
    });
    const appendMock = vi.spyOn(spreadsheet, "appendSheet").mockResolvedValue();

    await runDailyReset("test-id");

    const dailyCall = appendMock.mock.calls.find(
      (call) =>
        Array.isArray(call[2]) &&
        (call[2] as string[][]).some((r) => r[3] === "基礎力トレーニング"),
    );
    expect(dailyCall).toBeUndefined();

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

  it("動的BigUp（rowIndex=0）は同パートの未完了行を探して完了する", async () => {
    // 子供の宿題に未来マストとして同パートが存在 → その行を完了（幽霊マスト防止）
    const homeworkRows = [
      HOMEWORK_HEADER,
      ["2099-12-31", "理科", "530-10", "確認問題", "20", "must", "未着手", "", ""],
    ];
    const textbookRows = [
      textbookHeader,
      ["530-10", "理科", "確認問題", "20", "must", "未着手", "2026-04-29"],
    ];
    const readMock = vi.spyOn(spreadsheet, "readSheet").mockImplementation(async (_id, range) => {
      if (String(range).startsWith("もらったテキスト")) return textbookRows;
      return homeworkRows;
    });
    const writeMock = vi.spyOn(spreadsheet, "writeSheet").mockResolvedValue();

    await completeTask("test-id", {
      rowIndex: 0,
      date: "2026-05-10",
      subject: "理科",
      textbookId: "530-10",
      partName: "確認問題",
      estimatedMinutes: 20,
      priority: "bigup",
      status: "未着手",
      note: "BIGUP(元normal)",
    });

    // 該当未完了行（2行目=rowIndex 2）が完了化される
    const homeworkWrite = writeMock.mock.calls.find((c) => String(c[1]).includes("子供の宿題!G2"));
    expect(homeworkWrite).toBeDefined();
    // もらったテキストも完了化される
    const textbookWrite = writeMock.mock.calls.find((c) =>
      String(c[1]).startsWith("もらったテキスト"),
    );
    expect(textbookWrite).toBeDefined();

    readMock.mockRestore();
    writeMock.mockRestore();
  });

  it("動的BigUp（rowIndex=0）で該当行が無ければもらったテキストのみ完了する", async () => {
    const homeworkRows = [HOMEWORK_HEADER]; // 子供の宿題に該当行なし
    const textbookRows = [
      textbookHeader,
      ["530-11", "理科", "発展問題", "20", "bonus", "未着手", "2026-04-29"],
    ];
    const readMock = vi.spyOn(spreadsheet, "readSheet").mockImplementation(async (_id, range) => {
      if (String(range).startsWith("もらったテキスト")) return textbookRows;
      return homeworkRows;
    });
    const writeMock = vi.spyOn(spreadsheet, "writeSheet").mockResolvedValue();

    await completeTask("test-id", {
      rowIndex: 0,
      date: "2026-05-10",
      subject: "理科",
      textbookId: "530-11",
      partName: "発展問題",
      estimatedMinutes: 20,
      priority: "bigup",
      status: "未着手",
      note: "BIGUP(元bonus)",
    });

    // 子供の宿題への書き込みは無い
    const homeworkWrite = writeMock.mock.calls.find((c) => String(c[1]).startsWith("子供の宿題"));
    expect(homeworkWrite).toBeUndefined();
    // もらったテキストのF列が完了化される
    const textbookWrite = writeMock.mock.calls.find((c) =>
      String(c[1]).startsWith("もらったテキスト"),
    );
    expect(textbookWrite).toBeDefined();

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

  it("優先度ごとにmust/normal/bonusへ振り分ける（bigupはシートから読まない）", async () => {
    const sheetData = [
      header,
      [dateFromToday(0), "算数", "510-05", "マスト課題", "15", "must", "未着手", "", ""],
      [dateFromToday(0), "理科", "510-06", "普通課題", "10", "normal", "未着手", "", ""],
      [dateFromToday(0), "社会", "510-07", "努力課題", "10", "bonus", "未着手", "", ""],
      // 旧データの bigup 行は無視される（動的ビューで扱うため）
      [dateFromToday(0), "国語", "510-08", "旧BIGUP行", "10", "bigup", "未着手", "", ""],
    ];

    const readMock = vi.spyOn(spreadsheet, "readSheet").mockResolvedValue(sheetData);

    const result = await getWeekHomework("test-id");

    expect(result[0].must[0].partName).toBe("マスト課題");
    expect(result[0].normal[0].partName).toBe("普通課題");
    expect(result[0].bonus[0].partName).toBe("努力課題");
    expect(result[0].bigup).toHaveLength(0);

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

describe("formatTaskName", () => {
  it("テキスト番号付きで統一表示する", () => {
    const task = makeTask({ subject: "理科", partName: "デイリーステップ", textbookId: "530-05" });
    expect(formatTaskName(task)).toBe("理科 デイリーステップ [530-05]");
  });

  it("テキスト番号がない毎日タスクは番号を省略する", () => {
    const task = makeTask({ subject: "算数", partName: "基礎力トレーニング", textbookId: "" });
    expect(formatTaskName(task)).toBe("算数 基礎力トレーニング");
  });
});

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
    // マストは個別に列挙される（タスク名はテキスト番号付き）
    expect(text).toContain("算数 確認問題 [510-05] (15分)");
    expect(text).toContain("理科 デイリーステップ [510-05] (10分)");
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

    expect(text).toContain("✅ 算数 確認問題 [510-05] ── DONE");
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
