import { describe, expect, it } from "vite-plus/test";
import type { HomeworkTask } from "./daily-homework.js";
import { matchTasksByName } from "./match-tasks.js";

function makeTask(
  overrides: Partial<HomeworkTask> & { subject: string; partName: string },
): HomeworkTask {
  return {
    rowIndex: 2,
    date: "2026-05-09",
    textbookId: "",
    estimatedMinutes: 15,
    priority: "must",
    status: "未着手",
    ...overrides,
  };
}

describe("matchTasksByName", () => {
  it("「科目: partName」形式の完全一致を採用する", () => {
    const candidates = [
      makeTask({ subject: "国語", partName: "デイリーチェック" }),
      makeTask({ subject: "社会", partName: "デイリーチェック" }),
    ];
    const result = matchTasksByName(["社会: デイリーチェック"], candidates);
    expect(result).toEqual([candidates[1]]);
  });

  it("【回帰】同名partNameが複数科目に存在しても、別科目のタスクに誤マッチしない", () => {
    // 配列の順序で「国語」が先にあっても、「社会: デイリーチェック」を要求したら社会だけ返る
    const candidates = [
      makeTask({ subject: "国語", partName: "デイリーチェック" }),
      makeTask({ subject: "算数", partName: "デイリーチェック" }),
      makeTask({ subject: "社会", partName: "デイリーチェック" }),
    ];
    const result = matchTasksByName(["社会: デイリーチェック"], candidates);
    expect(result).toHaveLength(1);
    expect(result[0].subject).toBe("社会");
  });

  it("partNameだけの短縮形は、候補が1つだけのときに採用する", () => {
    const candidates = [
      makeTask({ subject: "算数", partName: "基礎力トレーニング" }),
      makeTask({ subject: "国語", partName: "漢字の学習" }),
    ];
    const result = matchTasksByName(["基礎力トレーニング"], candidates);
    expect(result).toEqual([candidates[0]]);
  });

  it("【回帰】partNameだけの短縮形は、候補が複数あれば採用しない（曖昧マッチ禁止）", () => {
    const candidates = [
      makeTask({ subject: "国語", partName: "デイリーチェック" }),
      makeTask({ subject: "社会", partName: "デイリーチェック" }),
    ];
    // 科目が特定できないので何も返さない（呼び出し側でsubjectフォールバックに進む）
    const result = matchTasksByName(["デイリーチェック"], candidates);
    expect(result).toEqual([]);
  });

  it("複数のtaskNameを順に処理できる", () => {
    const candidates = [
      makeTask({ subject: "算数", partName: "基礎力トレーニング" }),
      makeTask({ subject: "国語", partName: "漢字の学習" }),
      makeTask({ subject: "社会", partName: "デイリーステップ" }),
    ];
    const result = matchTasksByName(
      ["算数: 基礎力トレーニング", "社会: デイリーステップ"],
      candidates,
    );
    expect(result).toEqual([candidates[0], candidates[2]]);
  });

  it("同じタスクを重複追加しない", () => {
    const candidates = [makeTask({ subject: "算数", partName: "基礎力トレーニング" })];
    const result = matchTasksByName(["算数: 基礎力トレーニング", "基礎力トレーニング"], candidates);
    expect(result).toHaveLength(1);
  });

  it("マッチしないtaskNameは無視する", () => {
    const candidates = [makeTask({ subject: "算数", partName: "基礎力トレーニング" })];
    const result = matchTasksByName(["国語: 漢字の学習"], candidates);
    expect(result).toEqual([]);
  });

  it("空入力は空配列を返す", () => {
    const candidates = [makeTask({ subject: "算数", partName: "基礎力トレーニング" })];
    expect(matchTasksByName([], candidates)).toEqual([]);
    expect(matchTasksByName(["算数: 基礎力トレーニング"], [])).toEqual([]);
  });

  it("【回帰】endsWithによる誤マッチをしない（社会:デイリーチェックを要求した時に partName=デイリーチェックの国語タスクに引っかからない）", () => {
    // バグ再現シナリオ:
    // - 子供が「社会のデイリーチェック」の写真を送る
    // - parseHomeworkReportが ["社会: デイリーチェック"] を返す
    // - 旧実装では `taskName.endsWith(t.partName)` のフォールバックにより、
    //   配列順で先頭の「国語: デイリーチェック」(partName="デイリーチェック") が誤マッチしていた
    const remaining = [
      makeTask({ subject: "国語", partName: "デイリーチェック" }), // 配列で先に並ぶ国語
      makeTask({ subject: "理科", partName: "デイリーステップ" }),
      makeTask({ subject: "社会", partName: "デイリーチェック" }),
      makeTask({ subject: "社会", partName: "デイリーステップ" }),
    ];
    const result = matchTasksByName(["社会: デイリーチェック"], remaining);
    expect(result).toHaveLength(1);
    expect(result[0].subject).toBe("社会");
    expect(result[0].partName).toBe("デイリーチェック");
  });
});
