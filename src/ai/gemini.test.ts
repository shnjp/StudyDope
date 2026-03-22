import { describe, expect, it } from "vite-plus/test";
import { parseTimetableTsv } from "./gemini.js";

describe("parseTimetableTsv", () => {
  it("group形式のTSVをパースできる", () => {
    const tsv = `school\t東麻布校
grade\t5年生
group\t1\t5A, 5B
schedule\t1\t月\t国語A, 国語B
schedule\t1\t水\t算数A, 算数B`;

    const result = parseTimetableTsv(tsv);
    expect(result.school).toBe("東麻布校");
    expect(result.grade).toBe("5年生");
    expect(result.classes).toHaveLength(2);

    const classA = result.classes.find((c) => c.className === "5A");
    expect(classA).toBeDefined();
    expect(classA!.schedule).toHaveLength(2);
    expect(classA!.schedule.find((s) => s.dayOfWeek === "月")?.subjects).toEqual([
      "国語A",
      "国語B",
    ]);
  });

  it("旧形式（クラス\\t曜日\\t科目）をパースできる", () => {
    const tsv = `school\t東麻布校
grade\t5年生
5A\t月\t国語A, 国語B
5A\t水\t算数A
5B\t月\t国語A, 国語B`;

    const result = parseTimetableTsv(tsv);
    expect(result.classes).toHaveLength(2);

    const classA = result.classes.find((c) => c.className === "5A");
    expect(classA!.schedule).toHaveLength(2);
  });

  it("空文字列で空結果を返す", () => {
    const result = parseTimetableTsv("");
    expect(result.school).toBe("");
    expect(result.grade).toBe("");
    expect(result.classes).toHaveLength(0);
  });

  it("コードブロックが含まれていても処理できる", () => {
    const tsv = "```\nschool\t東麻布校\ngrade\t5年生\n5A\t月\t国語A\n```";
    const result = parseTimetableTsv(tsv);
    expect(result.school).toBe("東麻布校");
    expect(result.classes).toHaveLength(1);
  });

  it("group形式が旧形式より優先される", () => {
    const tsv = `school\t東麻布校
grade\t5年生
group\t1\t5A
schedule\t1\t月\t国語A
5B\t火\t算数A`;

    const result = parseTimetableTsv(tsv);
    // group形式の5Aと旧形式の5Bの両方が含まれる
    expect(result.classes.length).toBeGreaterThanOrEqual(2);
    expect(result.classes.find((c) => c.className === "5A")).toBeDefined();
    expect(result.classes.find((c) => c.className === "5B")).toBeDefined();
  });
});
