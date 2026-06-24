import { readCalendar, readDayTypePoints } from "./scheduler.js";
import { appendSheet, readSheet } from "./spreadsheet.js";

const REWARD_SHEET = "褒美ポイント";
const SETTINGS_SHEET = "設定";
/** 設定シート「# ご褒美ポイント」セクションの読み取り範囲（条件→ポイントの2列） */
const REWARD_POINTS_RANGE = "A26:B40";

export type RewardEntry = {
  datetime: string;
  type: string;
  points: number;
  balance: number;
  note: string;
};

/**
 * ご褒美ポイント設定（設定シートの「# ご褒美ポイント」セクション）を読む。
 * @returns 条件名→ポイントの Map（ポイント0または空欄は無効扱い）
 */
export async function readRewardSettings(spreadsheetId: string): Promise<Map<string, number>> {
  const rows = await readSheet(spreadsheetId, `${SETTINGS_SHEET}!${REWARD_POINTS_RANGE}`);
  const map = new Map<string, number>();
  for (const row of rows) {
    const condition = row[0];
    const points = Number.parseInt(row[1], 10);
    if (condition && Number.isFinite(points)) {
      map.set(condition, points);
    }
  }
  return map;
}

/** 当日の日程タイプを年間スケジュールから取得（見つからなければ「平日」） */
async function getTodayDayType(spreadsheetId: string): Promise<string> {
  const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Tokyo" }));
  const todayStr = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, "0")}/${String(now.getDate()).padStart(2, "0")}`;
  const calendar = await readCalendar(spreadsheetId);
  return calendar.find((d) => d.date === todayStr)?.dayType ?? "平日";
}

/** 現在の残高を取得（最後の行のD列） */
export async function getBalance(spreadsheetId: string): Promise<number> {
  const rows = await readSheet(spreadsheetId, `${REWARD_SHEET}!A:E`);
  if (rows.length <= 1) return 0; // ヘッダーのみ
  const lastRow = rows[rows.length - 1];
  return Number.parseInt(lastRow[3], 10) || 0;
}

/** ポイント履歴を取得 */
export async function getRewardHistory(spreadsheetId: string, limit = 10): Promise<RewardEntry[]> {
  const rows = await readSheet(spreadsheetId, `${REWARD_SHEET}!A:E`);
  return rows
    .slice(1)
    .filter((r) => r[0])
    .map((r) => ({
      datetime: r[0],
      type: r[1] ?? "",
      points: Number.parseInt(r[2], 10) || 0,
      balance: Number.parseInt(r[3], 10) || 0,
      note: r[4] ?? "",
    }))
    .slice(-limit);
}

/** ポイントを付与して履歴に記録 */
export async function grantPoints(
  spreadsheetId: string,
  type: string,
  points: number,
  note: string,
): Promise<{ newBalance: number }> {
  const currentBalance = await getBalance(spreadsheetId);
  const newBalance = currentBalance + points;
  const now = new Date().toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" });

  await appendSheet(spreadsheetId, `${REWARD_SHEET}!A:E`, [
    [now, type, String(points), String(newBalance), note],
  ]);

  return { newBalance };
}

/**
 * タスク完了時のポイント付与判定
 * @returns 付与されたポイント情報（付与なしなら null）
 */
export async function processRewardForCompletion(
  spreadsheetId: string,
  completedPriority: "must" | "normal" | "bonus" | "bigup",
  allMustCompleted: boolean,
  subject: string,
  partName: string,
  /** BIGUP元の優先度（備考から抽出） */
  originalPriority?: "normal" | "bonus",
  /** 今回のバッチで完了したnormalタスクの累計数（3件ボーナス判定用） */
  normalCompletedCount?: number,
  /** マスト進捗（半分完了判定用）: done=現在の完了数, prevDone=今回の完了前の完了数, total=総数 */
  mustProgress?: { done: number; prevDone: number; total: number },
  /** 今回のバッチで完了した繰越マストの件数 */
  carryOverMustCount?: number,
  /** 全タスク（must+normal+bonus+bigup）が完了したか */
  allTasksCompleted?: boolean,
): Promise<{ points: number; type: string; newBalance: number }[]> {
  const settings = await readRewardSettings(spreadsheetId);
  const dayType = await getTodayDayType(spreadsheetId);
  const isHoliday = dayType === "休日";
  const rewards: { points: number; type: string; newBalance: number }[] = [];

  // 有効な（>0）ポイントを取得するヘルパー
  const getPoints = (condition: string): number => {
    const pts = settings.get(condition);
    return pts && pts > 0 ? pts : 0;
  };

  // マスト半分完了ボーナス（休日のみ: 半分到達時に1バッチ目を付与）
  if (mustProgress && !allMustCompleted && isHoliday && mustProgress.total > 0) {
    const halfThreshold = Math.ceil(mustProgress.total / 2);
    // 今回の完了で半分ラインを跨いだ場合のみ付与
    if (mustProgress.prevDone < halfThreshold && mustProgress.done >= halfThreshold) {
      const points = getPoints("マスト半分完了");
      if (points > 0) {
        const result = await grantPoints(
          spreadsheetId,
          "マスト半分完了",
          points,
          "今日のマスト半分完了",
        );
        rewards.push({ points, type: "マスト半分完了", newBalance: result.newBalance });
      }
    }
  }

  // マスト全完了ボーナス（日程タイプごとのポイントを付与）
  if (allMustCompleted) {
    const dayTypePoints = await readDayTypePoints(spreadsheetId);
    const points = dayTypePoints.get(dayType) ?? dayTypePoints.get("平日") ?? 0;
    if (points > 0) {
      const result = await grantPoints(spreadsheetId, "マスト全完了", points, "今日のマスト全完了");
      rewards.push({ points, type: "マスト全完了", newBalance: result.newBalance });
    }
  }

  // 普通タスク完了ボーナス（normalまたはBIGUP元normal）
  const isNormalCompletion =
    completedPriority === "normal" ||
    (completedPriority === "bigup" && originalPriority === "normal");
  if (isNormalCompletion) {
    const points = getPoints("普通タスク完了");
    if (points > 0) {
      const label = completedPriority === "bigup" ? "BIGUP(普通タスク完了)" : "普通タスク完了";
      const result = await grantPoints(spreadsheetId, label, points, `${subject} ${partName}`);
      rewards.push({ points, type: label, newBalance: result.newBalance });
    }

    // 3件ごとボーナス
    if (normalCompletedCount && normalCompletedCount % 3 === 0) {
      const bonusPoints = getPoints("普通タスク3件完了");
      if (bonusPoints > 0) {
        const result = await grantPoints(
          spreadsheetId,
          "普通タスク3件完了ボーナス",
          bonusPoints,
          `${normalCompletedCount}件目`,
        );
        rewards.push({
          points: bonusPoints,
          type: "3件完了ボーナス",
          newBalance: result.newBalance,
        });
      }
    }
  }

  // 努力目標タスク完了ボーナス（bonusまたはBIGUP元bonus）
  const isBonusCompletion =
    completedPriority === "bonus" ||
    (completedPriority === "bigup" && originalPriority === "bonus");
  if (isBonusCompletion) {
    const points = getPoints("努力目標タスク完了");
    if (points > 0) {
      const label =
        completedPriority === "bigup" ? "BIGUP(努力目標タスク完了)" : "努力目標タスク完了";
      const result = await grantPoints(spreadsheetId, label, points, `${subject} ${partName}`);
      rewards.push({ points, type: label, newBalance: result.newBalance });
    }
  }

  // 繰越マスト完了ボーナス（前日繰越のmustタスク1件ごと）
  if (carryOverMustCount && carryOverMustCount > 0) {
    const unitPoints = getPoints("繰越マスト完了");
    if (unitPoints > 0) {
      const totalPts = unitPoints * carryOverMustCount;
      const result = await grantPoints(
        spreadsheetId,
        "繰越マスト完了",
        totalPts,
        `繰越マスト ${carryOverMustCount}件`,
      );
      rewards.push({ points: totalPts, type: "繰越マスト完了", newBalance: result.newBalance });
    }
  }

  // 全タスク完了ボーナス（休日のみ）
  if (allTasksCompleted && isHoliday) {
    const points = getPoints("全タスク完了");
    if (points > 0) {
      const result = await grantPoints(spreadsheetId, "全タスク完了", points, "今日の全タスク完了");
      rewards.push({ points, type: "全タスク完了", newBalance: result.newBalance });
    }
  }

  return rewards;
}

/**
 * ポイントを使用する（Switch時間に変換）
 * @returns 成功時は残高、失敗時は null（残高不足）
 */
export async function usePoints(
  spreadsheetId: string,
  minutes: number,
  device: "Switch" | "iPad" = "Switch",
): Promise<{ newBalance: number } | null> {
  const currentBalance = await getBalance(spreadsheetId);
  if (currentBalance < minutes) return null; // 残高不足

  const newBalance = currentBalance - minutes;
  const now = new Date().toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" });

  await appendSheet(spreadsheetId, `${REWARD_SHEET}!A:E`, [
    [now, "ポイント使用", String(-minutes), String(newBalance), `${device} ${minutes}分`],
  ]);

  return { newBalance };
}
