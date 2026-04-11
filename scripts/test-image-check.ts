/**
 * 画像チェックパイプライン + analyzeHomework のテストスクリプト
 *
 * Usage:
 *   npx tsx scripts/test-image-check.ts                    # 全テストケース実行
 *   npx tsx scripts/test-image-check.ts --case 0           # 特定ケースのみ
 *   npx tsx scripts/test-image-check.ts --image path.jpg --text "算数終わった" --tasks "算数: 基礎力トレーニング"
 */

import { readFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { GeminiAnalyzer } from "../src/ai/gemini.js";
import { ContentMatchCheck } from "../src/ai/checks/content-match.js";
import { ImageCheckPipeline } from "../src/ai/image-check.js";
import type { ImageInput } from "../src/ai/interface.js";

// ---- テストケース定義 ----

interface TestCase {
  /** テスト名 */
  label: string;
  /** 画像ファイル（data/images/... からの相対 or 絶対パス） */
  image: string;
  /** 子供のチャットテキスト */
  text: string;
  /** 対象タスクリスト */
  tasks: string[];
  /** 期待: 関連性チェックが通るか */
  expectRelevant?: boolean;
}

const IMAGE_DIR = join(process.cwd(), "data", "images", "1143036315147980800");

const TEST_CASES: TestCase[] = [
  // ---- 一致するはずのケース ----
  {
    label: "基礎トレ写真 + 基礎トレテキスト",
    image: "1492034890198421605_0.jpg", // 「基礎取れ終わった」
    text: "基礎取れ終わった",
    tasks: ["算数: 基礎力トレーニング"],
    expectRelevant: true,
  },
  {
    label: "理科写真 + 理科テキスト",
    image: "1491738677875970148_0.jpg", // 「社会なかったから、理科分やった」
    text: "理科やった",
    tasks: ["理科: 確認問題", "理科: ポイントチェック", "理科: デイリーステップ"],
    expectRelevant: true,
  },
  {
    label: "国語写真 + 国語テキスト",
    image: "1491431089108160604_0.jpg", // 「国語オワタ」
    text: "国語オワタ",
    tasks: ["国語: 漢字の学習", "国語: 言葉ナビ"],
    expectRelevant: true,
  },
  {
    label: "社会写真 + 社会テキスト",
    image: "1491430855917310103_0.jpg", // 「社会終わった」
    text: "社会終わった",
    tasks: ["社会: デイリーステップ", "社会: 授業の確認問題・基礎編"],
    expectRelevant: true,
  },
  // ---- 不一致のケース ----
  {
    label: "理科写真 + 算数テキスト（ミスマッチ）",
    image: "1490700968952856718_0.jpg", // 「理科終わった」
    text: "算数終わった",
    tasks: ["算数: デイリーサポート確認編A", "算数: 基礎力トレーニング"],
    expectRelevant: false,
  },
  {
    label: "漢字写真 + 理科テキスト（ミスマッチ）",
    image: "1490354630104711218_0.jpg", // 「漢字終わった」
    text: "理科終わった",
    tasks: ["理科: 確認問題", "理科: デイリーステップ"],
    expectRelevant: false,
  },
];

// ---- CLI引数パース ----

const args = process.argv.slice(2);
function getArg(name: string): string | undefined {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 ? args[idx + 1] : undefined;
}

function loadImage(path: string): ImageInput {
  const fullPath = path.startsWith("/") ? path : join(IMAGE_DIR, path);
  const data = readFileSync(fullPath).toString("base64");
  const ext = extname(fullPath).slice(1).toLowerCase();
  const mimeType = ext === "png" ? "image/png" : "image/jpeg";
  return { type: "base64", data, mimeType };
}

// ---- 実行 ----

async function runCase(analyzer: GeminiAnalyzer, tc: TestCase, index: number) {
  console.log(`\n${"=".repeat(60)}`);
  console.log(`[Case ${index}] ${tc.label}`);
  console.log(`  画像: ${basename(tc.image)}`);
  console.log(`  テキスト: 「${tc.text}」`);
  console.log(`  タスク: ${tc.tasks.join(", ")}`);
  if (tc.expectRelevant !== undefined) {
    console.log(`  期待: ${tc.expectRelevant ? "✅ 関連あり" : "❌ 関連なし"}`);
  }
  console.log("-".repeat(60));

  const image = loadImage(tc.image);

  // 1. 画像チェックパイプライン
  const pipeline = new ImageCheckPipeline().add(new ContentMatchCheck(analyzer));
  const checkReport = await pipeline.run([image], {
    claimedText: tc.text,
    expectedTasks: tc.tasks,
  });

  for (const r of checkReport.results) {
    const icon = r.passed ? "✅" : "❌";
    console.log(`  [${r.checkName}] ${icon} ${r.reason ?? ""}`);
  }

  // 期待値との比較
  if (tc.expectRelevant !== undefined) {
    const match = checkReport.allPassed === tc.expectRelevant;
    console.log(`  → 期待値${match ? "一致 ✅" : "不一致 ⚠️"}`);
  }

  // 2. analyzeHomework
  const taskNames = tc.tasks.map((t) => t.split(": ").pop() ?? t);
  const taskListForPrompt = taskNames.map((t) => `- ${t}`).join("\n");
  const analysis = await analyzer.analyzeHomework(
    [image],
    `この写真は子供の宿題です。\n\n以下のタスクが完了しているか、写真を見て判定してください:\n${taskListForPrompt}\n\ncompletedはタスクが実際に取り組まれている証拠が写真に写っている場合のみtrueにしてください。`,
  );

  console.log("  [analyzeHomework]");
  for (const task of analysis.tasks) {
    const status = task.completed ? "完了" : "未完了";
    const marks = [
      task.hasErrorMark ? "❌マークあり" : null,
      task.suspectedCopying ? "丸写し疑惑" : null,
    ]
      .filter(Boolean)
      .join(", ");
    console.log(`    ${task.partName}: ${status}${marks ? ` (${marks})` : ""}`);
  }
  if (analysis.tasks.length === 0) {
    console.log("    (マッチするタスクなし)");
  }

  // コスト表示
  const usage = analyzer.getUsage();
  console.log(
    `  💰 累計: input=${usage.inputTokens} output=${usage.outputTokens} ($${usage.estimatedCostUsd.toFixed(4)})`,
  );
}

async function main() {
  const analyzer = new GeminiAnalyzer();

  // 単発モード
  const singleImage = getArg("image");
  if (singleImage) {
    const text = getArg("text") ?? "";
    const tasks = (getArg("tasks") ?? "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    if (!text || tasks.length === 0) {
      console.error("--image, --text, --tasks を全て指定してください");
      process.exit(1);
    }
    await runCase(analyzer, { label: "手動テスト", image: singleImage, text, tasks }, 0);
    return;
  }

  // ケース指定 or 全件
  const caseIdx = getArg("case");
  const cases = caseIdx !== undefined ? [TEST_CASES[Number(caseIdx)]] : TEST_CASES;
  const startIdx = caseIdx !== undefined ? Number(caseIdx) : 0;

  for (let i = 0; i < cases.length; i++) {
    await runCase(analyzer, cases[i], startIdx + i);
  }

  console.log(`\n${"=".repeat(60)}`);
  const usage = analyzer.getUsage();
  console.log(
    `合計: ${cases.length} ケース | input=${usage.inputTokens} output=${usage.outputTokens} | $${usage.estimatedCostUsd.toFixed(4)}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
