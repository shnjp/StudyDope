import type { HomeworkTask } from "./daily-homework.js";

/**
 * AIが返したタスク名リスト（"科目: partName" 形式が想定）と、
 * 候補タスクのリストから、対応するHomeworkTaskを抽出する。
 *
 * 同じpartName（例: "デイリーチェック"）が複数科目にまたがって存在しうるため、
 * 厳格な完全一致のみを採用する。曖昧な部分一致（endsWith等）は使わない。
 *
 * 優先順位:
 *   1. "${subject}: ${partName}" === taskName （完全形）
 *   2. partName === taskName （短縮形フォールバック。同名候補が1つだけのときのみ採用）
 */
export function matchTasksByName(taskNames: string[], candidates: HomeworkTask[]): HomeworkTask[] {
  const matched: HomeworkTask[] = [];
  for (const taskName of taskNames) {
    const fullMatch = candidates.find((t) => `${t.subject}: ${t.partName}` === taskName);
    if (fullMatch) {
      if (!matched.includes(fullMatch)) matched.push(fullMatch);
      continue;
    }
    const partMatches = candidates.filter((t) => t.partName === taskName);
    if (partMatches.length === 1) {
      const only = partMatches[0];
      if (!matched.includes(only)) matched.push(only);
    }
    // partMatchesが複数 → 科目が特定できないので採用しない（曖昧マッチは禁止）
  }
  return matched;
}
