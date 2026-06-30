import {
  Client,
  Events,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  type TextChannel,
} from "discord.js";
import { ContentMatchCheck } from "./ai/checks/content-match.js";
import { GeminiAnalyzer } from "./ai/gemini.js";
import { ImageCheckPipeline } from "./ai/image-check.js";
import type { ImageInput } from "./ai/interface.js";
import {
  type HomeworkTask,
  completeTask,
  completeTaskEarly,
  formatMorningMessage,
  formatProgressMessage,
  formatWeekMessage,
  getTodayHomework,
  getUpcomingTasks,
  getWeekHomework,
  runDailyReset,
} from "./functions/daily-homework.js";
import { matchTasksByName } from "./functions/match-tasks.js";
import { createSwitchClient } from "./functions/nintendo-switch.js";
import {
  getBalance,
  grantPoints,
  processRewardForCompletion,
  usePoints,
} from "./functions/reward.js";
import { invalidateSettingsCache, readAllSettings, readSetting } from "./functions/settings.js";

function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) throw new Error(`${key} is not set`);
  return value;
}

// ---- スラッシュコマンド定義 ----

const todayTaskCommand = new SlashCommandBuilder()
  .setName("今日のタスク")
  .setDescription("今日の宿題一覧と進捗を表示する");

const weekTaskCommand = new SlashCommandBuilder()
  .setName("週間タスク")
  .setDescription("今日から1週間分の宿題を表示する");

const pointCheckCommand = new SlashCommandBuilder()
  .setName("ポイント確認")
  .setDescription("褒美ポイントの残高を確認する");

const pointUseCommand = new SlashCommandBuilder()
  .setName("ポイント使う")
  .setDescription("ポイントを使ってゲーム/iPadの時間を延長する")
  .addStringOption((option) =>
    option
      .setName("対象")
      .setDescription("延長するデバイス")
      .setRequired(true)
      .addChoices({ name: "Switch", value: "switch" }, { name: "iPad", value: "ipad" }),
  )
  .addIntegerOption((option) =>
    option
      .setName("分数")
      .setDescription("使用するポイント（分数）")
      .setRequired(true)
      .addChoices(
        { name: "5分（5pt）", value: 5 },
        { name: "15分（15pt）", value: 15 },
        { name: "30分（30pt）", value: 30 },
      ),
  );

const pointGrantCommand = new SlashCommandBuilder()
  .setName("ポイント付与")
  .setDescription("【親専用】ポイントを手動付与する")
  .addIntegerOption((option) =>
    option.setName("ポイント").setDescription("付与するポイント数").setRequired(true),
  )
  .addStringOption((option) =>
    option.setName("理由").setDescription("付与理由").setRequired(false),
  );

const debugCommandDef = new SlashCommandBuilder()
  .setName("debug")
  .setDescription("【親専用】デバッグ情報を表示する")
  .addStringOption((option) =>
    option
      .setName("種類")
      .setDescription("表示する情報")
      .setRequired(true)
      .addChoices(
        { name: "設定シート", value: "settings" },
        { name: "環境変数", value: "env" },
        { name: "キャッシュクリア", value: "cache-clear" },
      ),
  );

const taskCompleteCommand = new SlashCommandBuilder()
  .setName("タスク完了")
  .setDescription("【親専用】タスクを完了にする")
  .addStringOption((option) =>
    option.setName("内容").setDescription("完了にするタスク（自然文OK）").setRequired(true),
  );

const taskSkipCommand = new SlashCommandBuilder()
  .setName("タスクスキップ")
  .setDescription("【親専用】タスクをスキップ（完了扱い+ポイント付与）する")
  .addStringOption((option) =>
    option.setName("内容").setDescription("スキップするタスク（自然文OK）").setRequired(true),
  );

const pendingCheckCommand = new SlashCommandBuilder()
  .setName("ペンディング確認")
  .setDescription("【親専用】AI判断保留の報告一覧を確認する");

const bigupListCommand = new SlashCommandBuilder()
  .setName("bigup一覧")
  .setDescription("BIGUP（やり残し・先の課題）タスクを一覧表示する");

const commands = [
  todayTaskCommand,
  weekTaskCommand,
  pointCheckCommand,
  pointUseCommand,
  pointGrantCommand,
  taskCompleteCommand,
  taskSkipCommand,
  pendingCheckCommand,
  bigupListCommand,
  debugCommandDef,
];

// ---- Bot起動 ----

