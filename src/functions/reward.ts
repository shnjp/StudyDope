import { appendSheet, readSheet } from "./spreadsheet.js";

const REWARD_SHEET = "褒美ポイント";
const REWARD_SETTINGS_SHEET = "ご褒美設定";

export type RewardSetting = {
  condition: string;
  points: number;
  enabled: boolean;
};

export type RewardEntry = {
  datetime: string;
  type: string;
  points: number;
  balance: number;
  note: string;
};

/** ご褒美設定を読む */
export async function readRewardSettings(spreadsheetId: string): Promise<RewardSetting[]> {
  const rows = await readSheet(spreadsheetId, `${REWARD_SETTINGS_SHEET}!A:C`);
  return rows
    .slice(1)
    .filter((r) => r[0])
    .map((r) => ({
      condition: r[0],
      points: Number.parseInt(r[1], 10) || 0,
      enabled: r[2] === "TRUE",
    }));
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
  const rewards: { points: number; type: string; newBalance: number }[] = [];

  // マスト半分完了ボーナス（土日のみ: 半分到達時に1バッチ目を付与）
  if (mustProgress && !allMustCompleted) {
    const dayOfWeek = new Date(
      new Date().toLocaleString("en-US", { timeZone: "Asia/Tokyo" }),
    ).getDay();
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    if (isWeekend && mustProgress.total > 0) {
      const halfThreshold = Math.ceil(mustProgress.total / 2);
      // 今回の完了で半分ラインを跨いだ場合のみ付与
      if (mustProgress.prevDone < halfThreshold && mustProgress.done >= halfThreshold) {
        const setting = settings.find((s) => s.condition === "マスト半分完了(休日)" && s.enabled);
        if (setting) {
          const result = await grantPoints(
            spreadsheetId,
            "マスト半分完了(休日)",
            setting.points,
            "今日のマスト半分完了",
          );
          rewards.push({
            points: setting.points,
            type: "マスト半分完了(休日)",
            newBalance: result.newBalance,
          });
        }
      }
    }
  }

  // マスト全完了ボーナス（土日は休日設定を優先）
  if (allMustCompleted) {
    const dayOfWeek = new Date(
      new Date().toLocaleString("en-US", { timeZone: "Asia/Tokyo" }),
    ).getDay();
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    const setting = isWeekend
      ? (settings.find((s) => s.condition === "マスト全完了(休日)" && s.enabled) ??
        settings.find((s) => s.condition === "マスト全完了" && s.enabled))
      : settings.find((s) => s.condition === "マスト全完了" && s.enabled);
    if (setting) {
      const type = isWeekend ? "マスト全完了(休日)" : "マスト全完了";
      const result = await grantPoints(spreadsheetId, type, setting.points, "今日のマスト全完了");
      rewards.push({ points: setting.points, type, newBalance: result.newBalance });
    }
  }

  // 普通タスク完了ボーナス（normalまたはBIGUP元normal）
  const isNormalCompletion =
    completedPriority === "normal" ||
    (completedPriority === "bigup" && originalPriority === "normal");
  if (isNormalCompletion) {
    const setting = settings.find((s) => s.condition === "普通タスク完了" && s.enabled);
    if (setting) {
      const label = completedPriority === "bigup" ? "BIGUP(普通タスク完了)" : "普通タスク完了";
      const result = await grantPoints(
        spreadsheetId,
        label,
        setting.points,
        `${subject} ${partName}`,
      );
      rewards.push({ points: setting.points, type: label, newBalance: result.newBalance });
    }

    // 3件ごとボーナス
    if (normalCompletedCount && normalCompletedCount % 3 === 0) {
      const bonusSetting = settings.find((s) => s.condition === "普通タスク3件完了" && s.enabled);
      if (bonusSetting) {
        const result = await grantPoints(
          spreadsheetId,
          "普通タスク3件完了ボーナス",
          bonusSetting.points,
          `${normalCompletedCount}件目`,
        );
        rewards.push({
          points: bonusSetting.points,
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
    const setting = settings.find((s) => s.condition === "努力目標タスク完了" && s.enabled);
    if (setting) {
      const label =
        completedPriority === "bigup" ? "BIGUP(努力目標タスク完了)" : "努力目標タスク完了";
      const result = await grantPoints(
        spreadsheetId,
        label,
        setting.points,
        `${subject} ${partName}`,
      );
      rewards.push({ points: setting.points, type: label, newBalance: result.newBalance });
    }
  }

  // 繰越マスト完了ボーナス（前日繰越のmustタスク1件ごと）
  if (carryOverMustCount && carryOverMustCount > 0) {
    const setting = settings.find((s) => s.condition === "繰越マスト完了" && s.enabled);
    if (setting) {
      const totalPts = setting.points * carryOverMustCount;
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
  if (allTasksCompleted) {
    const dayOfWeek = new Date(
      new Date().toLocaleString("en-US", { timeZone: "Asia/Tokyo" }),
    ).getDay();
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    if (isWeekend) {
      const setting = settings.find((s) => s.condition === "全タスク完了(休日)" && s.enabled);
      if (setting) {
        const result = await grantPoints(
          spreadsheetId,
          "全タスク完了(休日)",
          setting.points,
          "今日の全タスク完了",
        );
        rewards.push({
          points: setting.points,
          type: "全タスク完了(休日)",
          newBalance: result.newBalance,
        });
      }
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
