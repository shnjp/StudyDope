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
    name: "ご褒美設定",
    headerRanges: [
      {
        range: "A1:C1",
        headers: ["達成条件", "付与ポイント（pt）", "有効フラグ"],
      },
    ],
    defaultData: [
      {
        range: "A2:C6",
        values: [
          ["マスト全完了", "30", "TRUE"],
          ["マスト全完了(休日)", "30", "TRUE"],
          ["マスト半分完了(休日)", "30", "TRUE"],
          ["普通タスク完了", "5", "TRUE"],
          ["努力目標タスク完了", "10", "TRUE"],
        ],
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
        range: "A13:C13",
        headers: ["タイプ名", "説明", "学習時間上限（分）"],
      },
      {
        range: "A19:B19",
        headers: ["# プロンプト", ""],
      },
      {
        range: "A20:B20",
        headers: ["種別", "内容"],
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
        range: "A14:C18",
        values: [
          ["平日", "通常の平日（デフォルト）", "120"],
          ["塾あり", "塾の授業がある日", "60"],
          ["休日", "土日・祝日", "90"],
          ["試験前", "試験前日など", "150"],
        ],
      },
      {
        range: "A21:B22",
        values: [
          ["優先度判定", "（ここに優先度判定のルールを記入）"],
          ["スケジューリング", "（ここにスケジューリングのルールを記入）"],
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
];
