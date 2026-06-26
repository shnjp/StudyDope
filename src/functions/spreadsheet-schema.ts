export interface HeaderRange {
  range: string;
  headers: string[];
}

export interface DefaultData {
  range: string;
  values: string[][];
}

export interface SheetSchema {
  name: string;
  headerRanges: HeaderRange[];
  defaultData?: DefaultData[];
}

export const SHEET_SCHEMAS: SheetSchema[] = [
  {
    name: "年間スケジュール",
    headerRanges: [
      {
        range: "A1:D1",
        headers: ["日付", "曜日", "日程タイプ", "備考"],
      },
    ],
  },
  {
    name: "もらったテキスト",
    headerRanges: [
      {
        range: "A1:G1",
        headers: [
          "テキスト番号",
          "科目",
          "パート名",
          "見込み時間（分）",
          "優先度",
          "ステータス",
          "解禁日",
        ],
      },
    ],
  },
  {
    name: "子供の宿題",
    headerRanges: [
      {
        range: "A1:I1",
        headers: [
          "予定日",
          "科目",
          "テキスト番号",
          "パート名",
          "見込み時間（分）",
          "優先度",
          "ステータス",
          "完了日時",
          "備考",
        ],
      },
    ],
  },
  {
    name: "復習リスト",
    headerRanges: [
      {
        range: "A1:H1",
        headers: [
          "検出日時",
          "科目",
          "テキストID",
          "パート名",
          "マーク種別",
          "AIコメント",
          "写真URL（Google Drive）",
          "復習済み",
        ],
      },
    ],
  },
  {
    name: "褒美ポイント",
    headerRanges: [
      {
        range: "A1:E1",
        headers: ["日時", "種別", "ポイント", "残高（pt）", "備考"],
      },
    ],
  },
  {
    name: "設定",
    headerRanges: [
      {
        range: "A1:B1",
        headers: ["# システム設定", ""],
      },
      {
        range: "A2:B2",
        headers: ["キー", "値"],
      },
      {
        range: "A12:B12",
        headers: ["# 日程タイプ定義", ""],
      },
      {
        range: "A13:D13",
        headers: ["タイプ名", "説明", "学習時間上限（分）", "マスト全完了ポイント（pt）"],
      },
      {
        range: "A19:B19",
        headers: ["# プロンプト", ""],
      },
      {
        range: "A20:B20",
        headers: ["種別", "内容"],
      },
      {
        range: "A24:B24",
        headers: ["# ご褒美ポイント", ""],
      },
      {
        range: "A25:B25",
        headers: ["条件", "ポイント（pt）"],
      },
      {
        range: "A33:B33",
        headers: ["# スケジュール配分設定", ""],
      },
      {
        range: "A34:B34",
        headers: ["キー", "値"],
      },
    ],
    defaultData: [
      {
        range: "A3:B10",
        values: [
          ["DAILY_RESET_HOUR", "4"],
          ["MORNING_NOTIFY_HOUR", "7"],
          ["REMINDER_TIMES", "20:00,21:30"],
          ["DISCORD_CHILD_CHANNEL_ID", ""],
          ["DISCORD_PARENT_USER_ID", ""],
          ["GDRIVE_HOMEWORK_FOLDER_ID", ""],
          ["GDRIVE_TOC_FOLDER_ID", ""],
          ["GDRIVE_SCHEDULE_FOLDER_ID", ""],
        ],
      },
      {
        range: "A14:D18",
        values: [
          ["平日", "通常の平日（デフォルト）", "120", "30"],
          ["塾あり", "塾の授業がある日", "60", "30"],
          ["休日", "土日・祝日", "90", "30"],
          ["試験前", "試験前日など", "150", "30"],
        ],
      },
      {
        range: "A21:B22",
        values: [
          ["優先度判定", "（ここに優先度判定のルールを記入）"],
          ["スケジューリング", "（ここにスケジューリングのルールを記入）"],
        ],
      },
      {
        range: "A26:B31",
        values: [
          ["マスト半分完了", "30"],
          ["普通タスク完了", "5"],
          ["努力目標タスク完了", "10"],
          ["普通タスク3件完了", "0"],
          ["繰越マスト完了", "0"],
          ["全タスク完了", "0"],
        ],
      },
      {
        range: "A35:B36",
        values: [
          ["ESSENTIAL_DAILY", "算数/基礎力トレーニング, 国語/言葉ナビ, 理科/デイリーステップ"],
          [
            "WEEKDAY_SUBJECT_ORDER",
            "火:算数,国語,理科,社会; 木:国語,理科,社会,算数; 土:理科,社会,算数,国語; 日:算数,国語,理科,社会",
          ],
        ],
      },
    ],
  },
];

export const REQUIRED_SETTING_KEYS = [
  "DAILY_RESET_HOUR",
  "MORNING_NOTIFY_HOUR",
  "REMINDER_TIMES",
  "DISCORD_CHILD_CHANNEL_ID",
  "DISCORD_PARENT_USER_ID",
  "GDRIVE_HOMEWORK_FOLDER_ID",
  "GDRIVE_TOC_FOLDER_ID",
  "GDRIVE_SCHEDULE_FOLDER_ID",
  "ESSENTIAL_DAILY",
  "WEEKDAY_SUBJECT_ORDER",
];
