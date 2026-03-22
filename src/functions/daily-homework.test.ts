import { describe, expect, it } from "vite-plus/test";
import {
  type DailyHomework,
  type HomeworkTask,
  findTaskByPartName,
  findTasksBySubject,
  formatMorningMessage,
  formatProgressMessage,
} from "./daily-homework.js";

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
