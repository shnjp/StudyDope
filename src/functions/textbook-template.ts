/**
 * SAPIXテキストのテンプレート定義
 *
 * 科目ごとのテキスト構成（パーツ一覧+見込み時間+優先度）を定義。
 * docs/sapix.md に基づく。
 *
 * schedule import 時に全授業日分のテキストパーツを一括生成するために使用。
 */

export type TextbookPartTemplate = {
  partName: string;
  estimatedMinutes: number;
  priority: "must" | "normal" | "bonus";
};

/**
 * テキストIDプレフィックス → パーツテンプレート一覧
 *
 * 見込み時間はデフォルト値。実際のテキストに合わせて調整可能。
 */
export const TEXTBOOK_TEMPLATES: Record<string, TextbookPartTemplate[]> = {
  // 算数（510系）— 複数冊子をパーツとして管理
  // タスクは日別に分割されるものが多い
  // 算数は基礎力トレーニング（DAILY_TASKS）のみマスト。テキストのパーツは全て宿題(normal)、
  // ☆3・入試問題/思考力など「余裕があれば」系のみボーナス(bonus)。
  "510": [
    // --- 授業翌日にやる ---
    { partName: "デイリーサポート アプローチ解き直し", estimatedMinutes: 15, priority: "normal" },
    // --- 確認編A〜D: 1日1つずつ ---
    { partName: "デイリーサポート確認編A", estimatedMinutes: 15, priority: "normal" },
    { partName: "デイリーサポート確認編B", estimatedMinutes: 15, priority: "normal" },
    { partName: "デイリーサポート確認編C", estimatedMinutes: 15, priority: "normal" },
    { partName: "デイリーサポート確認編D", estimatedMinutes: 15, priority: "normal" },
    // --- デイリーサピックス本冊子: 約15p, 2p/日×5日。☆1☆2が宿題, ☆3はボーナス ---
    { partName: "デイリーサピックス p.2-3（☆1☆2）", estimatedMinutes: 15, priority: "normal" },
    { partName: "デイリーサピックス p.4-5（☆1☆2）", estimatedMinutes: 15, priority: "normal" },
    { partName: "デイリーサピックス p.6-7（☆1☆2）", estimatedMinutes: 15, priority: "normal" },
    { partName: "デイリーサピックス p.8-9（☆1☆2）", estimatedMinutes: 15, priority: "normal" },
    { partName: "デイリーサピックス p.10-11（☆1☆2）", estimatedMinutes: 15, priority: "normal" },
    { partName: "デイリーサピックス☆3問題", estimatedMinutes: 30, priority: "bonus" },
    // --- 計算力コンテスト ---
    { partName: "計算力コンテスト [1][2][3]", estimatedMinutes: 15, priority: "normal" },
    { partName: "計算力コンテスト [4]", estimatedMinutes: 5, priority: "normal" },
    // 基礎力トレーニングはテキスト無関係の毎日タスク（DAILY_TASKSで定義）
    // --- デイリーチェック: 次の授業前に ---
    { partName: "デイリーチェック", estimatedMinutes: 15, priority: "normal" },
    // --- 余裕がある時 ---
    { partName: "デイリーサポート復習と演習編①", estimatedMinutes: 15, priority: "normal" },
    { partName: "デイリーサポート復習と演習編②", estimatedMinutes: 15, priority: "normal" },
    { partName: "デイリーサポート復習と演習編③", estimatedMinutes: 15, priority: "normal" },
    { partName: "入試問題に挑戦・思考力の養成", estimatedMinutes: 20, priority: "bonus" },
  ],

  // 国語A（52A系）
  // 言葉ナビはテキスト無関係の毎日タスク（DAILY_TASKSで定義）
  "52A": [
    { partName: "漢字の学習", estimatedMinutes: 30, priority: "must" },
    { partName: "デイリーチェック", estimatedMinutes: 15, priority: "must" },
  ],

  // 国語B（52B系）— Aと同じ授業で配布される
  // 52BはAの知識編。パーツは52Aに含まれている想定

  // 理科（530系）— デイリー系のみマスト、確認問題等は宿題、発展問題はボーナス
  "530": [
    { partName: "確認問題", estimatedMinutes: 20, priority: "normal" },
    { partName: "発展問題", estimatedMinutes: 20, priority: "bonus" },
    { partName: "ポイントチェック", estimatedMinutes: 15, priority: "normal" },
    { partName: "デイリーステップ", estimatedMinutes: 20, priority: "must" },
    { partName: "デイリーチェック", estimatedMinutes: 15, priority: "must" },
  ],

  // 社会（540系）— デイリー系のみマスト、基礎編は宿題、発展編・実戦編はボーナス
  "540": [
    { partName: "デイリーステップ", estimatedMinutes: 20, priority: "must" },
    { partName: "授業の確認問題・基礎編", estimatedMinutes: 15, priority: "normal" },
    { partName: "授業の確認問題・発展編", estimatedMinutes: 15, priority: "bonus" },
    { partName: "授業の確認問題・実戦編", estimatedMinutes: 15, priority: "bonus" },
    { partName: "デイリーチェック", estimatedMinutes: 15, priority: "must" },
  ],
};

/** テキストIDプレフィックス → 科目名 */
export const TEXTBOOK_SUBJECT_MAP: Record<string, string> = {
  "510": "算数",
  "52A": "国語",
  "52B": "国語",
  "530": "理科",
  "540": "社会",
};

/** 科目名 → テキストIDプレフィックス一覧 */
export const SUBJECT_TO_PREFIXES: Record<string, string[]> = {
  算数: ["510"],
  国語: ["52A"],
  理科: ["530"],
  社会: ["540"],
};

/**
 * テキストに紐づかない毎日タスク
 * 「子供の宿題」に毎日投入される（サイクル・テキスト番号とは無関係）
 */
export const DAILY_TASKS = [
  {
    partName: "基礎力トレーニング",
    estimatedMinutes: 10,
    priority: "must" as const,
    subject: "算数",
  },
  { partName: "言葉ナビ", estimatedMinutes: 5, priority: "must" as const, subject: "国語" },
];

/**
 * Dナンバーからテキスト番号のサフィックスを生成
 * "D05" → "05", "D12" → "12"
 */
function dNumberToSuffix(dNumber: string): string {
  return dNumber.replace(/^D0?/, "").padStart(2, "0");
}

export type GeneratedTextbookPart = {
  textbookId: string;
  subject: string;
  partName: string;
  estimatedMinutes: number;
  priority: "must" | "normal" | "bonus";
  releaseDate: string;
};

/**
 * 授業日+科目からテキストパーツを一括生成
 *
 * @param subject 科目名（"算数", "国語", "理科", "社会"）
 * @param dNumber Dナンバー（"D05"）
 * @param lessonDate 授業日（解禁日）
 * @returns 生成されたテキストパーツ一覧
 */
export function generateTextbookParts(
  subject: string,
  dNumber: string,
  lessonDate: string,
): GeneratedTextbookPart[] {
  const prefixes = SUBJECT_TO_PREFIXES[subject];
  if (!prefixes) return [];

  const suffix = dNumberToSuffix(dNumber);
  const parts: GeneratedTextbookPart[] = [];

  for (const prefix of prefixes) {
    const templates = TEXTBOOK_TEMPLATES[prefix];
    if (!templates) continue;

    const textbookId = `${prefix}-${suffix}`;

    for (const t of templates) {
      parts.push({
        textbookId,
        subject,
        partName: t.partName,
        estimatedMinutes: t.estimatedMinutes,
        priority: t.priority,
        releaseDate: lessonDate,
      });
    }
  }

  return parts;
}
