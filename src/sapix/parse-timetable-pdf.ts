import { readFileSync } from "node:fs";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { SapixTimetable } from "../ai/interface.js";

interface TextItem {
  x: number;
  y: number;
  str: string;
}

/** 全角英数字→半角に変換（国語Ａ→国語A、６Ｃ→6C など） */
function toHalfWidth(str: string): string {
  return str
    .replace(/[Ａ-Ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[ａ-ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

/**
 * SAPIX 時間割 PDF をテキスト座標と罫線情報から解析する。
 *
 * gemini-3-flash-preview でも正確に読み取れることは確認済みだが、
 * 決定論的パーサーを実装したのでこちらを使用する。
 * （AIは temperature=0 でも vision タスクで非決定論的になりうるため）
 */
export async function parseSapixTimetablePdf(pdfPath: string): Promise<SapixTimetable> {
  const data = new Uint8Array(readFileSync(pdfPath));
  const doc = await pdfjs.getDocument({ data }).promise;
  const page = await doc.getPage(1);

  // ---- テキスト取得 ----
  const content = await page.getTextContent();
  const items: TextItem[] = content.items
    .filter(
      (item): item is Extract<typeof item, { str: string }> => "str" in item && !!item.str.trim(),
    )
    .map((item) => ({
      x: Math.round((item as { transform: number[] }).transform[4]),
      y: Math.round((item as { transform: number[] }).transform[5]),
      str: item.str.trim(),
    }));

  // ---- 太い水平罫線（lineWidth≥1）を抽出してブロック境界とする ----
  const ops = await page.getOperatorList();
  const OPS = pdfjs.OPS;
  let curLineWidth = 1;
  const thickHLines = new Set<number>();

  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i];
    const args = ops.argsArray[i];
    if (fn === OPS.setLineWidth) {
      curLineWidth = args[0] as number;
    } else if (fn === OPS.constructPath && curLineWidth >= 0.9) {
      const segs = args[1] as Float32Array[];
      for (const seg of segs) {
        let ci = 0;
        let curX = 0,
          curY = 0,
          startX = 0,
          startY = 0;
        while (ci < seg.length) {
          const cmd = seg[ci++];
          if (cmd === 0) {
            startX = curX = seg[ci++];
            startY = curY = seg[ci++];
          } else if (cmd === 1) {
            const nx = seg[ci++];
            const ny = seg[ci++];
            if (Math.abs(ny - curY) < 1 && Math.abs(nx - curX) > 50) {
              thickHLines.add(Math.round((curY + ny) / 2));
            }
            curX = nx;
            curY = ny;
          } else if (cmd === 4) {
            if (Math.abs(startY - curY) < 1 && Math.abs(startX - curX) > 50) {
              thickHLines.add(Math.round((curY + startY) / 2));
            }
            curX = startX;
            curY = startY;
          } else {
            ci += 4; // curveTo 等をスキップ
          }
        }
      }
    }
  }

  // ブロック境界を降順（上→下）にソート
  const boundaries = [...thickHLines].sort((a, b) => b - a);

  // ---- 曜日ヘッダー行を特定 ----
  const dayChars = ["月", "火", "水", "木", "金", "土", "日"];
  const dayItems = items.filter((it) => dayChars.includes(it.str));
  // ヘッダー行のY座標（最初の曜日アイテムを基準）
  const headerY = dayItems[0]?.y ?? 0;
  const dayHeaders = dayItems
    .filter((it) => Math.abs(it.y - headerY) <= 5)
    .map((it) => ({ day: it.str, x: it.x }));

  // ---- タイトル行から校舎名・学年を取得（全アイテムからパターンマッチ） ----
  let school = "";
  let grade = "";
  for (const it of items) {
    const s = toHalfWidth(it.str);
    if (!school && s.includes("校") && !s.includes("授業") && !s.includes("志望")) school = s;
    if (!grade && (s.match(/年生/) || s.match(/[4-6～〜].+年/))) grade = s;
  }

  // ---- 科目の X 座標から曜日を決定 ----
  function assignDay(subjectX: number): string {
    let closest = dayHeaders[0];
    let minDist = Infinity;
    for (const h of dayHeaders) {
      const d = Math.abs(subjectX - h.x);
      if (d < minDist) {
        minDist = d;
        closest = h;
      }
    }
    return closest?.day ?? "";
  }

  // ---- クラスラベルの X 座標（固定位置） ----
  // クラス名は "６Ｃ" "５Ａ" "４α" のような形式で左端付近に現れる
  const classLabelX = items
    .filter((it) => toHalfWidth(it.str).match(/^[4-6][A-Dα]$/))
    .map((it) => it.x);
  const classX =
    classLabelX.length > 0
      ? Math.round(classLabelX.reduce((a, b) => a + b) / classLabelX.length)
      : 129;

  // ---- ブロックごとにクラスと科目を集計 ----
  const classMap = new Map<string, Map<string, string[]>>();

  // 科目テキストのパターン
  const subjectPattern = /^(国語|算数|理科|社会)[AB]?$/;

  for (let bi = 0; bi < boundaries.length - 1; bi++) {
    const topY = boundaries[bi];
    const bottomY = boundaries[bi + 1];

    // このブロック内のクラスラベル
    const blockClasses = items
      .filter(
        (it) =>
          it.y > bottomY &&
          it.y < topY &&
          Math.abs(it.x - classX) <= 25 &&
          toHalfWidth(it.str).match(/^[4-6][A-Dα]$/),
      )
      .map((it) => toHalfWidth(it.str));

    if (blockClasses.length === 0) continue;

    // このブロック内の科目
    const blockSubjects = items.filter(
      (it) =>
        it.y > bottomY &&
        it.y < topY &&
        it.x > classX + 50 &&
        toHalfWidth(it.str).match(subjectPattern),
    );

    // 曜日別に科目をまとめる（重複除去）
    const daySubjectsMap = new Map<string, Set<string>>();
    for (const subject of blockSubjects) {
      const day = assignDay(subject.x);
      if (!day) continue;
      if (!daySubjectsMap.has(day)) daySubjectsMap.set(day, new Set());
      daySubjectsMap.get(day)!.add(toHalfWidth(subject.str));
    }

    // ブロック内全クラスに同じ科目セットを割り当て
    for (const className of blockClasses) {
      classMap.set(
        className,
        new Map([...daySubjectsMap].map(([day, subjects]) => [day, [...subjects]])),
      );
    }
  }

  const DAY_ORDER = ["月", "火", "水", "木", "金", "土", "日"];
  const classes = [...classMap.entries()].map(([className, days]) => ({
    className,
    schedule: [...days.entries()]
      .sort(([a], [b]) => DAY_ORDER.indexOf(a) - DAY_ORDER.indexOf(b))
      .map(([dayOfWeek, subjects]) => ({ dayOfWeek, subjects })),
  }));

  return { school, grade, classes };
}
