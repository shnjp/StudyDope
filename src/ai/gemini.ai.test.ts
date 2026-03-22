import { describe, expect, it } from "vite-plus/test";
import { GeminiAnalyzer } from "./gemini.js";

/**
 * AI統合テスト — Gemini APIを実際に叩く
 * 実行: vp test run --project ai
 * GEMINI_API_KEY が必要
 */

describe("parseHomeworkReport", () => {
  const analyzer = new GeminiAnalyzer();
  const remainingTasks = [
    "理科: デイリーステップ",
    "理科: 確認問題",
    "理科: ポイントチェック",
    "社会: デイリーステップ",
    "社会: 授業の確認問題・基礎編",
    "算数: 総合問題①",
    "算数: 基礎力トレーニング",
    "国語: 漢字の学習",
  ];

  it("ひらがなの科目名を理解する", async () => {
    const result = await analyzer.parseHomeworkReport("さんすうおわった", remainingTasks);
    expect(result.subject).toBe("算数");
    expect(result.unclear).toBe(false);
    expect(result.matchedTasks.length).toBeGreaterThan(0);
  });

  it("特定のタスク名を指定できる", async () => {
    const result = await analyzer.parseHomeworkReport(
      "理科のデイリーステップだけやった",
      remainingTasks,
    );
    expect(result.subject).toBe("理科");
    expect(result.unclear).toBe(false);
    // デイリーステップだけがマッチし、確認問題等は含まれない
    expect(result.matchedTasks.some((t) => t.includes("デイリーステップ"))).toBe(true);
    expect(result.matchedTasks.some((t) => t.includes("確認問題"))).toBe(false);
  });

  it("曖昧なメッセージはunclear=trueを返す", async () => {
    const result = await analyzer.parseHomeworkReport("おわった", remainingTasks);
    expect(result.unclear).toBe(true);
  });

  it("全部やったは全タスクをマッチする", async () => {
    const result = await analyzer.parseHomeworkReport("全部やった", remainingTasks);
    expect(result.unclear).toBe(false);
    expect(result.matchedTasks.length).toBe(remainingTasks.length);
  });
});

describe("generateCharacterResponse", () => {
  const analyzer = new GeminiAnalyzer();

  it("ドープ師匠のキャラクターで応答を生成する", async () => {
    const result = await analyzer.generateCharacterResponse(
      "子供が算数の宿題を完了した。マスト進捗: 3/5。",
    );
    expect(result.message).toBeTruthy();
    expect(result.message.length).toBeGreaterThan(0);
  });
});