export async function startBot(): Promise<void> {
  const token = requireEnv("DISCORD_BOT_TOKEN");
  const guildId = requireEnv("DISCORD_GUILD_ID");
  const spreadsheetId = requireEnv("SPREADSHEET_ID");

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });

  // ---- スラッシュコマンド登録 ----
  const rest = new REST({ version: "10" }).setToken(token);
  console.log("スラッシュコマンドを登録中...");
  await rest.put(Routes.applicationGuildCommands(requireEnv("DISCORD_APP_ID"), guildId), {
    body: commands.map((c) => c.toJSON()),
  });
  console.log("スラッシュコマンド登録完了");

  // ---- 設定読み込み ----
  // DISCORD_PARENT_USER_ID は複数指定可（スラッシュ/空白区切り。カンマだとシートが数値扱いするため）
  const parentUserIdsRaw = await readSetting("DISCORD_PARENT_USER_ID", spreadsheetId);
  const parentUserIds = (parentUserIdsRaw ?? "")
    .split(/[\s/]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const childChannelId = await readSetting("DISCORD_CHILD_CHANNEL_ID", spreadsheetId);

  const isParent = (userId: string) => parentUserIds.includes(userId);
  const isChildChannel = (channelId: string) => childChannelId === channelId;

  /** 全ての親ユーザーにDMを送る */
  async function dmParents(content: string) {
    for (const id of parentUserIds) {
      try {
        const parentUser = await client.users.fetch(id);
        await parentUser.send(content);
      } catch (err) {
        console.error(`親(${id})へのDM送信エラー:`, err);
      }
    }
  }

  // ---- イベントハンドラ ----

  client.once(Events.ClientReady, async (c) => {
    console.log(`✅ Bot起動完了: ${c.user.tag}`);
    if (parentUserIds.length > 0) console.log(`  親ユーザーID: ${parentUserIds.join(", ")}`);
    if (childChannelId) console.log(`  子供チャンネルID: ${childChannelId}`);
    scheduleNotifications(client, spreadsheetId, childChannelId);

    // 起動時: オフライン中の未返信メッセージを処理
    if (childChannelId) {
      try {
        await processOfflineMessages(c, childChannelId, parentUserIds, spreadsheetId);
      } catch (err) {
        console.error("オフラインメッセージ処理エラー:", err);
      }
    }
  });

  // スラッシュコマンド
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    const userId = interaction.user.id;

    // ---- 誰でも使えるコマンド ----

    if (interaction.commandName === "今日のタスク") {
      await interaction.deferReply();
      const homework = await getTodayHomework(spreadsheetId);
      const msg = formatProgressMessage(homework);
      await interaction.editReply(msg);
      return;
    }

    if (interaction.commandName === "週間タスク") {
      await interaction.deferReply();
      const weekly = await getWeekHomework(spreadsheetId);
      const messages = formatWeekMessage(weekly);
      await interaction.editReply(messages[0]);
      for (const msg of messages.slice(1)) {
        await interaction.followUp(msg);
      }
      return;
    }

    if (interaction.commandName === "ポイント確認") {
      await interaction.deferReply();
      const balance = await getBalance(spreadsheetId);
      await interaction.editReply(
        `残高チェック、ドロップするぜ🎤\n今のストック: **${balance}pt**（= ${balance}分）\n\n使いたいときは「/ポイント使う」でSwitch or iPadを選んでコールしな👊`,
      );
      return;
    }

    if (interaction.commandName === "bigup一覧") {
      await interaction.deferReply();
      const homework = await getTodayHomework(spreadsheetId);
      const remaining = homework.bigup.filter((t) => t.status !== "完了");
      if (remaining.length === 0) {
        await interaction.editReply("BIGUPは無いぜ。きっちり片付けてる証拠だ💪");
        return;
      }

      const tagFor = (note: string | undefined): string => {
        if (!note) return "";
        if (note.includes("元bonus")) return "[努力目標]";
        if (note.includes("元normal")) return "[普通]";
        return "";
      };
      const ptFor = (note: string | undefined): number => {
        const m = note?.match(/BIGUP\(元(normal|bonus)/);
        return m?.[1] === "bonus" ? 10 : 3;
      };

      // 科目ごとにグループ化
      const bySubject = new Map<string, typeof remaining>();
      for (const t of remaining) {
        if (!bySubject.has(t.subject)) bySubject.set(t.subject, []);
        bySubject.get(t.subject)!.push(t);
      }

      const lines: string[] = [];
      lines.push("🟣 BIGUP（やってないテキストもやろうぜ）");
      lines.push("━━━━━━━━━━━━━━");

      let totalMin = 0;
      let totalPt = 0;
      for (const [subject, tasks] of bySubject) {
        lines.push("");
        lines.push(`【${subject}】`);
        for (const t of tasks) {
          const pt = ptFor(t.note);
          const tag = tagFor(t.note);
          const tagPart = tag ? ` ${tag}` : "";
          lines.push(`  ・${t.partName} (${t.estimatedMinutes}分) → ${pt}pt${tagPart}`);
          totalMin += t.estimatedMinutes;
          totalPt += pt;
        }
      }

      lines.push("");
      lines.push(`合計: ${remaining.length}件 / 約${totalMin}分 / 全部やったら +${totalPt}pt`);

      const mustDone = homework.must.filter((t) => t.status === "完了").length;
      const mustTotal = homework.must.length;
      lines.push("");
      if (mustTotal > 0 && mustDone < mustTotal) {
        lines.push("⚠️ マスト残ってるぜ。先にそっち片付けな！");
      } else {
        lines.push("マスト終わってる、BIGUPでポイント稼ぐチャンスだ🔥");
      }

      // Discord 2000文字制限対策
      const reply = lines.join("\n");
      if (reply.length > 1950) {
        await interaction.editReply(
          `${reply.slice(0, 1900)}\n…（多すぎて省略）合計${remaining.length}件`,
        );
      } else {
        await interaction.editReply(reply);
      }
      return;
    }

    // ---- 子供専用コマンド（親は使えない） ----

    if (interaction.commandName === "ポイント使う") {
      if (isParent(userId)) {
        await interaction.reply({ content: "このコマンドは子供専用だよ", ephemeral: true });
        return;
      }
      await interaction.deferReply();
      const target = interaction.options.getString("対象", true);
      const minutes = interaction.options.getInteger("分数", true);

      const result = await usePoints(spreadsheetId, minutes, target === "ipad" ? "iPad" : "Switch");
      if (!result) {
        const balance = await getBalance(spreadsheetId);
        await interaction.editReply(
          `残高不足だぜ😔 今のストック: ${balance}pt\n${minutes}pt使おうとしたけど足りねえ...もっと稼いでこい💪`,
        );
        return;
      }

      if (target === "ipad") {
        // iPad: 親に通知して手動でスクリーンタイム解放してもらう
        await interaction.editReply(
          `${minutes}pt使ったぜ！残高: ${result.newBalance}pt\n\n親に「iPad ${minutes}分解放してくれ」って連絡したぜ📱 ちょい待ちな！`,
        );
        if (parentUserIds.length > 0) {
          const channel = interaction.channel;
          if (channel && "send" in channel) {
            const mentions = parentUserIds.map((id) => `<@${id}>`).join(" ");
            await channel.send(
              `${mentions} 📱 iPad スクリーンタイム解放リクエスト！\n${minutes}分間の解放をお願いします（${minutes}pt消費済み）`,
            );
          }
        }
        return;
      }

      // Switch: 自動制御
      try {
        const switchClient = createSwitchClient();
        const devices = await switchClient.getDevices();
        if (devices.length === 0) {
          await interaction.editReply(
            `${minutes}pt使ったぜ！残高: ${result.newBalance}pt\n\n...だがSwitchが見つからなかった😔 ポイントは減ってるから、親に言って手動で解放してもらってくれ`,
          );
          return;
        }
        await interaction.editReply(`${minutes}pt使って、スイッチ解放かけるぜ🎮 ちょい待ちな...`);
        const switchResult = await switchClient.addExtraPlayingTime(devices[0].deviceId, minutes);
        if (switchResult.success) {
          await interaction.editReply(
            `YO！スイッチ解放完了！${minutes}分間フルでエンジョイしな🎮🔥\n残高: ${result.newBalance}pt、また稼いでこいよ💪`,
          );
        } else {
          await interaction.editReply(
            `${minutes}pt使ったぜ！残高: ${result.newBalance}pt\n\nSwitchへの反映に時間かかってるけど、もうすぐ解放されるはずだぜ⏳`,
          );
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        console.error("Switch制御エラー:", errMsg);
        await interaction.editReply(
          `${minutes}pt使ったぜ！残高: ${result.newBalance}pt\n\n...マジか、今日は師匠の電波が届かなかった😔\nポイントは減ってるから、親に言って手動で解放してもらってくれ`,
        );
      }
      return;
    }

    // ---- 親専用コマンド ----

    if (interaction.commandName === "ポイント付与") {
      if (!isParent(userId)) {
        await interaction.reply({ content: "このコマンドは親専用だよ👊", ephemeral: true });
        return;
      }
      await interaction.deferReply();
      const points = interaction.options.getInteger("ポイント", true);
      const reason = interaction.options.getString("理由") ?? "手動付与";

      const result = await grantPoints(spreadsheetId, "手動付与", points, reason);
      await interaction.editReply(
        `✅ ${points}pt を付与しました\n理由: ${reason}\n残高: ${result.newBalance}pt`,
      );
      return;
    }

    if (interaction.commandName === "タスク完了") {
      if (!isParent(userId)) {
        await interaction.reply({ content: "このコマンドは親専用だよ👊", ephemeral: true });
        return;
      }
      await interaction.deferReply();
      const content = interaction.options.getString("内容", true);

      const homework = await getTodayHomework(spreadsheetId);
      const allTasks = [...homework.must, ...homework.normal, ...homework.bonus, ...homework.bigup];
      const remaining = allTasks.filter((t) => t.status !== "完了");

      if (remaining.length === 0) {
        await interaction.editReply("今日のタスクは全て完了済みです");
        return;
      }

      // LLMでタスクを特定
      const analyzer = new GeminiAnalyzer();
      const remainingNames = remaining.map((t) => `${t.subject}: ${t.partName}`);
      const parsed = await analyzer.parseHomeworkReport(content, remainingNames);

      let target: HomeworkTask | undefined;
      if (parsed.matchedTasks.length > 0) {
        target = remaining.find(
          (t) =>
            t.partName === parsed.matchedTasks[0] ||
            `${t.subject}: ${t.partName}` === parsed.matchedTasks[0] ||
            parsed.matchedTasks[0].endsWith(t.partName),
        );
      }
      if (!target && parsed.subject) {
        target = remaining.find((t) => t.subject === parsed.subject);
      }

      if (!target) {
        const taskList = remaining.map((t) => `  - ${t.subject}: ${t.partName}`).join("\n");
        await interaction.editReply(
          `該当するタスクが見つかりませんでした。\n\n残タスク:\n${taskList}`,
        );
        return;
      }

      await completeTask(spreadsheetId, target);

      // pendingJudgmentsから該当を削除
      const idx = pendingJudgments.findIndex((p) =>
        p.remainingTasks.some((t) => t.includes(target.partName)),
      );
      if (idx >= 0) pendingJudgments.splice(idx, 1);

      await interaction.editReply(`✅ ${target.subject} ${target.partName} を完了にしました`);
      return;
    }

    if (interaction.commandName === "タスクスキップ") {
      if (!isParent(userId)) {
        await interaction.reply({ content: "このコマンドは親専用だよ👊", ephemeral: true });
        return;
      }
      await interaction.deferReply();
      const content = interaction.options.getString("内容", true);

      const homework = await getTodayHomework(spreadsheetId);
      const allTasks = [...homework.must, ...homework.normal, ...homework.bonus, ...homework.bigup];
      const remaining = allTasks.filter((t) => t.status !== "完了");

      if (remaining.length === 0) {
        await interaction.editReply("今日のタスクは全て完了済みです");
        return;
      }

      const analyzer = new GeminiAnalyzer();
      const remainingNames = remaining.map((t) => `${t.subject}: ${t.partName}`);
      const parsed = await analyzer.parseHomeworkReport(content, remainingNames);

      let target: HomeworkTask | undefined;
      if (parsed.matchedTasks.length > 0) {
        target = remaining.find(
          (t) =>
            t.partName === parsed.matchedTasks[0] ||
            `${t.subject}: ${t.partName}` === parsed.matchedTasks[0] ||
            parsed.matchedTasks[0].endsWith(t.partName),
        );
      }
      if (!target && parsed.subject) {
        target = remaining.find((t) => t.subject === parsed.subject);
      }

      if (!target) {
        const taskList = remaining.map((t) => `  - ${t.subject}: ${t.partName}`).join("\n");
        await interaction.editReply(
          `該当するタスクが見つかりませんでした。\n\n残タスク:\n${taskList}`,
        );
        return;
      }

      await completeTask(spreadsheetId, target, "親スキップ");

      // ポイント付与
      const updatedHomework = await getTodayHomework(spreadsheetId);
      const mustDone = updatedHomework.must.filter((t) => t.status === "完了").length;
      const mustTotal = updatedHomework.must.length;
      const allMustCompleted = mustDone === mustTotal && mustTotal > 0;

      const rewardResults: { points: number; type: string }[] = [];
      if (target.priority === "normal" || target.priority === "bonus") {
        const r = await processRewardForCompletion(
          spreadsheetId,
          target.priority,
          false,
          target.subject,
          target.partName,
        );
        rewardResults.push(...r);
      } else if (target.priority === "bigup") {
        const origMatch = (target as { note?: string }).note?.match(/BIGUP\(元(normal|bonus)\)/);
        const origPriority = (origMatch?.[1] as "normal" | "bonus") ?? "normal";
        const r = await processRewardForCompletion(
          spreadsheetId,
          "bigup",
          false,
          target.subject,
          target.partName,
          origPriority,
        );
        rewardResults.push(...r);
      }
      const rewardAllTasks = [
        ...updatedHomework.must,
        ...updatedHomework.normal,
        ...updatedHomework.bonus,
        ...updatedHomework.bigup,
      ];
      const allTasksCompleted =
        rewardAllTasks.length > 0 && rewardAllTasks.every((t) => t.status === "完了");
      if (target.priority === "must") {
        const r = await processRewardForCompletion(
          spreadsheetId,
          "must",
          allMustCompleted,
          "",
          "",
          undefined,
          undefined,
          { done: mustDone, prevDone: mustDone - 1, total: mustTotal },
          allTasksCompleted,
        );
        rewardResults.push(...r);
      } else if (allMustCompleted) {
        const r = await processRewardForCompletion(
          spreadsheetId,
          "must",
          true,
          "",
          "",
          undefined,
          undefined,
          undefined,
          allTasksCompleted,
        );
        rewardResults.push(...r);
      } else if (allTasksCompleted) {
        const r = await processRewardForCompletion(
          spreadsheetId,
          "must",
          false,
          "",
          "",
          undefined,
          undefined,
          undefined,
          true,
        );
        rewardResults.push(...r);
      }
      const rewards = rewardResults.map((r) => `+${r.points}pt (${r.type})`);

      const rewardMsg = rewards.length > 0 ? `\nポイント付与: ${rewards.join(", ")}` : "";
      await interaction.editReply(
        `⏭️ ${target.subject} ${target.partName} をスキップしました${rewardMsg}`,
      );
      return;
    }

    if (interaction.commandName === "ペンディング確認") {
      if (!isParent(userId)) {
        await interaction.reply({ content: "このコマンドは親専用だよ👊", ephemeral: true });
        return;
      }

      if (pendingJudgments.length === 0) {
        await interaction.reply({ content: "保留中の報告はありません ✅", ephemeral: true });
        return;
      }

      const lines = ["📋 **AI判断保留の完了報告**\n"];
      for (let i = 0; i < pendingJudgments.length; i++) {
        const p = pendingJudgments[i];
        const age = Math.round((Date.now() - p.timestamp) / 60_000);
        lines.push(`**#${i + 1}** (${age}分前)`);
        lines.push(`  メッセージ: 「${p.text}」`);
        lines.push(`  写真: ${p.imageUrls.length}枚`);
        lines.push(
          `  残タスク: ${p.remainingTasks.slice(0, 5).join(", ")}${p.remainingTasks.length > 5 ? " ..." : ""}`,
        );
        lines.push("");
      }
      lines.push("`/タスク完了 [タスク名]` で完了にできます");
      await interaction.reply({ content: lines.join("\n"), ephemeral: true });
      return;
    }

    if (interaction.commandName === "debug") {
      if (!isParent(userId)) {
        await interaction.reply({ content: "このコマンドは親専用だよ👊", ephemeral: true });
        return;
      }
      const type = interaction.options.getString("種類", true);
      await interaction.deferReply({ ephemeral: true });

      if (type === "settings") {
        const settings = await readAllSettings(spreadsheetId);
        const lines = ["**設定シート**"];
        for (const [key, value] of settings) {
          lines.push(`\`${key}\`: ${value || "(未設定)"}`);
        }
        await interaction.editReply(lines.join("\n"));
      } else if (type === "env") {
        const keys = [
          "SPREADSHEET_ID",
          "GEMINI_API_KEY",
          "DISCORD_BOT_TOKEN",
          "DISCORD_APP_ID",
          "DISCORD_GUILD_ID",
          "NINTENDO_SESSION_TOKEN",
        ];
        const lines = ["**環境変数**"];
        for (const key of keys) {
          const value = process.env[key];
          if (!value) {
            lines.push(`\`${key}\`: ❌ 未設定`);
          } else if (key.includes("KEY") || key.includes("TOKEN")) {
            lines.push(`\`${key}\`: ✅ (${value.length}文字)`);
          } else {
            lines.push(`\`${key}\`: ✅ ${value}`);
          }
        }
        await interaction.editReply(lines.join("\n"));
      } else if (type === "cache-clear") {
        invalidateSettingsCache();
        await interaction.editReply("✅ 設定キャッシュをクリアしました");
      }
    }
  });

  // ---- 会話状態管理（写真の紐づけ用） ----
  type PendingReport = { imageUrls: string[]; timestamp: number };
  const pendingReports = new Map<string, PendingReport>();
  const PENDING_TIMEOUT_MS = 5 * 60 * 1000; // 5分

  /**
   * タスクを完了にしてポイントを付与する共通処理。
   * 完了報告（子供の写真フロー／親の報告）から共用する。
   */
  async function applyCompletionAndRewards(
    toComplete: HomeworkTask[],
    isEarlyCompletion: boolean,
  ): Promise<{
    rewards: { points: number; type: string; newBalance: number }[];
    mustDone: number;
    mustTotal: number;
    allMustCompleted: boolean;
  }> {
    // 完了処理
    for (const task of toComplete) {
      if (isEarlyCompletion) {
        await completeTaskEarly(spreadsheetId, task);
      } else {
        await completeTask(spreadsheetId, task);
      }
    }

    // 完了後の進捗
    const updatedHomework = await getTodayHomework(spreadsheetId);
    const mustDone = updatedHomework.must.filter((t) => t.status === "完了").length;
    const mustTotal = updatedHomework.must.length;
    const allMustCompleted = mustDone === mustTotal && mustTotal > 0;

    // ポイント付与
    const rewards: { points: number; type: string; newBalance: number }[] = [];
    let normalCount = 0;
    for (const task of toComplete) {
      const isNormal =
        task.priority === "normal" ||
        (task.priority === "bigup" && (task.note ?? "").includes("元normal"));
      if (isNormal) normalCount++;

      if (task.priority === "normal" || task.priority === "bonus") {
        const r = await processRewardForCompletion(
          spreadsheetId,
          task.priority,
          false,
          task.subject,
          task.partName,
          undefined,
          isNormal ? normalCount : undefined,
        );
        rewards.push(...r);
      } else if (task.priority === "bigup") {
        const origMatch = task.note?.match(/BIGUP\(元(normal|bonus)/);
        const origPriority = (origMatch?.[1] as "normal" | "bonus") ?? "normal";
        const r = await processRewardForCompletion(
          spreadsheetId,
          "bigup",
          false,
          task.subject,
          task.partName,
          origPriority,
          isNormal ? normalCount : undefined,
        );
        rewards.push(...r);
      }
    }
    // マスト進捗による報酬（半分完了 / 全完了 / 全タスク完了）
    const mustCompletedNow = toComplete.filter((t) => t.priority === "must").length;
    const rewardAllTasks = [
      ...updatedHomework.must,
      ...updatedHomework.normal,
      ...updatedHomework.bonus,
      ...updatedHomework.bigup,
    ];
    const allTasksCompleted =
      rewardAllTasks.length > 0 && rewardAllTasks.every((t) => t.status === "完了");
    if (mustCompletedNow > 0 || allMustCompleted || allTasksCompleted) {
      const r = await processRewardForCompletion(
        spreadsheetId,
        "must",
        allMustCompleted,
        "",
        "",
        undefined,
        undefined,
        mustCompletedNow > 0
          ? { done: mustDone, prevDone: mustDone - mustCompletedNow, total: mustTotal }
          : undefined,
        allTasksCompleted,
      );
      rewards.push(...r);
    }

    return { rewards, mustDone, mustTotal, allMustCompleted };
  }

  /** 完了報告を処理する共通関数 */
  async function processCompletionReport(
    message: {
      reply: (content: string) => Promise<unknown>;
      channel: { send: (content: string) => Promise<unknown> };
    },
    text: string,
    imageUrls: string[],
  ) {
    const channel = message.channel;
    const homework = await getTodayHomework(spreadsheetId);
    const allTasks = [...homework.must, ...homework.normal, ...homework.bonus, ...homework.bigup];
    const remaining = allTasks.filter((t) => t.status !== "完了");
    let isEarlyCompletion = false;

    // 今日のタスクが全完了 → 先取りタスクを検索
    if (remaining.length === 0) {
      const upcoming = await getUpcomingTasks(spreadsheetId);
      if (upcoming.length === 0) {
        await message.reply("今日のミッションはもう全部クリア済みだ👊 先のタスクもないぜ！");
        return;
      }
      remaining.push(...upcoming);
      isEarlyCompletion = true;
    }

    // Gemini で自然文を解析
    const analyzer = new GeminiAnalyzer();
    const remainingNames = remaining.map((t) => `${t.subject}: ${t.partName}`);
    const parsed = await analyzer.parseHomeworkReport(text, remainingNames);

    if (parsed.unclear) {
      const remainingList = remaining.map((t) => `  ⬜ ${t.subject} ${t.partName}`).join("\n");
      await message.reply(
        `写真受け取ったぜ📸\nどの科目の写真か教えてくれ👇\n${isEarlyCompletion ? "先取りできるタスク" : "今日残ってるの"}はこれだぜ:\n\n${remainingList}`,
      );
      return;
    }

    // マッチしたタスクを収集
    let toComplete: HomeworkTask[] = matchTasksByName(parsed.matchedTasks, remaining);

    if (toComplete.length === 0 && parsed.subject) {
      toComplete = remaining.filter((t) => t.subject === parsed.subject);
    }

    // 当日タスクでマッチしなかった場合、先取りタスクを検索
    if (toComplete.length === 0 && !isEarlyCompletion) {
      const upcoming = await getUpcomingTasks(spreadsheetId);
      const upcomingNames = upcoming.map((t) => `${t.subject}: ${t.partName}`);
      if (upcoming.length > 0) {
        const reParsed = await analyzer.parseHomeworkReport(text, upcomingNames);
        if (!reParsed.unclear) {
          toComplete = matchTasksByName(reParsed.matchedTasks, upcoming);
          if (toComplete.length === 0 && reParsed.subject) {
            toComplete = upcoming.filter((t) => t.subject === reParsed.subject);
          }
          if (toComplete.length > 0) isEarlyCompletion = true;
        }
      }
    }

    // 判断つかない → 親にDM通知してpending
    if (toComplete.length === 0) {
      await message.reply(
        "写真受け取ったぜ📸\nちょっと師匠にはどのタスクかわからなかった…親に確認しとくから待っててくれ🙏",
      );
      pendingJudgments.push({
        text,
        imageUrls,
        remainingTasks: remainingNames,
        timestamp: Date.now(),
      });
      {
        const taskList = remainingNames.map((t) => `  - ${t}`).join("\n");
        await dmParents(
          `📋 AI判断保留の完了報告\n\n子供のメッセージ: 「${text}」\n写真: ${imageUrls.join("\n")}\n\n残タスク:\n${taskList}\n\n\`/タスク完了 [タスク名]\` で完了にできます。\n\`/ペンディング確認\` で一覧を確認できます。`,
        );
      }
      return;
    }

    // 複数タスクに該当 → 最初の1件だけ処理 + 1個ずつ促す
    if (toComplete.length > 1) {
      const first = toComplete[0];
      const rest = toComplete.slice(1);
      toComplete = [first];
      const restList = rest.map((t) => `  ⬜ ${t.subject} ${t.partName}`).join("\n");
      // 完了処理後にメッセージを追加で送る
      await message.reply(
        `写真受け取ったぜ📸 まず **${first.subject} ${first.partName}** をチェックするぜ！\n\n残りは1個ずつ写真を送ってくれよな👇\n${restList}`,
      );
    } else {
      await message.reply("写真受け取ったぜ📸 チェック中...");
    }

    // 画像チェックパイプライン（内容一致チェック等）
    const images: ImageInput[] = imageUrls.map((url) => ({ type: "url" as const, url }));
    console.log(`[photo] 受信 ${images.length}枚: ${imageUrls.join(", ")}`);
    const pipeline = new ImageCheckPipeline().add(new ContentMatchCheck(analyzer));
    try {
      const checkReport = await pipeline.run(images, {
        claimedText: text,
        expectedTasks: toComplete.map((t) => `${t.subject}: ${t.partName}`),
        subject: parsed.subject,
      });
      console.log(
        `[photo:check] allPassed:${checkReport.allPassed} results:${JSON.stringify(checkReport.results.map((r) => ({ check: r.checkName, passed: r.passed, reason: r.reason })))}`,
      );
      if (!checkReport.allPassed) {
        const failReasons = checkReport.results
          .filter((r) => !r.passed)
          .map((r) => r.reason)
          .join("\n");
        await message.reply(
          `写真の中身が違うみたいだぜ🤔\n${failReasons}\n\n正しい写真をもう一度送ってくれ👊`,
        );
        return;
      }
    } catch (err) {
      console.error("[photo:check] パイプラインエラー:", err);
      // チェック失敗時は続行（写真解析で判定）
    }

    // 写真の AI 解析
    const errorTasks: string[] = [];
    let hasCopyingSuspicion = false;
    const taskListForPrompt = toComplete.map((t) => `- ${t.partName}`).join("\n");
    try {
      const analysis = await analyzer.analyzeHomework(
        images,
        `この写真は子供の宿題です。\n\n以下のタスクが完了しているか、写真を見て判定してください:\n${taskListForPrompt}\n\ncompletedはタスクが実際に取り組まれている証拠が写真に写っている場合のみtrueにしてください。`,
      );
      console.log(
        `[photo:analyze] tasks:${JSON.stringify(analysis.tasks.map((t) => ({ part: t.partName, completed: t.completed, error: t.hasErrorMark, copying: t.suspectedCopying })))}`,
      );

      const verified: HomeworkTask[] = [];
      for (const aiTask of analysis.tasks) {
        const matched = toComplete.find((t) => t.partName === aiTask.partName);
        if (matched && aiTask.completed) {
          verified.push(matched);
        }
        if (aiTask.hasErrorMark) errorTasks.push(aiTask.partName);
        if (aiTask.suspectedCopying) hasCopyingSuspicion = true;
      }

      if (verified.length > 0) {
        toComplete = verified;
      }
    } catch (err) {
      console.error("[photo:analyze] AI解析エラー:", err);
      // AI解析失敗時はテキスト特定分をそのまま完了にする
    }

    // 完了処理 + ポイント付与
    const { rewards, mustDone, mustTotal } = await applyCompletionAndRewards(
      toComplete,
      isEarlyCompletion,
    );
    const bar =
      "█".repeat(Math.round((mustDone / Math.max(mustTotal, 1)) * 10)) +
      "░".repeat(10 - Math.round((mustDone / Math.max(mustTotal, 1)) * 10));

    // キャラクター応答を生成
    const completedNames = toComplete.map((t) => `${t.subject} ${t.partName}`).join(", ");
    let characterLine: string;
    try {
      const earlyNote = isEarlyCompletion ? "（先取りで予定日より前に完了！）" : "";
      const charResp = await analyzer.generateCharacterResponse(
        `子供が宿題を完了報告した。完了タスク: ${completedNames}。${earlyNote}マスト進捗: ${mustDone}/${mustTotal}。${mustDone === mustTotal ? "マスト全完了！" : ""}`,
      );
      characterLine = charResp.message;
    } catch {
      characterLine =
        mustDone === mustTotal && mustTotal > 0
          ? "YO YO YO！！マスト全部落とした、パーフェクトだ！！🎉🔥🎤"
          : "いいペースだ、その調子で行け🔥";
    }

    const lines: string[] = [];
    if (isEarlyCompletion) {
      lines.push("🚀 先取りクリア！予定日より前に片付けたな、やるじゃねーか！");
      lines.push("");
    }
    const dateNote = isEarlyCompletion ? ` (予定: ${toComplete[0].date})` : "";
    lines.push(`${toComplete[0].subject} ${toComplete[0].partName}${dateNote} ── CONFIRMED！💪`);

    if (errorTasks.length > 0) {
      lines.push("");
      lines.push("❌が見つかったぜ。弱点はビートに刻んで記録した🔥");
      for (const name of errorTasks) {
        lines.push(`  ・${name}`);
      }
      lines.push("あとでリベンジしてやれ！");
    }

    lines.push("");
    lines.push(`マスト進捗: ${bar} ${mustDone}/${mustTotal} 完了`);

    lines.push("");
    lines.push(characterLine);

    if (rewards.length > 0) {
      const lastBalance = rewards[rewards.length - 1].newBalance;
      const totalPoints = rewards.reduce((s, r) => s + r.points, 0);
      lines.push("");
      lines.push(`⭐ +${totalPoints}pt ゲット！`);
      for (const r of rewards) {
        lines.push(`  ・${r.type} +${r.points}pt`);
      }
      lines.push(`残高: ${lastBalance}pt`);
    }

    await channel.send(lines.join("\n"));

    // 丸写し疑惑 → 親にDM
    if (hasCopyingSuspicion && parentUserIds.length > 0) {
      const subjects = [...new Set(toComplete.map((t) => t.subject))].join("・");
      await dmParents(
        `⚠️ 丸写し疑惑の報告\n\n${subjects}の宿題写真で丸写しの可能性が検出されました。\n対象: ${completedNames}\n\n確認をお願いします。`,
      );
    }
  }

  /**
   * 親による完了報告（写真なし）を処理する。
   * 親はまとめて複数を報告でき、写真検証なしで完了扱いにする。
   * 認識できなかった項目はその旨をコメントする。
   * 完了報告として処理した場合は true、対象外（雑談など）で chat に流すべき場合は false を返す。
   */
  async function processParentCompletionReport(
    message: { reply: (content: string) => Promise<unknown> },
    text: string,
  ): Promise<boolean> {
    const homework = await getTodayHomework(spreadsheetId);
    const allTasks = [...homework.must, ...homework.normal, ...homework.bonus, ...homework.bigup];
    let remaining = allTasks.filter((t) => t.status !== "完了");
    let isEarlyCompletion = false;

    // 今日分が全完了 → 先取り対象を候補にする
    if (remaining.length === 0) {
      const upcoming = await getUpcomingTasks(spreadsheetId);
      if (upcoming.length === 0) return false; // やることがない → chat へ
      remaining = upcoming;
      isEarlyCompletion = true;
    }

    const analyzer = new GeminiAnalyzer();
    const remainingNames = remaining.map((t) => `${t.subject}: ${t.partName}`);
    const parsed = await analyzer.parseHomeworkReport(text, remainingNames);

    // 完了報告として解釈できない（雑談など） → chat に流す
    if (
      parsed.unclear &&
      parsed.matchedTasks.length === 0 &&
      !parsed.subject &&
      (parsed.unmatchedItems?.length ?? 0) === 0
    ) {
      return false;
    }

    let toComplete = matchTasksByName(parsed.matchedTasks, remaining);
    if (toComplete.length === 0 && parsed.subject) {
      toComplete = remaining.filter((t) => t.subject === parsed.subject);
    }

    // 当日分でマッチしない & 先取りでない → 先取り対象を再解析
    if (toComplete.length === 0 && !isEarlyCompletion) {
      const upcoming = await getUpcomingTasks(spreadsheetId);
      if (upcoming.length > 0) {
        const upcomingNames = upcoming.map((t) => `${t.subject}: ${t.partName}`);
        const reParsed = await analyzer.parseHomeworkReport(text, upcomingNames);
        let upMatch = matchTasksByName(reParsed.matchedTasks, upcoming);
        if (upMatch.length === 0 && reParsed.subject) {
          upMatch = upcoming.filter((t) => t.subject === reParsed.subject);
        }
        if (upMatch.length > 0) {
          toComplete = upMatch;
          isEarlyCompletion = true;
        }
      }
    }

    const unmatched = parsed.unmatchedItems ?? [];

    // 完了できるものも認識できなかったものもない → chat に流す
    if (toComplete.length === 0 && unmatched.length === 0) {
      return false;
    }

    const lines: string[] = [];

    if (toComplete.length > 0) {
      const { rewards } = await applyCompletionAndRewards(toComplete, isEarlyCompletion);
      lines.push(isEarlyCompletion ? "🚀 先取りで完了にしたぜ！" : "完了にしといたぜ💪");
      for (const t of toComplete) {
        lines.push(`  ✅ ${t.subject} ${t.partName}`);
      }
      if (rewards.length > 0) {
        const lastBalance = rewards[rewards.length - 1].newBalance;
        const totalPoints = rewards.reduce((s, r) => s + r.points, 0);
        lines.push("");
        lines.push(`⭐ +${totalPoints}pt ゲット！`);
        for (const r of rewards) {
          lines.push(`  ・${r.type} +${r.points}pt`);
        }
        lines.push(`残高: ${lastBalance}pt`);
      }
    }

    if (unmatched.length > 0) {
      if (lines.length > 0) lines.push("");
      lines.push("⚠️ これは登録できなかったぜ（今日のタスクに見つからなかった）:");
      for (const item of unmatched) {
        lines.push(`  ・${item}`);
      }
    }

    await message.reply(lines.join("\n"));
    return true;
  }

  // ---- チャット応答 ----
  const { ChatResponder } = await import("./functions/chat.js");
  const chatResponder = new ChatResponder(spreadsheetId);

  // ---- AI判断保留の報告（親に確認を依頼するpending） ----
  type PendingJudgment = {
    text: string;
    imageUrls: string[];
    remainingTasks: string[];
    timestamp: number;
  };
  const pendingJudgments: PendingJudgment[] = [];

  /**
   * メッセージ処理フロー
   * 優先順位は docs/discord-spec.md「メッセージ処理フロー」を参照
   */
  client.on(Events.MessageCreate, async (message) => {
    if (message.author.bot) return;

    const userId = message.author.id;
    const inChildChannel = isChildChannel(message.channelId);
    const isChild = !isParent(userId) && inChildChannel; // 子供CHにいる非親ユーザー
    const imageAttachments = [...message.attachments.values()].filter((a) =>
      a.contentType?.startsWith("image/"),
    );
    const text = message.content.replace(/<@!?\d+>/g, "").trim();
    const rawText = message.content.trim();
    const hasImage = imageAttachments.length > 0;
    const imageUrls = imageAttachments.map((a) => a.url);

    // ---- #1, #2: 子供CH + 子供 + 写真あり → 完了報告 ----
    if (inChildChannel && isChild && hasImage) {
      if (text) {
        // #1: 写真+テキスト → 完了報告フロー
        pendingReports.delete(message.channelId);
        await processCompletionReport(message, text, imageUrls);
      } else {
        // #2: 写真のみ → 「どの科目？」と聞き返す
        pendingReports.set(message.channelId, { imageUrls, timestamp: Date.now() });
        await message.reply(
          "写真受け取ったぜ📸\nでもどの科目の写真か教えてくれ👇\n例: 「算数おわった」「理科デイリーステップやった」",
        );
      }
      return;
    }

    // ---- #3: 子供CH + 子供 + テキストのみ + pending写真あり → 完了報告 ----
    if (inChildChannel && isChild && !hasImage && rawText) {
      const pending = pendingReports.get(message.channelId);
      if (pending && Date.now() - pending.timestamp < PENDING_TIMEOUT_MS) {
        pendingReports.delete(message.channelId);
        await processCompletionReport(message, rawText, pending.imageUrls);
        return;
      }
    }

    // ---- #4: 子供CH + 子供 + テキストのみ + 完了報告っぽい → 写真を促す ----
    if (inChildChannel && isChild && !hasImage && rawText) {
      const completionPattern =
        /おわ[っ]?た|終わ[っ]?た|やった|できた|おわり|終わり|完了|クリア|やり終|全部|ぜんぶ/;
      if (completionPattern.test(rawText)) {
        await message.reply(
          "おっ、終わったか！💪\n写真も一緒に送ってくれよな📸 確認してポイントつけるからさ！",
        );
        return;
      }
    }

    // ---- #5: 子供CH + 親 + 写真あり → テキスト登録等（TODO） ----
    // if (inChildChannel && isParent(userId) && hasImage) { ... }

    // ---- #5b: 子供CH + 親 + テキストのみ → 親による完了報告（写真なしで完了扱い） ----
    if (
      inChildChannel &&
      isParent(userId) &&
      !hasImage &&
      rawText &&
      !message.mentions.has(client.user!)
    ) {
      try {
        const handled = await processParentCompletionReport(message, rawText);
        if (handled) return;
      } catch (err) {
        console.error("親の完了報告処理エラー:", err);
      }
    }

    // ---- #6: 子供CH + 第三者 → 無視（メンション時のみ#8へ） ----
    // （#8で処理されるのでここでは何もしない）

    // ---- #8: メンション or Botへの返信 → チャット応答 ----
    const isMentioned = message.mentions.has(client.user!);
    const isReplyToBot =
      message.reference?.messageId &&
      (await message.channel.messages.fetch(message.reference.messageId).catch(() => null))?.author
        ?.id === client.user!.id;

    if (isMentioned || isReplyToBot) {
      if (!text) return;
      try {
        const reply = await chatResponder.reply(message.channelId, userId, text);
        await message.reply(reply);
      } catch (err) {
        console.error("チャット応答エラー:", err);
        await message.reply("...今ちょっと電波悪いわ、もう1回言ってくれ🎤");
      }
      return;
    }

    // ---- #9: 5分以内のアクティブ会話 → LLM関連性判定 ----
    if (text && chatResponder.shouldAutoReply(message.channelId, userId)) {
      try {
        const reply = await chatResponder.tryReply(message.channelId, userId, text);
        if (reply) {
          await message.reply(reply);
          return;
        }
      } catch (err) {
        console.error("チャット自動応答エラー:", err);
      }
    }

    // ---- #10: それ以外 → 無視 ----
  });

  await client.login(token);
}

// ---- 起動時: オフライン中の未返信メッセージ処理 ----

const OFFLINE_MSG_MAX_AGE_MS = 12 * 60 * 60 * 1000; // 12時間

async function processOfflineMessages(
  client: Client<true>,
  childChannelId: string,
  parentUserIds: string[],
  spreadsheetId: string,
): Promise<void> {
  const channel = await client.channels.fetch(childChannelId);
  if (!channel?.isTextBased()) return;
  const textChannel = channel as TextChannel;

  // 直近100件のメッセージを取得
  const messages = await textChannel.messages.fetch({ limit: 100 });
  const now = Date.now();
  const botId = client.user.id;

  // Botが返信済みのメッセージIDを収集（reference経由）
  const repliedToIds = new Set<string>();
  for (const [, msg] of messages) {
    if (msg.author.id === botId && msg.reference?.messageId) {
      repliedToIds.add(msg.reference.messageId);
    }
  }

  // Botの最後の発言時刻を取得
  let botLastMessageTime = 0;
  for (const [, msg] of messages) {
    if (msg.author.id === botId && msg.createdTimestamp > botLastMessageTime) {
      botLastMessageTime = msg.createdTimestamp;
    }
  }

  // 対象メッセージを抽出: Botの最終発言より後、12時間以内、子供から、未返信
  const targets = [...messages.values()]
    .filter((msg) => {
      if (msg.author.bot) return false;
      if (parentUserIds.includes(msg.author.id)) return false;
      if (msg.createdTimestamp <= botLastMessageTime) return false;
      if (now - msg.createdTimestamp > OFFLINE_MSG_MAX_AGE_MS) return false;
      if (repliedToIds.has(msg.id)) return false;
      return true;
    })
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp); // 古い順に処理

  if (targets.length === 0) {
    console.log("📭 オフライン中の未返信メッセージはありません");
    return;
  }

  console.log(`📬 オフライン中の未返信メッセージ: ${targets.length}件`);

  for (const msg of targets) {
    const text = msg.content.replace(/<@!?\d+>/g, "").trim();
    const imageAttachments = [...msg.attachments.values()].filter((a) =>
      a.contentType?.startsWith("image/"),
    );
    const hasImage = imageAttachments.length > 0;
    const imageUrls = imageAttachments.map((a) => a.url);

    // 写真+テキストのある完了報告のみ処理
    if (!hasImage || !text) {
      console.log(
        `  ⏭️ スキップ（${!hasImage ? "写真なし" : "テキストなし"}）: "${text || "(なし)"}"`,
      );
      continue;
    }

    const elapsed = Math.round((now - msg.createdTimestamp) / 60_000);
    console.log(`  📸 処理中（${elapsed}分前）: "${text}"`);

    try {
      const homework = await getTodayHomework(spreadsheetId);
      const allTasks = [...homework.must, ...homework.normal, ...homework.bonus, ...homework.bigup];
      const remaining = allTasks.filter((t) => t.status !== "完了");
      let isEarlyCompletion = false;

      if (remaining.length === 0) {
        const upcoming = await getUpcomingTasks(spreadsheetId);
        if (upcoming.length === 0) {
          await msg.reply(
            "さっきのメッセージ見たぜ👀 でも今日のミッションはもう全部クリア済みだ！",
          );
          continue;
        }
        remaining.push(...upcoming);
        isEarlyCompletion = true;
      }

      const analyzer = new GeminiAnalyzer();
      const remainingNames = remaining.map((t) => `${t.subject}: ${t.partName}`);
      const parsed = await analyzer.parseHomeworkReport(text, remainingNames);

      if (parsed.unclear) {
        const remainingList = remaining.map((t) => `  ⬜ ${t.subject} ${t.partName}`).join("\n");
        await msg.reply(
          `さっきの写真見たぜ📸 でもどの科目か教えてくれ👇\n${isEarlyCompletion ? "先取りできるタスク" : "残ってるの"}はこれだ:\n\n${remainingList}`,
        );
        continue;
      }

      // マッチしたタスクの完了処理（processCompletionReportの簡略版）
      const toComplete = [];
      for (const taskName of parsed.matchedTasks) {
        const matched = remaining.find(
          (t) => `${t.subject}: ${t.partName}` === taskName || t.partName === taskName,
        );
        if (matched) toComplete.push(matched);
      }

      if (toComplete.length === 0) {
        await msg.reply("さっきの見たけど、どのタスクか分からなかったぜ🤔 もう一回教えてくれ！");
        continue;
      }

      // 画像チェック
      const images: ImageInput[] = imageUrls.map((url) => ({ type: "url" as const, url }));
      const pipeline = new ImageCheckPipeline().add(new ContentMatchCheck(analyzer));
      try {
        const checkReport = await pipeline.run(images, {
          claimedText: text,
          expectedTasks: toComplete.map((t) => `${t.subject}: ${t.partName}`),
          subject: parsed.subject,
        });
        if (!checkReport.allPassed) {
          const failReasons = checkReport.results
            .filter((r) => !r.passed)
            .map((r) => r.reason)
            .join("\n");
          await msg.reply(
            `さっきの写真チェックしたけど、中身が違うみたいだぜ🤔\n${failReasons}\n\n正しい写真をもう一度送ってくれ👊`,
          );
          continue;
        }
      } catch {
        // チェック失敗時は続行
      }

      // 完了処理
      const completedNames: string[] = [];
      for (const task of toComplete) {
        if (isEarlyCompletion) {
          await completeTaskEarly(spreadsheetId, task);
        } else {
          await completeTask(spreadsheetId, task);
        }
        completedNames.push(`${task.subject} ${task.partName}`);
      }

      // ポイント付与
      const updatedHomework = await getTodayHomework(spreadsheetId);
      const mustDone = updatedHomework.must.filter((t) => t.status === "完了").length;
      const mustTotal = updatedHomework.must.length;
      const allMustCompleted = mustDone === mustTotal && mustTotal > 0;
      const rewards: { points: number; type: string; newBalance: number }[] = [];
      let normalCount = 0;
      for (const task of toComplete) {
        const isNormal =
          task.priority === "normal" ||
          (task.priority === "bigup" && (task.note ?? "").includes("元normal"));
        if (isNormal) normalCount++;

        if (task.priority === "normal" || task.priority === "bonus") {
          const r = await processRewardForCompletion(
            spreadsheetId,
            task.priority,
            false,
            task.subject,
            task.partName,
            undefined,
            isNormal ? normalCount : undefined,
          );
          rewards.push(...r);
        } else if (task.priority === "bigup") {
          const origMatch = task.note?.match(/BIGUP\(元(normal|bonus)/);
          const origPriority = (origMatch?.[1] as "normal" | "bonus") ?? "normal";
          const r = await processRewardForCompletion(
            spreadsheetId,
            "bigup",
            false,
            task.subject,
            task.partName,
            origPriority,
            isNormal ? normalCount : undefined,
          );
          rewards.push(...r);
        }
      }
      // マスト進捗による報酬（半分完了 / 全完了 / 全タスク完了）
      const mustCompletedNow = toComplete.filter((t) => t.priority === "must").length;
      const rewardAllTasks = [
        ...updatedHomework.must,
        ...updatedHomework.normal,
        ...updatedHomework.bonus,
        ...updatedHomework.bigup,
      ];
      const allTasksCompleted =
        rewardAllTasks.length > 0 && rewardAllTasks.every((t) => t.status === "完了");
      if (mustCompletedNow > 0 || allMustCompleted || allTasksCompleted) {
        const r = await processRewardForCompletion(
          spreadsheetId,
          "must",
          allMustCompleted,
          "",
          "",
          undefined,
          undefined,
          mustCompletedNow > 0
            ? { done: mustDone, prevDone: mustDone - mustCompletedNow, total: mustTotal }
            : undefined,
          allTasksCompleted,
        );
        rewards.push(...r);
      }

      const totalPoints = rewards.reduce((s, r) => s + r.points, 0);
      const lines = [
        `遅れたけど、さっきの報告チェックしたぜ📸✅`,
        "",
        ...completedNames.map((n) => `  ✅ ${n}`),
      ];
      if (totalPoints > 0) {
        lines.push("", `+${totalPoints}pt ゲット！💰`);
      }
      await msg.reply(lines.join("\n"));
      console.log(`    ✅ 完了: ${completedNames.join(", ")}`);
    } catch (err) {
      console.error(`    ❌ 処理エラー:`, err);
    }
  }
}

// ---- 定期通知スケジューラー ----

function scheduleNotifications(
  client: Client,
  spreadsheetId: string,
  channelId: string | undefined,
): void {
  if (!channelId) {
    console.warn("DISCORD_CHILD_CHANNEL_ID が未設定のため通知をスキップします");
    return;
  }

  const getChannel = async () => {
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isTextBased()) return null;
    return channel as TextChannel;
  };

  const checkAndNotify = async () => {
    const now = new Date();
    const hour = now.getHours();
    const minute = now.getMinutes();
    const timeStr = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;

    // 朝の通知
    let morningHour = 7;
    try {
      const setting = await readSetting("MORNING_NOTIFY_HOUR", spreadsheetId);
      if (setting) morningHour = Number.parseInt(setting, 10);
    } catch {
      // デフォルト
    }

    if (hour === morningHour && minute === 0) {
      try {
        const channel = await getChannel();
        if (!channel) return;

        // 日次リセット（新テキスト・毎日タスクの投入）。やり残しは BigUp として動的に提示される。
        await runDailyReset(spreadsheetId);

        const homework = await getTodayHomework(spreadsheetId);
        const allTasks = [
          ...homework.must,
          ...homework.normal,
          ...homework.bonus,
          ...homework.bigup,
        ];
        let unfinished;
        if (allTasks.length === 0) {
          const { readTextbookParts } = await import("./functions/scheduler.js");
          unfinished = await readTextbookParts(spreadsheetId);
        }
        await channel.send(formatMorningMessage(homework, unfinished));
        console.log(`朝の通知を送信しました (${timeStr})`);
      } catch (err) {
        console.error("朝の通知送信エラー:", err);
      }
    }

    // 夜の催促通知
    let reminderTimes = ["20:00", "21:30"];
    try {
      const setting = await readSetting("REMINDER_TIMES", spreadsheetId);
      if (setting) reminderTimes = setting.split(",").map((s) => s.trim());
    } catch {
      // デフォルト
    }

    if (reminderTimes.includes(timeStr)) {
      try {
        const channel = await getChannel();
        if (!channel) return;
        const homework = await getTodayHomework(spreadsheetId);
        const remainingMust = homework.must.filter((t) => t.status !== "完了");
        if (remainingMust.length === 0) return; // 全完了なら催促不要

        const totalMin = remainingMust.reduce((s, t) => s + t.estimatedMinutes, 0);
        const lines = [
          "YO、まだミッション残ってるぞ🎤 時間あるうちにやっちまえ！",
          "",
          "⏳ 残りミッション",
        ];
        for (const t of remainingMust) {
          lines.push(`  🔴 ${t.subject} ${t.partName} (${t.estimatedMinutes}分)`);
        }
        lines.push("");
        lines.push(`残り約${totalMin}分、まだ間に合う。ラストスパートかけろ👊`);

        await channel.send(lines.join("\n"));
        console.log(`催促通知を送信しました (${timeStr}, 残り${remainingMust.length}件)`);
      } catch (err) {
        console.error("催促通知送信エラー:", err);
      }
    }

    // 塾準備リマインド（16:00）
    if (hour === 16 && minute === 0) {
      try {
        const { readCalendar } = await import("./functions/scheduler.js");
        const calendar = await readCalendar(spreadsheetId);
        const todayStr = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, "0")}/${String(now.getDate()).padStart(2, "0")}`;
        const today = calendar.find((d) => d.date === todayStr);
        if (today?.dayType === "塾あり") {
          const channel = await getChannel();
          if (!channel) return;
          const childUserId = await readSetting("DISCORD_CHILD_USER_ID", spreadsheetId);
          const mention = childUserId ? `<@${childUserId}> ` : "";
          const msg = [
            `${mention}YO、今日は塾の日だぞ！準備できてるか？👊`,
            "",
            "✅ 宿題終わったか？",
            "✅ カバンに入れたか？",
            "",
            "忘れ物すんなよ！",
          ].join("\n");
          await channel.send(msg);
          console.log(`塾準備リマインドを送信しました (${timeStr})`);
        }
      } catch (err) {
        console.error("塾準備リマインド送信エラー:", err);
      }
    }
  };

  // 1分ごとにチェック
  setInterval(checkAndNotify, 60_000);
  console.log("通知スケジューラーを起動しました（朝通知 + 催促通知）");
}
