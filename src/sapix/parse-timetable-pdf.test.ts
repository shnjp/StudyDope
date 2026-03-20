import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { parseSapixTimetablePdf } from "./parse-timetable-pdf.js";

const FIXTURE_PDF = join(import.meta.dirname, "fixtures/sapix-timetable.pdf");

describe("parseSapixTimetablePdf", () => {
  it("校舎名と学年を取得する", async () => {
    const result = await parseSapixTimetablePdf(FIXTURE_PDF);
    expect(result.school).toBe("東麻布校");
    expect(result.grade).toContain("年");
  });

  it("全クラスを取得する", async () => {
    const result = await parseSapixTimetablePdf(FIXTURE_PDF);
    const classNames = result.classes.map((c) => c.className).sort();
    expect(classNames).toEqual(
      ["4A", "4B", "4C", "4D", "4α", "5A", "5B", "5C", "6A", "6B", "6C"].sort(),
    );
  });

  describe("6年生", () => {
    it("6A・6B・6C は同じ時間割（同一ブロック）", async () => {
      const result = await parseSapixTimetablePdf(FIXTURE_PDF);
      const get = (name: string) => result.classes.find((c) => c.className === name)!;
      const scheduleOf = (name: string) =>
        Object.fromEntries(get(name).schedule.map((s) => [s.dayOfWeek, s.subjects.slice().sort()]));

      expect(scheduleOf("6A")).toEqual(scheduleOf("6B"));
      expect(scheduleOf("6A")).toEqual(scheduleOf("6C"));
    });

    it("6年生は火・木のみ授業がある", async () => {
      const result = await parseSapixTimetablePdf(FIXTURE_PDF);
      const cls = result.classes.find((c) => c.className === "6A")!;
      const days = cls.schedule.map((s) => s.dayOfWeek).sort();
      expect(days).toEqual(["木", "火"]);
    });

    it("火曜は国語A・国語B・理科", async () => {
      const result = await parseSapixTimetablePdf(FIXTURE_PDF);
      const cls = result.classes.find((c) => c.className === "6A")!;
      const tue = cls.schedule.find((s) => s.dayOfWeek === "火")!;
      expect(tue.subjects.sort()).toEqual(["国語A", "国語B", "理科"]);
    });

    it("木曜は算数A・算数B・社会", async () => {
      const result = await parseSapixTimetablePdf(FIXTURE_PDF);
      const cls = result.classes.find((c) => c.className === "6B")!;
      const thu = cls.schedule.find((s) => s.dayOfWeek === "木")!;
      expect(thu.subjects.sort()).toEqual(["社会", "算数A", "算数B"]);
    });
  });

  describe("5年生", () => {
    it("5C・5B は同じ時間割（同一ブロック）", async () => {
      const result = await parseSapixTimetablePdf(FIXTURE_PDF);
      const scheduleOf = (name: string) => {
        const cls = result.classes.find((c) => c.className === name)!;
        return Object.fromEntries(
          cls.schedule.map((s) => [s.dayOfWeek, s.subjects.slice().sort()]),
        );
      };
      expect(scheduleOf("5C")).toEqual(scheduleOf("5B"));
    });

    it("5A は 5B・5C とは別ブロック", async () => {
      const result = await parseSapixTimetablePdf(FIXTURE_PDF);
      const scheduleOf = (name: string) => {
        const cls = result.classes.find((c) => c.className === name)!;
        return Object.fromEntries(
          cls.schedule.map((s) => [s.dayOfWeek, s.subjects.slice().sort()]),
        );
      };
      expect(scheduleOf("5A")).not.toEqual(scheduleOf("5B"));
    });

    it("5B は月・水・金のみ授業がある", async () => {
      const result = await parseSapixTimetablePdf(FIXTURE_PDF);
      const cls = result.classes.find((c) => c.className === "5B")!;
      const days = cls.schedule.map((s) => s.dayOfWeek).sort();
      expect(days).toEqual(["月", "水", "金"]);
    });

    it("5B 月曜は国語A・国語B", async () => {
      const result = await parseSapixTimetablePdf(FIXTURE_PDF);
      const cls = result.classes.find((c) => c.className === "5B")!;
      const mon = cls.schedule.find((s) => s.dayOfWeek === "月")!;
      expect(mon.subjects.sort()).toEqual(["国語A", "国語B"]);
    });

    it("5A 金曜は理科・社会（木曜ではない）", async () => {
      const result = await parseSapixTimetablePdf(FIXTURE_PDF);
      const cls = result.classes.find((c) => c.className === "5A")!;
      const days = cls.schedule.map((s) => s.dayOfWeek);
      expect(days).not.toContain("木");
      const fri = cls.schedule.find((s) => s.dayOfWeek === "金")!;
      expect(fri.subjects.sort()).toEqual(["理科", "社会"]);
    });
  });

  describe("4年生", () => {
    it("4α・4D・4C は同じ時間割（同一ブロック）", async () => {
      const result = await parseSapixTimetablePdf(FIXTURE_PDF);
      const scheduleOf = (name: string) => {
        const cls = result.classes.find((c) => c.className === name)!;
        return Object.fromEntries(
          cls.schedule.map((s) => [s.dayOfWeek, s.subjects.slice().sort()]),
        );
      };
      expect(scheduleOf("4α")).toEqual(scheduleOf("4D"));
      expect(scheduleOf("4D")).toEqual(scheduleOf("4C"));
    });

    it("4B・4A は同じ時間割（同一ブロック）", async () => {
      const result = await parseSapixTimetablePdf(FIXTURE_PDF);
      const scheduleOf = (name: string) => {
        const cls = result.classes.find((c) => c.className === name)!;
        return Object.fromEntries(
          cls.schedule.map((s) => [s.dayOfWeek, s.subjects.slice().sort()]),
        );
      };
      expect(scheduleOf("4B")).toEqual(scheduleOf("4A"));
    });

    it("4α・4D・4C と 4B・4A は別ブロック", async () => {
      const result = await parseSapixTimetablePdf(FIXTURE_PDF);
      const scheduleOf = (name: string) => {
        const cls = result.classes.find((c) => c.className === name)!;
        return Object.fromEntries(
          cls.schedule.map((s) => [s.dayOfWeek, s.subjects.slice().sort()]),
        );
      };
      expect(scheduleOf("4α")).not.toEqual(scheduleOf("4B"));
    });
  });
});
